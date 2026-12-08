import { afterEach, describe, expect, it } from 'vitest';
import { ingestEmail } from './ingest';
import { getRow, saveCorrection } from './ledger';
import { closeTestDbs, pgTestDb } from './pgtest';
import { learnFromRow, ownerChecked, templatesFor } from './templates';
import { testKv } from './testdb';

afterEach(closeTestDbs);

// A made-up bank format the fixed reader does not know. Every value is made up.
const SENDER = 'alerts@examplebank.sg';
const email = (id: string, amount: string, payee: string, card = '9876') =>
	[
		`From: Example Bank <${SENDER}>`,
		'To: owner@example.com',
		'Subject: Card Alert',
		'Date: Sun, 08 Mar 2026 05:06:00 +0000',
		`Message-ID: <${id}@bank>`,
		'Content-Type: text/plain; charset=utf-8',
		'',
		'Dear Customer,',
		`You paid SGD ${amount} to ${payee} using card ending ${card} on 08 Mar 2026 13:05.`,
		'If this was not you, call us.',
		''
	].join('\r\n');

/** A model that reads the made-up format above, as sure of itself as `confidence` says. */
const reads = (confidence: () => number) => (input: Record<string, unknown>) => {
	const prompt = (input.messages as { content: string }[])[0].content;
	const m = prompt.match(/ to (.+?) using card ending (\d{4}) on /);
	return { direction: 'debit', amount_choice: 0, counterparty: m?.[1] ?? null, account_last4: m?.[2] ?? null, occurred_at: null, confidence: confidence() };
};

async function world(answer?: (input: Record<string, unknown>) => unknown) {
	const { directory, forUser } = await pgTestDb();
	const person = async (n: number) => {
		const { id } = (await directory
			.prepare('INSERT INTO users (email, inbox) VALUES (?1, ?2) RETURNING id')
			.bind(`p${n}@example.com`, `p${n}-inbox@example.com`)
			.first<{ id: number }>())!;
		const DB = forUser(id);
		await DB.prepare('SELECT seed_user()').run();
		const asked: string[] = [];
		// Unless a test gives it an answer, the model is never able to answer here, so anything it reads goes to "To check".
		const AI = {
			run: async (_model: string, input: Record<string, unknown>) => {
				asked.push('asked');
				if (!answer) throw new Error('no model in tests');
				return answer(input);
			}
		};
		const env = { DB, RAW: testKv(), AI };
		return {
			env,
			asked,
			ingest: async (id: string, amount: string, payee: string, card?: string) => {
				const out = await ingestEmail(env, { gmailId: id, raw: email(id, amount, payee, card) });
				if (!('transactionId' in out)) throw new Error(`not booked: ${out.status}`);
				return (await getRow(DB, out.transactionId))!;
			},
			confirm: async (txId: number, c: { direction?: 'debit' | 'credit'; amount_minor: number; counterparty: string }) => {
				await saveCorrection(DB, txId, {
					direction: c.direction ?? 'debit',
					amount_minor: c.amount_minor,
					currency: 'SGD',
					counterparty: c.counterparty,
					occurred_at: '2026-03-08T05:05:00.000Z',
					category_id: null,
					note: null,
					ignored: false
				});
				return learnFromRow(env, txId);
			}
		};
	}
	return { directory, a: await person(1), b: await person(2), c: await person(3) };
}

describe('patterns learned from confirmed alerts', () => {
	it('two people confirming alerts teach a format that then reads everyone\'s alerts with no AI', async () => {
		const { directory, a, b, c } = await world();

		const one = await a.ingest('e1', '12.30', 'KOPI CORNER');
		expect(one).toMatchObject({ parse_path: 'fallback', needs_review: 1 });
		expect(await a.confirm(one.id, { amount_minor: 1230, counterparty: 'KOPI CORNER' })).toBe('learned');
		// The same person again, the same alert or another, is still one person.
		expect(await a.confirm(one.id, { amount_minor: 1230, counterparty: 'KOPI CORNER' })).toBe('learned');
		const again = await a.ingest('e1b', '7.00', 'EXAMPLE CAFE');
		await a.confirm(again.id, { amount_minor: 700, counterparty: 'EXAMPLE CAFE' });
		expect(await templatesFor(directory, SENDER)).toEqual([]);

		// Until someone else teaches the same wording, nothing readable is kept anywhere shared.
		expect((await directory.prepare('SELECT id FROM email_templates').all()).results).toEqual([]);
		const waiting = (await directory.prepare('SELECT * FROM email_template_sightings').all<{ wording_sha256: string }>()).results;
		expect(waiting).toHaveLength(1);
		expect(waiting[0].wording_sha256).toMatch(/^[0-9a-f]{64}$/);
		for (const value of ['paid', 'card', 'Alert', SENDER, 'KOPI']) expect(JSON.stringify(waiting)).not.toContain(value);

		const two = await b.ingest('e2', '4.50', 'EXAMPLE BAKERY');
		expect(two.parse_path).toBe('fallback');
		await b.confirm(two.id, { amount_minor: 450, counterparty: 'EXAMPLE BAKERY' });
		expect(await templatesFor(directory, SENDER)).toHaveLength(1);
		expect((await directory.prepare('SELECT wording_sha256 FROM email_template_sightings').all()).results).toEqual([]);

		// A third person's alert in the same format: read from the pattern, the model not asked.
		const three = await c.ingest('e3', '88.00', 'EXAMPLE ELECTRONICS PTE. LTD.', '1111');
		expect(three).toMatchObject({
			parse_path: 'template',
			needs_review: 0,
			direction: 'debit',
			amount_minor: 8800,
			counterparty: 'EXAMPLE ELECTRONICS PTE. LTD.'
		});
		expect(c.asked).toEqual([]);
		// Taught by people with no account on the row, it still reads the account the email names.
		expect((await c.env.DB.prepare('SELECT last4 FROM accounts WHERE last4 IS NOT NULL').all<{ last4: string }>()).results).toEqual([{ last4: '1111' }]);

		// The shared pattern holds the bank's wording, never a person's values.
		const stored = JSON.stringify(
			(await directory.prepare('SELECT sender, subject, direction, payee_before, payee_after, last4_before FROM email_templates').all()).results
		);
		for (const value of ['KOPI', 'BAKERY', '9876', '12.30', '4.50']) expect(stored).not.toContain(value);
	});

	it('a correction that shows the pattern misread switches it off', async () => {
		const { directory, a, b, c } = await world();
		for (const [who, id, amount, payee] of [[a, 'e1', '12.30', 'KOPI CORNER'], [b, 'e2', '4.50', 'EXAMPLE BAKERY']] as const) {
			const row = await who.ingest(id, amount, payee);
			await who.confirm(row.id, { amount_minor: row.amount_minor!, counterparty: payee });
		}
		const three = await c.ingest('e3', '88.00', 'EXAMPLE SHOP');
		expect(three.parse_path).toBe('template');

		// Renaming the payee is the owner's choice of name, not a misread: the pattern stays.
		await c.confirm(three.id, { amount_minor: 8800, counterparty: 'My shop' });
		expect(await templatesFor(directory, SENDER)).toHaveLength(1);
		// So is a shorter form of the name the pattern read.
		expect(await c.confirm(three.id, { amount_minor: 8800, counterparty: 'Example' })).not.toBe('disabled');
		expect(await templatesFor(directory, SENDER)).toHaveLength(1);

		// Money in, not out: the pattern got it wrong.
		expect(await c.confirm(three.id, { direction: 'credit', amount_minor: 8800, counterparty: 'EXAMPLE SHOP' })).toBe('disabled');
		expect(await templatesFor(directory, SENDER)).toEqual([]);
		expect((await c.ingest('e4', '9.00', 'EXAMPLE SHOP')).parse_path).toBe('fallback');
	});

	it('a refund the app filed by category neither teaches a refund pattern nor switches a credit one off', async () => {
		const { directory, a, b, c } = await world();
		// What the ledger does to money in under a category that offsets spending.
		const fileAsRefund = (p: typeof a, id: number) =>
			p.env.DB.prepare(`UPDATE transactions SET parsed_direction = 'credit', user_direction = 'refund' WHERE id = ?`).bind(id).run();

		for (const [who, id, amount, payee] of [[a, 'e1', '12.30', 'KOPI CORNER'], [b, 'e2', '4.50', 'EXAMPLE BAKERY']] as const) {
			const row = await who.ingest(id, amount, payee);
			await who.confirm(row.id, { direction: 'credit', amount_minor: row.amount_minor!, counterparty: payee });
			await fileAsRefund(who, row.id);
			expect(await learnFromRow(who.env, row.id)).toBe('skipped');
		}
		const directions = async () => (await directory.prepare('SELECT direction FROM email_templates').all<{ direction: string }>()).results.map((r) => r.direction);
		expect(await directions()).toEqual(['credit']);

		const three = await c.ingest('e3', '88.00', 'EXAMPLE SHOP');
		expect(three).toMatchObject({ parse_path: 'template', direction: 'credit' });
		await fileAsRefund(c, three.id);
		expect(await learnFromRow(c.env, three.id)).toBe('skipped');
		expect(await templatesFor(directory, SENDER)).toHaveLength(1);
		expect(await directions()).toEqual(['credit']);
	});

	it('only a save that checked the reading teaches', () => {
		const read = { needs_review: 0, direction: 'debit', amount_minor: 1230, counterparty: 'KOPI CORNER' };
		const same = { direction: 'debit', amount_minor: 1230, counterparty: 'KOPI  corner' };
		// Filing a category on a row that was never in "To check" confirms nothing.
		expect(ownerChecked(read, same)).toBe(false);
		expect(ownerChecked({ ...read, needs_review: 1 }, same)).toBe(true);
		expect(ownerChecked(read, { ...same, direction: 'credit' })).toBe(true);
		expect(ownerChecked(read, { ...same, amount_minor: 1320 })).toBe(true);
		expect(ownerChecked(read, { ...same, counterparty: 'Kopi' })).toBe(true);
		expect(ownerChecked(null, same)).toBe(false);
	});

	it('the model reading two people\'s alerts cleanly teaches the format, with no one confirming', async () => {
		const { directory, a, b, c } = await world(reads(() => 0.9));

		const one = await a.ingest('e1', '12.30', 'KOPI CORNER');
		expect(one).toMatchObject({ parse_path: 'ai', needs_review: 0, counterparty: 'KOPI CORNER' });
		// One person, however many alerts, is still one person: only the hash is kept.
		expect((await a.ingest('e1b', '7.00', 'EXAMPLE CAFE')).parse_path).toBe('ai');
		expect(await templatesFor(directory, SENDER)).toEqual([]);
		expect((await directory.prepare('SELECT id FROM email_templates').all()).results).toEqual([]);
		const waiting = (await directory.prepare('SELECT * FROM email_template_sightings').all<{ wording_sha256: string }>()).results;
		expect(waiting).toHaveLength(1);
		for (const value of ['paid', 'card', 'Alert', SENDER, 'KOPI', 'CAFE']) expect(JSON.stringify(waiting)).not.toContain(value);

		expect((await b.ingest('e2', '4.50', 'EXAMPLE BAKERY')).parse_path).toBe('ai');
		expect(await templatesFor(directory, SENDER)).toHaveLength(1);

		// The next alert in that format, anyone's, is read with the model not asked.
		const three = await c.ingest('e3', '88.00', 'EXAMPLE ELECTRONICS PTE. LTD.', '1111');
		expect(three).toMatchObject({ parse_path: 'template', needs_review: 0, amount_minor: 8800, counterparty: 'EXAMPLE ELECTRONICS PTE. LTD.' });
		expect(c.asked).toEqual([]);
		const asked = b.asked.length;
		expect((await b.ingest('e4', '3.20', 'EXAMPLE BAKERY')).parse_path).toBe('template');
		expect(b.asked).toHaveLength(asked);

		const stored = JSON.stringify(
			(await directory.prepare('SELECT sender, subject, direction, payee_before, payee_after, last4_before FROM email_templates').all()).results
		);
		for (const value of ['KOPI', 'CAFE', 'BAKERY', '9876', '12.30', '4.50']) expect(stored).not.toContain(value);
	});

	it('a reading the model left in "To check", or of a likely duplicate, teaches nothing', async () => {
		let confidence = 0.5;
		const { directory, a, b } = await world(reads(() => confidence));
		const sightings = async () => (await directory.prepare('SELECT wording_sha256 FROM email_template_sightings').all()).results.length;

		// Unsure of itself: the row waits for the owner, and teaches only if they confirm it.
		expect(await a.ingest('e1', '12.30', 'KOPI CORNER')).toMatchObject({ parse_path: 'ai', needs_review: 1 });
		expect(await b.ingest('e2', '4.50', 'EXAMPLE BAKERY')).toMatchObject({ parse_path: 'ai', needs_review: 1 });
		expect(await sightings()).toBe(0);

		// Read cleanly, but the same alert as one already there.
		confidence = 0.9;
		expect(await a.ingest('e1-again', '12.30', 'KOPI CORNER')).toMatchObject({ parse_path: 'ai', needs_review: 1 });
		expect(await sightings()).toBe(0);
		expect(await templatesFor(directory, SENDER)).toEqual([]);
	});

	it('learns nothing once the email itself has been deleted', async () => {
		const { a } = await world();
		const row = await a.ingest('e1', '12.30', 'KOPI CORNER');
		await a.env.DB.prepare('UPDATE raw_emails SET raw_ref = NULL').run();
		expect(await a.confirm(row.id, { amount_minor: 1230, counterparty: 'KOPI CORNER' })).toBe('skipped');
	});
});
