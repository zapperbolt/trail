// Reads the labelled layout DBS and POSB use in their alerts, with no AI:
//
//   Amount: S$4.20                      You have received SGD 25.00 via PayNow
//   From: DBS/POSB Account ending 1234  From: TAN WEI MING
//   To: EXAMPLE DRINKS                  To: Your DBS/ POSB account ending 1234
//
// The side that ends in four digits is the owner's account; the other side is
// who was paid or who paid. Anything that does not fit exactly returns null
// and is left to the AI model. The result still goes through the gates.
import type { AmountCandidate } from './candidates';
import type { Extraction } from './extract';

// The owner's side names an account or card: "DBS/POSB Account ending 1234", "Expenses A/C ending 1234".
const ENDING = /\b(?:account|card|a\/c)\s+ending\s+(\d{4})\b/i;

export function readLayout(body: string, candidates: AmountCandidate[]): Extraction | null {
	// One transaction amount only; several different amounts need judgement.
	if (candidates.length === 0 || new Set(candidates.map((c) => `${c.minor}:${c.currency}`)).size !== 1) return null;
	// The two labels sit on one line or on two, depending on how the table came out as text.
	if ((body.match(/\bFrom:/g) ?? []).length !== 1) return null;
	const pair = body.match(/\bFrom:[ \t]*([^\n]+?)[ \t]*\n?[ \t]*\bTo:[ \t]*([^\n]+)/);
	if (!pair) return null;
	const from = pair[1].replace(/\s+/g, ' ').trim();
	const to = pair[2].replace(/\s+/g, ' ').trim();
	const mine = { from: from.match(ENDING)?.[1], to: to.match(ENDING)?.[1] };
	if (!mine.from === !mine.to) return null;
	// "(UEN ending 123A)" on a shop's name is not an account of the owner's.
	const shop = (s: string) => s.replace(/\s*\(UEN ending \w+\)\s*$/i, '').trim();
	// The other side must be a plain name: not empty, not another account, not the next label.
	const named = (s: string) => !!s && !/\bending\b/i.test(s.replace(/\(UEN ending \w+\)/i, '')) && !/^[\w &]{1,20}:/.test(s);
	if (!named(mine.from ? shop(to) : shop(from))) return null;
	if (mine.from && !mine.to) {
		return { direction: 'debit', amount_choice: 0, counterparty: shop(to) || null, account_last4: mine.from, occurred_at: null, confidence: 0.95 };
	}
	if (mine.to && !mine.from) {
		return { direction: 'credit', amount_choice: 0, counterparty: shop(from) || null, account_last4: mine.to, occurred_at: null, confidence: 0.95 };
	}
	return null;
}
