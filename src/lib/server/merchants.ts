// Built-in categories for shops and services common in Singapore, so a new
// alert lands in a sensible category before the owner has written any rules.
// The owner's own rules always win; this only fills the gap (parser-owned
// column). Relative imports only: maintenance.ts bundles this file.

/**
 * Category name → names to look for. A name matches at the start of a word
 * ("shell" matches "SHELL BUKIT TIMAH", not "seashell"). A trailing space
 * means the whole word must match ("m1 " does not match "m1234").
 * Earlier categories win, so the specific names come first.
 */
const BUILTIN: [category: string, names: string[]][] = [
	// Cash taken out. It comes first so "ATM WITHDRAWAL - SHELL STATION" is cash, not petrol.
	['Cash', ['atm withdrawal', 'atm cash', 'cash withdrawal', 'atm ']],
	[
		'Food & drink',
		[
			'grabfood', 'grab food', 'foodpanda', 'food panda', 'mixue', 'wingstop', 'potato corner', 'bubble tea', 'drink stall', 'drinks stall', 'deliveroo', 'mcdonald', 'kfc ', 'burger king', 'subway', 'jollibee', 'mos burger',
			'starbucks', 'toast box', 'ya kun', 'kopitiam', 'koufu', 'food republic', 'foodfare', 'food junction', 'old chang kee',
			'breadtalk', 'bengawan solo', 'four leaves', 'liho', 'koi ', 'gong cha', 'chicha', 'playmade', 'luckin', 'coffee bean',
			'din tai fung', 'haidilao', 'sushiro', 'genki sushi', 'saizeriya', 'pastamania', 'nando', 'pizza hut', 'domino',
			'hawker', 'food court', 'coffeeshop', 'coffee shop', 'kopi', 'bakery', 'cafe', 'restaurant', 'eating house'
		]
	],
	[
		'Groceries',
		[
			'grabmart', 'fairprice', 'ntuc', 'sheng siong', 'cold storage', 'giant ', 'don don donki', 'donki', 'redmart', 'prime supermarket',
			'little farms', 'scarlett', 'hao mart', 'u stars', 'ryan s grocery', 'jasons', 'marketplace', 'supermarket', 'minimart', 'mini mart', '7 eleven', 'cheers '
		]
	],
	[
		'Transport',
		[
			'bus mrt', 'simplygo', 'transit link', 'transitlink', 'ez link', 'ezlink', 'sbs transit', 'smrt', 'lta ', 'gojek', 'tada ', 'ryde',
			'comfortdelgro', 'comfort taxi', 'cdg ', 'zig ', 'bluesg', 'getgo', 'tribecar', 'anywheel', 'helloride', 'shell ', 'esso', 'caltex', 'spc ',
			'sinopec', 'wilson parking', 'parking', 'carpark', 'erp ', 'grab'
		]
	],
	[
		'Bills & utilities',
		[
			'singtel', 'starhub', 'm1 ', 'simba', 'circles life', 'giga ', 'myrepublic', 'viewqwest', 'whizcomms', 'sp services', 'sp group',
			'sp digital', 'geneco', 'senoko', 'keppel electric', 'town council', 'iras', 'hdb ', 'prudential', 'aia ', 'great eastern',
			'singlife', 'income insurance', 'manulife'
		]
	],
	[
		'Entertainment',
		[
			'netflix', 'spotify', 'disney', 'youtube', 'apple com bill', 'golden village', 'gv ', 'shaw theatres', 'cathay cineplex', 'steam',
			'playstation', 'nintendo', 'xbox', 'sistic', 'ticketmaster', 'klook', 'pelago', 'karaoke'
		]
	],
	[
		'Health',
		[
			'guardian', 'watsons', 'unity pharmacy', 'raffles medical', 'healthway', 'parkway', 'fullerton health', 'polyclinic', 'clinic',
			'dental', 'pharmacy', 'hospital', 'medical'
		]
	],
	[
		'Shopping',
		[
			'shopee', 'lazada', 'amazon', 'amzn', 'taobao', 'tiktok shop', 'qoo10', 'zalora', 'shein', 'uniqlo', 'ikea', 'decathlon', 'daiso',
			'muji', 'popular book', 'courts', 'harvey norman', 'challenger', 'best denki', 'takashimaya', 'mustafa', 'zara ', 'cotton on'
		]
	]
];

/** True when a bank alert's text is about taking cash out of a machine. */
export function isAtmWithdrawal(text: string): boolean {
	return /\bATM\b[^\n]{0,80}\bwithdr|\bwithdr[^\n]{0,80}\bATM\b|\bcash withdrawal\b/i.test(text);
}

/** Income the name alone gives away. Earlier entries win. */
const BUILTIN_INCOME: [category: string, names: string[]][] = [
	['Cashback', ['shopback', 'cashback', 'cash rebate', 'rebate']],
	['Salary', ['salary', 'payroll']],
	['Allowance', ['allowance']]
];

/** A spending category fits money out (and its refund); an income one fits money in. */
export function categoryFits(kind: string | null | undefined, direction: string | null): boolean {
	if (!kind || kind === 'both') return true;
	return kind === 'income' ? direction === 'credit' : direction === 'debit' || direction === 'refund';
}

/** The built-in category name for a merchant, or null when it is not known. */
export function builtinCategory(counterparty: string | null, list = BUILTIN): string | null {
	if (!counterparty) return null;
	const name = ` ${counterparty.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
	for (const [category, names] of list) {
		if (names.some((n) => name.includes(` ${n}`))) return category;
	}
	return null;
}

/** The built-in income category for a payer, or null when it is not known. */
export function builtinIncomeCategory(counterparty: string | null): string | null {
	return builtinCategory(counterparty, BUILTIN_INCOME);
}
