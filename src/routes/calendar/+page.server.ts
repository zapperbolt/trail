import { currentMonth, dailySpend, listDay, monthRange } from '$lib/server/ledger';
import { sgtDay } from '$lib/format';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, platform }) => {
	const db = platform!.env.DB;
	const m = url.searchParams.get('m');
	const month = m && /^\d{4}-\d{2}$/.test(m) ? m : currentMonth();
	const today = sgtDay(new Date().toISOString());
	const d = url.searchParams.get('d');
	// Every day of the month, in order. A month that starts on pay day runs across two calendar months.
	const range = monthRange(month);
	const days: string[] = [];
	for (let t = Date.parse(range.start); t < Date.parse(range.end); t += 86_400_000) days.push(sgtDay(new Date(t).toISOString()));
	const day = d && days.includes(d) ? d : days.includes(today) ? today : null;
	const [spend, dayRows] = await Promise.all([dailySpend(db, month), day ? listDay(db, day) : Promise.resolve([])]);
	return { month, today, day, days, spend, dayRows };
};
