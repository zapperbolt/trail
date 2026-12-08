import { describe, expect, it } from 'vitest';
import { bankKey, bankOf, BUILTIN_BANKS, cleanDomain, parseBanks, quotesBank } from './banks';

// A bank that is not built in, as the owner would add it. Made up.
const extra = [{ name: 'Kopi Bank', domain: 'kopibank.sg' }];

describe('banks', () => {
	it('knows the built-in banks and the ones added', () => {
		expect(bankOf('ibanking.alert@dbs.com', [])).toBe('dbs');
		expect(bankOf('alerts@mail.posb.com.sg', [])).toBe('dbs');
		expect(bankOf('hello@trustbank.sg', [])).toBe('trust');
		expect(bankOf('unialerts@uobgroup.com', [])).toBe('uob');
		expect(bankOf('x@alerts.ocbc.com', [])).toBe('ocbc');
		expect(bankOf('x@sc.com', [])).toBe('standard');
		expect(bankOf('x@welcome.aexp.com', [])).toBe('amex');
		expect(bankOf('alerts@kopibank.sg', [])).toBeNull();
		expect(bankOf('alerts@mail.kopibank.sg', extra)).toBe('kopi');
	});
	it('is not fooled by a lookalike domain', () => {
		expect(bankOf('x@notdbs.com', [])).toBeNull();
		expect(bankOf('x@dbs.com.evil.net', [])).toBeNull();
		expect(bankOf('x@fakeocbc.com', [])).toBeNull();
		expect(bankOf('x@notsc.com', [])).toBeNull();
		expect(bankOf('x@fakekopibank.sg', extra)).toBeNull();
	});
	it('tidies a domain and refuses public mail', () => {
		expect(cleanDomain(' Alerts@OCBC.com ')).toBe('ocbc.com');
		expect(cleanDomain('https://www.uob.com.sg/personal')).toBe('uob.com.sg');
		expect(cleanDomain('gmail.com')).toBeNull();
		expect(cleanDomain('ocbc')).toBeNull();
		expect(cleanDomain('')).toBeNull();
	});
	it('reads stored banks and drops anything malformed', () => {
		expect(parseBanks(JSON.stringify([...extra, { name: 'X', domain: 'gmail.com' }, 7]))).toEqual(extra);
		expect(parseBanks('not json')).toEqual([]);
		expect(parseBanks(null)).toEqual([]);
	});
	it('names accounts by the first word', () => {
		expect(bankKey('OCBC Bank')).toBe('ocbc');
		// A built-in key is what its name would give, so accounts made earlier still match.
		for (const b of BUILTIN_BANKS.filter((b) => !['boc', 'amex', 'dbs'].includes(b.key))) expect(bankKey(b.name)).toBe(b.key);
		expect(new Set(BUILTIN_BANKS.map((b) => b.key)).size).toBe(BUILTIN_BANKS.length);
		expect(bankKey('  ')).toBe('other');
	});
	it('spots a quoted bank alert in a hand-forwarded email', () => {
		expect(quotesBank('From: DBS <ibanking.alert@dbs.com>', [])).toBe(true);
		expect(quotesBank('From: Kopi <alerts@kopibank.sg>', [])).toBe(false);
		expect(quotesBank('From: Kopi <alerts@kopibank.sg>', extra)).toBe(true);
		expect(quotesBank('hello@notdbs.com', [])).toBe(false);
		// A bank's name at the front of someone else's domain is not the bank.
		expect(quotesBank('From: x@dbs.com.elsewhere.example', [])).toBe(false);
		expect(quotesBank('It came from ibanking.alert@dbs.com.', [])).toBe(true);
	});
});
