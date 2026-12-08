// Inbound email handler. Gmail auto-forwards bank
// alerts to a private address on the owner's domain; Cloudflare Email Routing
// hands each message to this Worker.
//
// Relative imports only: this module is bundled from worker/index.ts, outside
// SvelteKit, so the $lib alias is not available here.
import PostalMime from 'postal-mime';
import { bankOf, parseBanks, quotesBank } from './banks';
import { sha256Hex } from './crypto';
import { ingestEmail } from './ingest';
import { ensureOwner, tenantEnv, userByInbox, type BaseEnv } from './tenant';
import type { AiRunner } from './parse/extract';

export interface InboundEnv {
	DB: D1Database;
	RAW: KVNamespace;
	AI: unknown;
	/** The owner's Gmail address (a secret, kept out of git). */
	OWNER_EMAIL?: string;
}

/** Gmail sends its "confirm forwarding" code from here. */
const GMAIL_VERIFY = /^forwarding-noreply@google\.com$/i;

/** The sender's address: the last <...> outside the quoted display name, which can say anything. */
function addressOf(header: string | null): string {
	if (!header) return '';
	const bare = header.replace(/"(?:[^"\\]|\\.)*"/g, '');
	const angles = [...bare.matchAll(/<([^<>]*)>/g)];
	return (angles.length ? angles[angles.length - 1][1] : bare).trim().toLowerCase();
}

export async function handleEmail(message: ForwardableEmailMessage, base: InboundEnv): Promise<void> {
	// Each person has a private address; it decides whose database this goes to.
	await ensureOwner(base as unknown as BaseEnv);
	const user = await userByInbox(base.DB, message.to);
	if (!user) {
		message.setReject('No such address.');
		return;
	}
	const env = tenantEnv(base as unknown as BaseEnv, user) as unknown as InboundEnv;
	const from = addressOf(message.headers.get('from'));
	const raw = await new Response(message.raw).text();

	// 1. Gmail's forwarding confirmation: keep it so Settings can show the code.
	if (GMAIL_VERIFY.test(from)) {
		const mail = await PostalMime.parse(raw);
		const text = (mail.text ?? '').slice(0, 2000);
		await env.DB.prepare(
			'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value'
		)
			.bind('gmail_verification', JSON.stringify({ subject: mail.subject ?? '', text, at: new Date().toISOString() }))
			.run();
		return;
	}

	// 2. Only bank alerts are accepted. Everything else bounces, visibly.
	//    Gmail's filter keeps the bank as sender. A hand-forward comes from the
	//    owner's own address, so accept that too when it quotes a bank alert.
	const owner = (env.OWNER_EMAIL ?? '').trim().toLowerCase();
	const stored = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'banks'`).first<{ value: string }>();
	const banks = parseBanks(stored?.value ?? null);
	const handForwarded = !!owner && from === owner && quotesBank(raw, banks);
	if (!bankOf(from, banks) && !handForwarded) {
		message.setReject('This address only accepts bank alerts.');
		return;
	}

	// 3. Store first, then parse. Gmail keeps the original Message-ID;
	//    fall back to a content hash if one is ever missing.
	const messageId = message.headers.get('message-id');
	const sourceId = messageId ? `msg:${messageId.trim()}` : `sha:${await sha256Hex(raw)}`;
	try {
		await ingestEmail({ DB: env.DB, RAW: env.RAW, AI: env.AI as AiRunner }, { gmailId: sourceId, raw });
		console.log('[email] stored');
	} catch (err) {
		// Could not store it: bounce so Gmail shows a delivery failure.
		console.error('[email] store failed', { kind: err instanceof Error ? err.name : 'unknown' });
		message.setReject('Temporary problem storing this alert. Please forward it again later.');
	}
}
