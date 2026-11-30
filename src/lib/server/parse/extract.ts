import type { AmountCandidate } from './candidates';
import type { Direction, Hints } from './hints';

/** What the extractor proposes. Every field is checked by gates.ts before use. */
export interface Extraction {
	direction: Direction | null;
	/** Index into the candidates array: the extractor must PICK, never invent. */
	amount_choice: number | null;
	counterparty: string | null;
	account_last4: string | null;
	/** Local Singapore time as "YYYY-MM-DD HH:mm" or "YYYY-MM-DD", or null. */
	occurred_at: string | null;
	confidence: number;
}

/** Minimal shape of the Workers AI binding, so tests can pass a fake. */
export interface AiRunner {
	run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

// Workers AI model on the owner's own account. Free-tier
// quota for this model is UNVERIFIED.
export const EXTRACT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

const SCHEMA = {
	type: 'object',
	properties: {
		direction: { type: ['string', 'null'], enum: ['debit', 'credit', 'transfer', 'refund', null] },
		amount_choice: { type: ['integer', 'null'] },
		counterparty: { type: ['string', 'null'] },
		account_last4: { type: ['string', 'null'] },
		occurred_at: { type: ['string', 'null'] },
		confidence: { type: 'number' }
	},
	required: ['direction', 'amount_choice', 'counterparty', 'account_last4', 'occurred_at', 'confidence']
};

function buildPrompt(
	subject: string,
	body: string,
	candidates: AmountCandidate[],
	hints: Hints,
	emailDateIso: string | null = null
): string {
	const sent = emailDateIso
		? new Date(Date.parse(emailDateIso) + 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ')
		: 'unknown';
	const list = candidates.map((c, i) => `${i}: ${c.raw}   (line: "${c.line.slice(0, 160)}")`).join('\n');
	return `You read Singapore bank alert emails for the account owner and extract ONE transaction.

Rules:
- direction: "debit" = owner spent or sent money; "credit" = owner received money; "refund" = money returned for an earlier purchase; "transfer" = moved between the owner's own accounts. null if unclear.
- amount_choice: the index of the TRANSACTION amount from the list below. Never pick a balance, limit or fee line. null if none fits.
- counterparty: the merchant (for spending) or the payer (for income), copied EXACTLY as written in the email. Never the bank's own name. null if absent.
- account_last4: the last 4 digits of the owner's card/account if the email shows them, else null.
- occurred_at: transaction time as written in the email, converted to "YYYY-MM-DD HH:mm" (Singapore time), or "YYYY-MM-DD" if no time. If the email shows no year, use the year the email was sent (below). null if absent.
- confidence: 0 to 1.
Never invent values that are not in the email.

Email sent: ${sent} (Singapore time).
Bank hint: ${hints.bank}. Direction hint (keywords only, may be wrong): ${hints.direction ?? 'none'}.

Amounts found:
${list || '(none)'}

Subject: ${subject}

Email:
${body.slice(0, 6000)}`;
}

function coerce(value: unknown): Extraction | null {
	let obj: unknown = value;
	if (obj && typeof obj === 'object' && 'response' in obj) obj = (obj as { response: unknown }).response;
	if (typeof obj === 'string') {
		const match = obj.match(/\{[\s\S]*\}/);
		if (!match) return null;
		try {
			obj = JSON.parse(match[0]);
		} catch {
			return null;
		}
	}
	if (!obj || typeof obj !== 'object') return null;
	const o = obj as Record<string, unknown>;
	const dir = o.direction;
	const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
	return {
		direction: dir === 'debit' || dir === 'credit' || dir === 'transfer' || dir === 'refund' ? dir : null,
		amount_choice: Number.isInteger(o.amount_choice) ? (o.amount_choice as number) : null,
		counterparty: str(o.counterparty),
		account_last4: str(o.account_last4),
		occurred_at: str(o.occurred_at),
		confidence: typeof o.confidence === 'number' ? Math.max(0, Math.min(1, o.confidence)) : 0
	};
}

/**
 * Asks Workers AI to pick from the candidates and read the remaining fields.
 * Returns null on any failure (timeout, bad JSON). The caller then falls back
 * to the deterministic result and marks the row for review.
 */
export async function extractWithAi(
	ai: AiRunner,
	subject: string,
	body: string,
	candidates: AmountCandidate[],
	hints: Hints,
	emailDateIso: string | null = null,
	timeoutMs = 20_000
): Promise<Extraction | null> {
	const prompt = buildPrompt(subject, body, candidates, hints, emailDateIso);
	const call = ai.run(EXTRACT_MODEL, {
		messages: [{ role: 'user', content: prompt }],
		response_format: { type: 'json_schema', json_schema: SCHEMA },
		max_tokens: 400,
		temperature: 0
	});
	const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
	try {
		return coerce(await Promise.race([call, timeout]));
	} catch {
		return null;
	}
}

export const __test = { coerce, buildPrompt };
