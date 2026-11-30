<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import MonthNav from '$lib/components/MonthNav.svelte';
	import { money } from '$lib/format';

	let { data } = $props();

	// The trend compares everything that came in with what went out; income alone is often nothing for a month.
	const trend = $derived(data.trend.map((t) => ({ ...t, moneyIn: t.income + t.otherIn })));
	const trendMax = $derived(Math.max(1, ...trend.flatMap((t) => [t.moneyIn, t.spend])));
	const catMax = $derived(Math.max(1, ...data.categories.flatMap((c) => [c.total, c.before])));
	const dayMax = $derived(Math.max(1, ...data.weekdays.map((d) => d.average)));
	const DAY_NAME: Record<string, string> = { Mon: 'Mondays', Tue: 'Tuesdays', Wed: 'Wednesdays', Thu: 'Thursdays', Fri: 'Fridays', Sat: 'Saturdays', Sun: 'Sundays' };
	// The one thing worth saying about the weekdays: which costs most, and against what.
	const dayNote = $derived.by(() => {
		const sorted = [...data.weekdays].sort((a, b) => b.average - a.average);
		const top = sorted[0];
		const rest = sorted.slice(1).filter((d) => d.average > 0);
		if (!top?.average || rest.length < 2) return null;
		const usual = Math.round(rest.reduce((s, d) => s + d.average, 0) / rest.length);
		return top.average >= usual * 1.3 ? { day: DAY_NAME[top.label], top: top.average, usual } : null;
	});
	const partMax = $derived(Math.max(1, ...data.parts.map((d) => d.total)));
	const shortMonth = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-SG', { month: 'short', timeZone: 'UTC' });
	const TONE = { up: 'out', down: 'in', note: 'alert' } as const;
	const whole = (minor: number) => money(minor, 'SGD', false).replace(/\.\d+$/, '');
	const pct = (v: number, max: number) => `${Math.max(v > 0 ? 2 : 0, (v / max) * 100)}%`;
</script>

<MonthNav title="Insights" month={data.month} />

<div class="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3 lg:gap-5">
	<!-- Six-month trend -->
	<section class="card p-4 lg:col-span-2 lg:p-5">
		<div class="flex flex-wrap items-baseline justify-between gap-2">
			<h2 class="font-semibold">Last 6 months</h2>
			<p class="flex gap-4 text-xs text-muted">
				<span class="flex items-center gap-1.5"><span class="h-2.5 w-2.5 rounded-sm" style="background:var(--p1)"></span>Money in</span>
				<span class="flex items-center gap-1.5"><span class="h-2.5 w-2.5 rounded-sm" style="background:var(--p2)"></span>Spending</span>
			</p>
		</div>
		<div class="mt-4 flex gap-3 lg:gap-6">
			{#each trend as t (t.month)}
				<div class="min-w-0 flex-1 text-center text-xs">
					<div class="flex h-44 items-end justify-center gap-[2px] border-b border-line">
						<div class="w-full max-w-7 rounded-t" style="height:{pct(t.moneyIn, trendMax)};background:var(--p1)" title="{shortMonth(t.month)} money in: {money(t.moneyIn, 'SGD')} (income {money(t.income, 'SGD')})"></div>
						<div class="w-full max-w-7 rounded-t" style="height:{pct(t.spend, trendMax)};background:var(--p2)" title="{shortMonth(t.month)} spending: {money(t.spend, 'SGD')}"></div>
					</div>
					<p class="mt-2 font-medium {t.month === data.month ? '' : 'text-muted'}">{shortMonth(t.month)}</p>
					<p class="amt truncate text-muted"><span class="sr-only">Money in</span> {whole(t.moneyIn)}</p>
					<p class="amt truncate text-muted"><span class="sr-only">Spending</span> {whole(t.spend)}</p>
				</div>
			{/each}
		</div>
	</section>

	<!-- This month -->
	<section class="card p-4 lg:p-5">
		<h2 class="font-semibold">This month</h2>
		<dl class="mt-2 divide-y divide-line text-sm">
			<div class="flex justify-between py-2"><dt class="text-muted">Income</dt><dd class="amt font-medium">{money(data.income, 'SGD')}</dd></div>
			<div class="flex justify-between py-2"><dt class="text-muted">Other in</dt><dd class="amt font-medium">{money(data.otherIn, 'SGD')}</dd></div>
			<div class="flex justify-between py-2"><dt class="text-muted">Spending</dt><dd class="amt font-medium">{money(data.spend, 'SGD')}</dd></div>
			<div class="flex justify-between py-2">
				<dt class="text-muted"><a href="/subscriptions" class="text-p1">Subscriptions</a></dt>
				<dd class="amt font-medium">{money(data.recurringMonthly, 'SGD')}</dd>
			</div>
		</dl>
	</section>

	<!-- Plain-language lines -->
	<section class="card p-4 lg:p-5">
		<h2 class="font-semibold">Highlights</h2>
		{#if data.lines.length}
			<ul class="mt-3 space-y-3 text-sm">
				{#each data.lines as l (l.text)}
					<li class="flex items-start gap-2.5">
						<span class="icon-tile h-7 w-7 rounded-lg"><Icon name={TONE[l.tone]} size={15} /></span>
						<span class="amt pt-0.5">{l.text}</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="mt-2 text-sm text-muted">Nothing unusual yet. This fills in once there's a month or two to compare.</p>
		{/if}
	</section>

	<!-- Categories against last month -->
	<section class="card p-4 lg:p-5">
		<div class="flex flex-wrap items-baseline justify-between gap-2">
			<h2 class="font-semibold">Categories</h2>
			<p class="flex gap-3 text-xs text-muted">
				<span class="flex items-center gap-1.5"><span class="h-2.5 w-2.5 rounded-sm" style="background:var(--p2)"></span>Now</span>
				<span class="flex items-center gap-1.5"><span class="h-2.5 w-2.5 rounded-sm bg-faint"></span>Last month</span>
			</p>
		</div>
		{#if data.categories.length}
			<ul class="mt-3 space-y-3">
				{#each data.categories as c (c.name)}
					<li>
						<a href="/transactions?m={data.month}&cat={c.id ?? 'none'}" class="block">
							<div class="flex justify-between gap-3 text-sm">
								<span class="truncate">{c.name}</span>
								<span class="amt shrink-0"><span class="font-medium">{money(c.total, 'SGD')}</span> <span class="text-muted">/ {money(c.before, 'SGD')}</span></span>
							</div>
							<div class="mt-1.5 space-y-[2px]">
								<div class="h-1.5 rounded-r-full" style="width:{pct(c.total, catMax)};background:var(--p2)"></div>
								<div class="h-1.5 rounded-r-full bg-faint" style="width:{pct(c.before, catMax)}"></div>
							</div>
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="mt-2 text-sm text-muted">No spending this month yet.</p>
		{/if}
	</section>

	<!-- Top merchants -->
	<section class="card p-4 lg:p-5">
		<h2 class="font-semibold">Top merchants</h2>
		{#if data.merchants.length}
			<ul class="mt-2 divide-y divide-line text-sm">
				{#each data.merchants as mch (mch.name)}
					<li>
						<a href="/transactions?m={data.month}&q={encodeURIComponent(mch.name)}" class="flex justify-between gap-3 py-2">
							<span class="min-w-0 truncate">{mch.name} <span class="text-muted">×{mch.n}</span></span>
							<span class="amt shrink-0 font-medium">{money(mch.total, 'SGD')}</span>
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="mt-2 text-sm text-muted">No spending this month yet.</p>
		{/if}
	</section>

	<!-- When -->
	<section class="card p-4 lg:col-span-2 lg:p-5">
		<h2 class="font-semibold">When you spend</h2>
		<div class="grid gap-x-8 lg:grid-cols-2">
		<div>
		<p class="mt-1 text-sm text-muted">
			{#if dayNote}
				{dayNote.day} cost you the most: about <span class="amt font-medium text-ink">{money(dayNote.top, 'SGD')}</span> each, against {money(dayNote.usual, 'SGD')} on other days.
			{:else}
				What an average day of the week costs you.
			{/if}
		</p>
		<div class="mt-3 flex h-24 items-end gap-2" aria-hidden="true">
			{#each data.weekdays as d (d.label)}
				<div class="h-full flex-1 content-end">
					<div class="rounded-t" style="height:{pct(d.average, dayMax)};background:var(--p2)"></div>
				</div>
			{/each}
		</div>
		<div class="mt-1 flex gap-2 text-center text-[11px] text-muted">
			{#each data.weekdays as d (d.label)}
				<span class="flex-1">{d.label}<span class="amt block text-ink">{d.average ? 'S$' + whole(d.average) : '–'}</span></span>
			{/each}
		</div>
		</div>
		{#if data.parts.length}
		<div>
			<h3 class="eyebrow mt-5 lg:mt-1">Time of day</h3>
			<ul class="mt-2 space-y-2 text-sm">
				{#each data.parts as p (p.label)}
					<li>
						<div class="flex justify-between"><span>{p.label} <span class="text-xs text-muted">{p.hint}</span></span><span class="amt font-medium">{money(p.total, 'SGD')}</span></div>
						<div class="bar mt-1"><div style="width:{pct(p.total, partMax)};background:var(--p2)"></div></div>
					</li>
				{/each}
			</ul>
			<p class="mt-2 text-xs text-muted">From {data.timed} payments with a known time. Statement entries have none.</p>
		</div>
		{/if}
		</div>
	</section>

	<!-- Small spends -->
	<section class="card p-4 lg:p-5">
		<h2 class="font-semibold">Small spends that add up</h2>
		{#if data.leaks.length}
			<ul class="mt-2 divide-y divide-line text-sm">
				{#each data.leaks as l (l.name)}
					<li class="flex items-center justify-between gap-3 py-2">
						<span class="min-w-0">
							<span class="block truncate">{l.name}</span>
							<span class="amt block text-xs text-muted">×{l.count} · about {money(Math.round(l.total / l.count), 'SGD')} each</span>
						</span>
						<span class="amt shrink-0 font-medium">{money(l.total, 'SGD')}</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="mt-2 text-sm text-muted">No small buys piling up this month.</p>
		{/if}
	</section>
</div>
