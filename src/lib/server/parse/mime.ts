import PostalMime, { type Email } from 'postal-mime';
import { convert } from 'html-to-text';

export interface ParsedMime {
	subject: string;
	fromAddress: string;
	fromName: string;
	/** ISO string from the Date header, or null. */
	date: string | null;
	messageId: string | null;
	/** Text sources in collection order: top-level first, nested .eml last. */
	sources: string[];
}

/** RFC 2047 encoded-word decoding, ported from the reference (index.ts:64-77). */
export function decodeRfc2047(raw: string): string {
	return raw.replace(
		/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g,
		(_m, charset: string, encoding: string, encoded: string) => {
			try {
				if (encoding.toUpperCase() === 'B') {
					const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
					return new TextDecoder(charset).decode(bytes);
				}
				return encoded
					.replace(/_/g, ' ')
					.replace(/=([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
			} catch {
				return encoded;
			}
		}
	);
}

// Odd Unicode spaces (NBSP, narrow NBSP, en/em spaces, line/paragraph separators, ideographic space).
const ODD_SPACES = new RegExp('[' + [0x202f, 0x00a0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x205f, 0x3000].map((c) => String.fromCharCode(c)).join('') + ']', 'g');

/** Collapses odd Unicode spaces and blank-line runs (reference index.ts:467,494). */
function cleanText(text: string): string {
	return text
		.replace(ODD_SPACES, ' ')
		.replace(/\r\n?/g, '\n')
		.replace(/\n[ \t]*\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

function toBytes(content: unknown): Uint8Array {
	if (content instanceof Uint8Array) return content;
	if (typeof content === 'string') return new TextEncoder().encode(content);
	return new Uint8Array(content as ArrayBuffer);
}

/**
 * Collects every text source of an email: text part, HTML part (as text) and
 * nested message/rfc822 attachments, depth-capped at 3. Ported from the
 * reference collectSources (index.ts:203-237).
 */
async function collectSources(email: Email, depth = 0): Promise<string[]> {
	const sources: string[] = [];
	if (email.text) sources.push(email.text);
	if (email.html) sources.push(convert(email.html, { wordwrap: false }));
	if (depth < 3) {
		for (const att of email.attachments ?? []) {
			const isNested =
				att.mimeType === 'message/rfc822' || (att.filename ?? '').toLowerCase().endsWith('.eml');
			if (isNested) {
				try {
					const nested = await PostalMime.parse(toBytes(att.content));
					sources.push(...(await collectSources(nested, depth + 1)));
				} catch {
					/* not a parseable nested email */
				}
			} else if (att.mimeType === 'text/plain' || att.mimeType === 'text/html') {
				const raw =
					typeof att.content === 'string' ? att.content : new TextDecoder().decode(toBytes(att.content));
				sources.push(att.mimeType === 'text/html' ? convert(raw, { wordwrap: false }) : raw);
			}
		}
	}
	return sources;
}

export async function parseMime(raw: string | Uint8Array): Promise<ParsedMime> {
	const email = await PostalMime.parse(raw);
	const sources = (await collectSources(email)).map(cleanText).filter(Boolean);
	let date: string | null = null;
	if (email.date) {
		const d = new Date(email.date);
		date = Number.isNaN(d.getTime()) ? null : d.toISOString();
	}
	return {
		subject: decodeRfc2047(email.subject ?? '').slice(0, 300),
		fromAddress: (email.from?.address ?? '').toLowerCase(),
		fromName: email.from?.name ?? '',
		date,
		messageId: email.messageId ?? null,
		sources
	};
}
