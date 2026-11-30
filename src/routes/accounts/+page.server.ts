import { fail } from '@sveltejs/kit';
import { estimateBalance, totals } from '$lib/server/balances';
import { bankKey, BUILTIN_BANKS, parseBanks } from '$lib/server/banks';
import { balanceSeries, forecastSpend, monthProgress } from '$lib/server/insights';
import {
	accountActivity,
	addCard,
	removeCard,
	dailyNet,
	spendBetween,
	addAccount,
	deleteAccount,
	getSetting,
	countWithoutAccount,
	currentMonth,
	listAllAccounts,
	monthRange,
	renameAccount,
	setAccountBalance,
	setAccountKind,
	type AccountType
} from '$lib/server/ledger';
import type { Actions, PageServerLoad } from './$types';

const label = (a: { nickname: string | null; institution: string; last4: string }) => a.nickname ?? `${a.institution.toUpperCase()} •${a.last4}`;

const typeOf = (f: FormData): AccountType => {
	const v = f.get('kind');
	return v === 'credit' ? 'credit' : v === 'savings' ? 'savings' : 'bank';
};

/** Banks an account can belong to: the built-in ones and any added in Settings. */
async function bankChoices(db: D1Database) {
	const extra = parseBanks(await getSetting(db, 'banks'));
	return [...BUILTIN_BANKS.map((b) => ({ key: b.key, name: b.name })), ...extra.map((b) => ({ key: bankKey(b.name), name: b.name }))];
}

export const load: PageServerLoad = async ({ platform }) => {
	const db = platform!.env.DB;
	const { start, end } = monthRange(currentMonth());
	const now = new Date();
	const [all, activity, loose, banks, nets, spent] = await Promise.all([
		listAllAccounts(db),
		accountActivity(db, start, end),
		countWithoutAccount(db),
		bankChoices(db),
		dailyNet(db, new Date(now.getTime() - 31 * 86_400_000).toISOString()),
		spendBetween(db, start, end)
	]);
	const byId = new Map(activity.map((a) => [a.account_id, a]));

	const accounts = all
		.filter((a) => a.linked_to === null)
		.map((a) => {
			const act = byId.get(a.id);
			const since = act?.since_balance ?? 0;
			return {
				id: a.id,
				label: label(a),
				number: `${a.institution.toUpperCase()} •${a.last4}`,
				nickname: a.nickname,
				kind: a.kind,
				savings: !!a.is_savings,
				cards: all.filter((c) => c.linked_to === a.id).map((c) => ({ id: c.id, last4: c.last4 })),
				count: act?.count ?? 0,
				lastAt: act?.last_at ?? null,
				monthIn: act?.month_in ?? 0,
				monthOut: Math.max(0, act?.month_out ?? 0),
				setBalance: a.balance_minor,
				balanceAt: a.balance_at,
				changed: since !== 0,
				balance: estimateBalance(a, since)
			};
		});

	const held = totals(all, activity);
	const total = held.total;
	// If the rest of the month is spent at the pace so far, with no more money coming in.
	const toSpend = Math.max(0, forecastSpend(spent, monthProgress(currentMonth(now), now)) - spent);
	return {
		accounts,
		banks,
		loose,
		total,
		monthEnd: total === null ? null : total - toSpend,
		series: total === null ? [] : balanceSeries(total, nets, now),
		totalOf: held.counted,
		savings: held.savings,
		monthIn: accounts.reduce((s, a) => s + a.monthIn, 0),
		monthOut: accounts.reduce((s, a) => s + a.monthOut, 0)
	};
};

const idOf = (f: FormData, key = 'id') => {
	const n = Number(f.get(key));
	return Number.isInteger(n) && n > 0 ? n : null;
};

export const actions: Actions = {
	add: async ({ request, platform }) => {
		const f = await request.formData();
		const db = platform!.env.DB;
		const bank = String(f.get('bank') ?? '');
		const last4 = String(f.get('last4') ?? '').trim();
		if (!(await bankChoices(db)).some((b) => b.key === bank)) return fail(400, { addError: 'Choose a bank.' });
		if (!/^\d{4}$/.test(last4)) return fail(400, { addError: 'Enter the last 4 digits of the account or card.' });
		const nickname = String(f.get('nickname') ?? '').trim().slice(0, 40) || null;
		if (!(await addAccount(db, bank, last4, nickname, typeOf(f)))) return fail(400, { addError: 'That account is already here.' });
		return { ok: true };
	},
	remove: async ({ request, platform }) => {
		const id = idOf(await request.formData());
		if (id === null || !(await deleteAccount(platform!.env.DB, id))) return fail(400, { error: 'It has transactions or a card, so it cannot be deleted. Merge it instead.', id });
		return { ok: true };
	},
	save: async ({ request, platform }) => {
		const f = await request.formData();
		const id = idOf(f);
		if (id === null) return fail(400, { error: 'Unknown account.' });
		const db = platform!.env.DB;
		await renameAccount(db, id, String(f.get('nickname') ?? '').trim().slice(0, 40) || null);
		await setAccountKind(db, id, typeOf(f));
		return { ok: true };
	},
	balance: async ({ request, platform }) => {
		const f = await request.formData();
		const id = idOf(f);
		if (id === null) return fail(400, { error: 'Unknown account.' });
		const raw = String(f.get('amount') ?? '').replace(/[s$,\s]/gi, '');
		if (raw === '') {
			await setAccountBalance(platform!.env.DB, id, null);
			return { ok: true };
		}
		if (!/^\d{1,9}(\.\d{1,2})?$/.test(raw)) return fail(400, { error: 'Enter the balance as a number, like 1234.50.', id });
		const db = platform!.env.DB;
		const real = Math.round(Number(raw) * 100);
		// What Trail thought, so the page can say how far off it was and why.
		const { start, end } = monthRange(currentMonth());
		const [all, activity] = await Promise.all([listAllAccounts(db), accountActivity(db, start, end)]);
		const acc = all.find((a) => a.id === id);
		const before = acc ? estimateBalance(acc, activity.find((x) => x.account_id === id)?.since_balance ?? 0) : null;
		await setAccountBalance(db, id, real);
		return { ok: true, id, fixed: before === null ? null : { before, real, credit: acc!.kind === 'credit' } };
	},
	addCard: async ({ request, platform }) => {
		const f = await request.formData();
		const id = idOf(f);
		const last4 = String(f.get('last4') ?? '').trim();
		if (id === null) return fail(400, { error: 'Unknown account.' });
		if (!/^\d{4}$/.test(last4)) return fail(400, { error: 'Enter the last 4 digits of the card.', id });
		if (!(await addCard(platform!.env.DB, id, last4))) return fail(400, { error: 'That number is this account, or an account with cards of its own.', id });
		return { ok: true };
	},
	unlink: async ({ request, platform }) => {
		const id = idOf(await request.formData());
		if (id !== null) await removeCard(platform!.env.DB, id);
		return { ok: true };
	}
};
