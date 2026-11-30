import { findAmountCandidates } from './candidates';
import { extractWithAi, type AiRunner } from './extract';
import { applyGates, type GatedResult } from './gates';
import { buildHints } from './hints';
import { readLayout } from './layout';
import { parseMime, type ParsedMime } from './mime';

export interface ParsedEmail {
	mime: ParsedMime;
	/** The source the transaction was read from (the deepest one with an amount). */
	body: string;
	result: GatedResult;
}

/**
 * Full pipeline: MIME → sources → amount candidates → Workers AI
 * pick → deterministic gates. Never throws on content problems; anything
 * uncertain comes back with needs_review = true.
 */
export async function parseBankEmail(
	raw: string | Uint8Array,
	ai: AiRunner | null,
	receivedAtIso: string
): Promise<ParsedEmail> {
	const mime = await parseMime(raw);
	// Later sources are deeper (forwarded .eml attachments), so prefer the last
	// source that has an amount, as the reference pickBestCandidate did.
	const withAmounts = mime.sources.filter((s) => findAmountCandidates(s).length > 0);
	const body = withAmounts.at(-1) ?? mime.sources[0] ?? '';
	const candidates = findAmountCandidates(body);
	const hints = buildHints(mime.fromAddress, mime.subject, body);
	// A layout the parser knows is read directly; the AI model is only asked about the rest.
	const layout = readLayout(body, candidates);
	const extraction =
		layout ?? (ai && candidates.length > 0 ? await extractWithAi(ai, mime.subject, body, candidates, hints, mime.date) : null);
	const result = applyGates(body, candidates, extraction, hints, mime.date, receivedAtIso);
	if (layout) result.parse_path = 'layout';
	return { mime, body, result };
}

export { findAmountCandidates } from './candidates';
