import { findAmountCandidates } from './candidates';
import { extractWithAi, type AiRunner, type Extraction } from './extract';
import { applyGates, type GatedResult } from './gates';
import { buildHints } from './hints';
import { readLayout } from './layout';
import { parseMime, type ParsedMime } from './mime';
import { readTemplates, type Template } from './template';

export interface ParsedEmail {
	mime: ParsedMime;
	/** The source the transaction was read from (the deepest one with an amount). */
	body: string;
	result: GatedResult;
}

/**
 * Full pipeline: MIME → sources → amount candidates → known layout, learned
 * pattern, or Workers AI pick → deterministic gates. Never throws on content problems; anything
 * uncertain comes back with needs_review = true.
 */
export async function parseBankEmail(
	raw: string | Uint8Array,
	ai: AiRunner | null,
	receivedAtIso: string,
	/** Patterns learned from confirmed alerts, for this sender. */
	templates?: (fromAddress: string) => Promise<Template[]>
): Promise<ParsedEmail> {
	const mime = await parseMime(raw);
	// Later sources are deeper (forwarded .eml attachments), so prefer the last
	// source that has an amount, as the reference pickBestCandidate did.
	const withAmounts = mime.sources.filter((s) => findAmountCandidates(s).length > 0);
	const body = withAmounts.at(-1) ?? mime.sources[0] ?? '';
	const candidates = findAmountCandidates(body);
	const hints = buildHints(mime.fromAddress, mime.subject, body);
	// A layout the parser knows is read directly, then one learned from confirmed
	// alerts; the AI model is only asked about the rest.
	let extraction: Extraction | null = readLayout(body, candidates);
	let path: 'layout' | 'template' | null = extraction ? 'layout' : null;
	if (!extraction && templates && candidates.length > 0) {
		// Patterns that cannot be loaded just leave the email to the model.
		const learned = await templates(mime.fromAddress).catch(() => []);
		extraction = readTemplates(learned, mime.subject, body, candidates);
		if (extraction) path = 'template';
	}
	if (!extraction && ai && candidates.length > 0) extraction = await extractWithAi(ai, mime.subject, body, candidates, hints, mime.date);
	const result = applyGates(body, candidates, extraction, hints, mime.date, receivedAtIso);
	if (path) result.parse_path = path;
	return { mime, body, result };
}

export { findAmountCandidates } from './candidates';
