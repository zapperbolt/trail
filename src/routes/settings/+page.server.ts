import { fail, redirect } from '@sveltejs/kit';
import { HEX, MODES, readPresets, type Mode } from '$lib/themes';
import { bankKey, BUILTIN_BANKS, cleanDomain, parseBanks } from '$lib/server/banks';
import { cleanRule } from '$lib/payday';
import { applyBuiltinCategories, eraseStep, wipeStep } from '$lib/server/maintenance';
import { SESSION_COOKIE } from '$lib/server/session';
import { listPasskeys } from '$lib/server/passkey';
import { confirmEmailChange, controlEnv, invite, listInvites, listUsers, removeUser, requestEmailChange, maxUsers, signOutEverywhere, tenantEnv, uninvite, userByEmail, userById } from '$lib/server/tenant';
import {
	addCategory,
	isCategoryType,
	setCategoryType,
	addRule,
	deleteCategory,
	deleteRule,
	renameCategory,
	getSetting,
	listCategories,
	listRules,
	setSetting,
	storedCounts,
	currentMonth
} from '$lib/server/ledger';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ platform, locals }) => {
	const db = platform!.env.DB;
	const [passkeys, digest, digestRaw, presetsRaw, rules, banksRaw, categories, verifyRaw, backupRaw, last, stored] = await Promise.all([
		listPasskeys(platform!.env.CONTROL, locals.user!.id),
		getSetting(db, 'digest'),
		getSetting(db, 'digest_status'),
		getSetting(db, 'palettes'),
		listRules(db),
		getSetting(db, 'banks'),
		listCategories(db),
		getSetting(db, 'gmail_verification'),
		getSetting(db, 'last_backup'),
		db.prepare('SELECT MAX(received_at) AS at, COUNT(*) AS n FROM raw_emails').first<{ at: string | null; n: number }>(),
		storedCounts(db)
	]);
	let verification: { subject: string; at: string; link: string | null } | null = null;
	try {
		const v = verifyRaw ? JSON.parse(verifyRaw) : null;
		// Gmail confirms forwarding with a link (".../mail/vf-..."). The "uf-" link
		// in the same email cancels it, so only the vf- link is shown.
		if (v) {
			const link = (v.text as string).match(/https:\/\/mail-settings\.google\.com\/mail\/vf-[^\s<>"]+/)?.[0] ?? null;
			verification = { subject: v.subject, at: v.at, link };
		}
	} catch {
		/* ignore */
	}
	let lastBackup: { at: string; where: string } | null = null;
	try {
		const b = backupRaw ? JSON.parse(backupRaw) : null;
		if (b?.at) lastBackup = { at: b.at, where: b.where === 'r2' ? 'R2' : 'Cloudflare KV' };
	} catch {
		/* ignore */
	}
	let digestStatus: { at: string; ok: boolean; what: string } | null = null;
	try {
		const d = digestRaw ? JSON.parse(digestRaw) : null;
		if (d?.at) digestStatus = { at: d.at, ok: !!d.ok, what: String(d.what ?? '') };
	} catch {
		/* ignore */
	}
	// The host sees who else is here; nobody sees anyone's money but their own.
	const env = platform!.env;
	const people = locals.user!.admin
		? await Promise.all([listUsers(env.CONTROL), listInvites(env.CONTROL)]).then(([users, invites]) => ({
				users: users.map((u) => ({ email: u.email, admin: !!u.is_admin, since: u.created_at })),
				invites,
				places: maxUsers(env)
			}))
		: null;
	return {
		me: locals.user!,
		people,
		passkeys,
		digest: digest !== '0',
		digestStatus,
		presets: readPresets(presetsRaw),
		lastBackup,
		stored,
		rules,
		builtinBanks: BUILTIN_BANKS.map((b) => ({ name: b.name, gmail: b.gmail })),
		banks: parseBanks(banksRaw),
		categories,
		// The month it is now, so the page can show which dates the pay-day rule gives.
		thisMonth: currentMonth(),
		inbox: platform!.env.INBOX_ADDRESS ?? null,
		verification,
		lastEmailAt: last?.at ?? null,
		emailCount: last?.n ?? 0
	};
};

export const actions: Actions = {
	setTheme: async ({ request, platform }) => {
		const f = await request.formData();
		const p1 = String(f.get('p1') ?? '');
		const p2 = String(f.get('p2') ?? '');
		if (!HEX.test(p1) || !HEX.test(p2)) return fail(400, { themeError: 'Pick two valid colours.' });
		const db = platform!.env.DB;
		const mix = { p1: p1.toLowerCase(), p2: p2.toLowerCase() };
		await setSetting(db, 'theme', JSON.stringify(mix));
		// A new mix takes the place of the preset the owner chose, so there are always five.
		const slot = f.get('replace');
		if (slot !== null) {
			const presets = readPresets(await getSetting(db, 'palettes'));
			const i = Number(slot);
			const have = presets.some((x) => x.p1 === mix.p1 && x.p2 === mix.p2);
			if (!have && Number.isInteger(i) && i >= 0 && i < presets.length) {
				presets[i] = mix;
				await setSetting(db, 'palettes', JSON.stringify(presets));
			}
		}
		return { themeSaved: true };
	},
	setMode: async ({ request, platform }) => {
		const mode = String((await request.formData()).get('mode')) as Mode;
		if (!MODES.includes(mode)) return fail(400, { themeError: 'Pick light, dark or system.' });
		await setSetting(platform!.env.DB, 'mode', mode);
		return { ok: true };
	},
	invite: async ({ request, platform, locals }) => {
		if (!locals.user?.admin) return fail(403, { peopleError: 'Only the host can invite people.' });
		const env = platform!.env;
		const problem = await invite(controlEnv(env), String((await request.formData()).get('email') ?? ''));
		return problem ? fail(400, { peopleError: problem }) : { ok: true };
	},
	uninvite: async ({ request, platform, locals }) => {
		if (!locals.user?.admin) return fail(403, { peopleError: 'Only the host can do that.' });
		await uninvite(platform!.env.CONTROL, String((await request.formData()).get('email') ?? ''));
		return { ok: true };
	},
	/** One step of removing a person: their data first, then their account. The page calls it until done. */
	removePerson: async ({ request, platform, locals }) => {
		if (!locals.user?.admin) return fail(403, { peopleError: 'Only the host can do that.' });
		const env = platform!.env;
		const user = await userByEmail(env.CONTROL, String((await request.formData()).get('email') ?? ''));
		if (!user || user.is_admin) return fail(400, { peopleError: 'That person cannot be removed.' });
		const { done } = await eraseStep(tenantEnv(controlEnv(env), user));
		if (done) await removeUser(env.CONTROL, user);
		return { removed: done };
	},
	/** The same, for yourself. The host deletes their data with "Delete all data" instead. */
	deleteAccount: async ({ request, platform, locals, cookies }) => {
		const env = platform!.env;
		if (locals.user!.admin) return fail(400, { wipeError: 'The host account cannot be deleted.' });
		if (String((await request.formData()).get('confirm') ?? '').trim() !== 'DELETE') return fail(400, { wipeError: 'Type DELETE to confirm.' });
		const { done } = await eraseStep({ DB: env.DB, RAW: env.RAW, BACKUPS: env.BACKUPS });
		if (done) {
			const me = await userById(env.CONTROL, locals.user!.id);
			if (me) await removeUser(env.CONTROL, me);
			cookies.delete(SESSION_COOKIE, { path: '/' });
		}
		return { wiped: done, wiping: !done };
	},
	changeEmail: async ({ request, platform, locals }) => {
		const env = platform!.env;
		const f = await request.formData();
		const email = String(f.get('email') ?? '');
		const me = await userById(env.CONTROL, locals.user!.id);
		if (!me) return fail(400, { emailError: 'Sign in again.' });
		const code = String(f.get('code') ?? '');
		if (!code) {
			const problem = await requestEmailChange(controlEnv(env), env.SESSION_SECRET, me, email, env.SEND_MAIL);
			return problem ? fail(400, { emailError: problem }) : { emailSentTo: email.trim().toLowerCase() };
		}
		if (!(await confirmEmailChange(controlEnv(env), env.SESSION_SECRET, me, email, code))) {
			return fail(400, { emailSentTo: email.trim().toLowerCase(), emailError: 'That code is wrong or has run out.' });
		}
		return { emailChanged: true };
	},
	/** Ends every session this person has, on every device, this one included. */
	signOutEverywhere: async ({ platform, locals, cookies }) => {
		await signOutEverywhere(platform!.env.CONTROL, locals.user!.id);
		cookies.delete(SESSION_COOKIE, { path: '/' });
		throw redirect(303, '/login');
	},
	removePasskey: async ({ request, platform, locals }) => {
		const id = String((await request.formData()).get('id') ?? '');
		await platform!.env.CONTROL.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').bind(id, locals.user!.id).run();
		return { ok: true };
	},
	toggleDigest: async ({ platform }) => {
		const db = platform!.env.DB;
		await setSetting(db, 'digest', (await getSetting(db, 'digest')) === '0' ? '1' : '0');
		return { ok: true };
	},
	payDay: async ({ request, platform }) => {
		const f = await request.formData();
		const rule = cleanRule({ kind: f.get('kind'), day: Number(f.get('day')), shift: f.get('shift') });
		await setSetting(platform!.env.DB, 'pay_day', JSON.stringify(rule));
		return { ok: true };
	},
	toggleHide: async ({ platform }) => {
		const db = platform!.env.DB;
		await setSetting(db, 'hide_amounts', (await getSetting(db, 'hide_amounts')) === '1' ? '0' : '1');
		return { ok: true };
	},
	addCategory: async ({ request, platform }) => {
		const f = await request.formData();
		const name = String(f.get('name') ?? '').trim().slice(0, 40);
		const type = String(f.get('type') ?? 'spend');
		if (!name) return fail(400, { categoryError: 'Enter a name.' });
		if (!isCategoryType(type)) return fail(400, { categoryError: 'Pick a type.' });
		await addCategory(platform!.env.DB, name, type);
		return { ok: true };
	},
	categoryType: async ({ request, platform }) => {
		const f = await request.formData();
		const id = Number(f.get('id'));
		const type = String(f.get('type') ?? '');
		if (!Number.isInteger(id) || !isCategoryType(type)) return fail(400, { categoryError: 'Pick a type.' });
		await setCategoryType(platform!.env.DB, id, type);
		return { ok: true };
	},
	renameCategory: async ({ request, platform }) => {
		const f = await request.formData();
		const id = Number(f.get('id'));
		const name = String(f.get('name') ?? '').trim().slice(0, 40);
		if (!Number.isInteger(id) || !name) return fail(400, { categoryError: 'Enter a name.' });
		if (!(await renameCategory(platform!.env.DB, id, name))) return fail(400, { categoryError: 'That name is already used.' });
		return { ok: true };
	},
	deleteCategory: async ({ request, platform }) => {
		const id = Number((await request.formData()).get('id'));
		if (Number.isInteger(id)) await deleteCategory(platform!.env.DB, id);
		return { ok: true };
	},
	/**
	 * Delete everything. Runs in small steps because stored emails are removed
	 * a few at a time; the page calls it until `wiped` comes back true.
	 */
	wipe: async ({ request, platform }) => {
		if (String((await request.formData()).get('confirm') ?? '').trim() !== 'DELETE') {
			return fail(400, { wipeError: 'Type DELETE to confirm.' });
		}
		const { done } = await wipeStep({ DB: platform!.env.DB, RAW: platform!.env.RAW, BACKUPS: platform!.env.BACKUPS });
		return { wiped: done, wiping: !done };
	},
	/** Files older uncategorised spends from known shops. Starts from the top each time it is pressed afresh. */
	fillCategories: async ({ platform }) => {
		const db = platform!.env.DB;
		let filled = 0;
		let done = false;
		// A few steps per press keeps one request well inside the database limits.
		for (let i = 0; i < 5 && !done; i++) {
			const r = await applyBuiltinCategories(db);
			filled += r.filled;
			done = r.done;
		}
		if (done) await db.prepare(`DELETE FROM settings WHERE key = 'builtin_cursor'`).run();
		return { filled, more: !done };
	},
	addRule: async ({ request, platform }) => {
		const f = await request.formData();
		const pattern = String(f.get('pattern') ?? '').trim().slice(0, 80);
		const action = String(f.get('action') ?? '');
		const cat = String(f.get('category_id') ?? '');
		if (!pattern) return fail(400, { error: 'Enter some text to match.' });
		// A two-letter rule would match half the ledger.
		if (pattern.length < 3) return fail(400, { error: 'Use at least 3 characters.' });
		if (action !== 'category' && action !== 'ignore' && action !== 'mark_transfer') return fail(400, { error: 'Pick an action.' });
		if (action === 'category' && !/^\d+$/.test(cat)) return fail(400, { error: 'Pick a category.' });
		await addRule(platform!.env.DB, pattern, action, action === 'category' ? Number(cat) : null);
		return { ok: true };
	},
	deleteRule: async ({ request, platform }) => {
		const id = Number((await request.formData()).get('id'));
		if (Number.isInteger(id)) await deleteRule(platform!.env.DB, id);
		return { ok: true };
	},
	addBank: async ({ request, platform }) => {
		const f = await request.formData();
		const name = String(f.get('name') ?? '').trim().slice(0, 30);
		const domain = cleanDomain(String(f.get('domain') ?? ''));
		if (!name) return fail(400, { bankError: 'Give the bank a name.' });
		if (!domain) return fail(400, { bankError: 'Enter the part after the @ in the bank\'s alert emails, like bank.com. Personal mail such as gmail.com is not allowed.' });
		const db = platform!.env.DB;
		const banks = parseBanks(await getSetting(db, 'banks'));
		const taken = BUILTIN_BANKS.some((b) => b.key === bankKey(name) || b.domains.includes(domain)) || banks.some((b) => b.domain === domain || bankKey(b.name) === bankKey(name));
		if (taken) return fail(400, { bankError: 'That bank is already on the list.' });
		if (banks.length >= 20) return fail(400, { bankError: 'That is the most banks Trail keeps.' });
		await setSetting(db, 'banks', JSON.stringify([...banks, { name, domain }]));
		return { ok: true };
	},
	removeBank: async ({ request, platform }) => {
		const domain = String((await request.formData()).get('domain') ?? '');
		const db = platform!.env.DB;
		const banks = parseBanks(await getSetting(db, 'banks'));
		await setSetting(db, 'banks', JSON.stringify(banks.filter((b) => b.domain !== domain)));
		return { ok: true };
	}
};
