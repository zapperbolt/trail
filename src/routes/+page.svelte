<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import MonthNav from '$lib/components/MonthNav.svelte';
	import Symbol from '$lib/components/Symbol.svelte';
	import TxRow from '$lib/components/TxRow.svelte';
	import Wordmark from '$lib/components/Wordmark.svelte';
	import { money, moneyParts } from '$lib/format';
	import { levelFill } from '$lib/levels';

	let { data } = $props();

	const sgd = $derived(data.summary.find((s) => s.currency === 'SGD'));
	const others = $derived(data.summary.filter((s) => s.currency !== 'SGD'));
	const cats = $derived(data.categories.filter((c) => c.currency === 'SGD'));
	const catTotal = $derived(Math.max(1, cats.reduce((s, c) => s + c.total, 0)));
	const stale = $derived(data.ages.filter((a) => a.bank !== 'Other' && a.days >= 7));
	const spent = $derived(sgd?.spend ?? 0);
	const spentParts = $derived(moneyParts(spent));
	const change = $derived(data.prevSpend > 0 && spent > 0 ? Math.round(((spent - data.prevSpend) / data.prevSpend) * 100) : null);
	const pace = $derived(data.pace);
	const today = $derived(data.today);
	const dayPct = $derived(today?.allowance && today.allowance.allowance > 0 ? Math.min(100, (today.spent / today.allowance.allowance) * 100) : 0);
	const due = (n: number) => (n === 0 ? 'about now' : n === 1 ? 'tomorrow' : `in ${n} days`);
	const barColour = $derived(levelFill(pace.level?.level));
</script>

<div class="mb-3 flex justify-center lg:hidden"><Wordmark class="h-10 w-auto" /></div>
<MonthNav title="Home" month={data.month} />

{#if data.setup}
	<section class="card mt-4 p-4 lg:p-5">
		<h2 class="text-lg font-semibold">Set up</h2>
		<p class="mt-1 text-sm text-muted">Trail fills itself in from your bank's alert emails. About five minutes, once.</p>
		<ol class="mt-3 space-y-4 text-sm">
			<li>
				<p class="font-medium">1. Copy your private address</p>
				<button type="button" class="mt-1.5 w-full rounded-xl bg-well p-3 text-left font-mono text-sm break-all" onclick={() => navigator.clipboard?.writeText(data.setup!.inbox)}>{data.setup.inbox}</button>
				<p class="mt-1 text-xs text-muted">Tap to copy. Keep it to yourself.</p>
			</li>
			<li>
				<p class="font-medium">2. Add it in Gmail</p>
				<p class="mt-0.5 text-muted">Gmail on a computer: Settings, "Forwarding and POP/IMAP", "Add a forwarding address". Paste the address.</p>
			</li>
			<li>
				<p class="font-medium">3. Confirm it</p>
				{#if data.setup.link}
					<a href={data.setup.link} target="_blank" rel="noopener noreferrer" class="btn mt-1.5 w-full">Confirm in Gmail</a>
				{:else}
					<p class="mt-0.5 text-muted">Gmail sends a confirmation here. Reopen this page after step 2 and a Confirm button appears.</p>
				{/if}
			</li>
			<li>
				<p class="font-medium">4. Forward your bank's alerts</p>
				<p class="mt-0.5 text-muted">
					Gmail: Settings, "Filters and blocked addresses", "Create a new filter". In From put your bank's address, then "Forward it to" your Trail address. Find your bank's address in <a href="/settings" class="text-p1 font-medium">Settings, Banks</a>: tap it to copy.
				</p>
			</li>
			<li>
				<p class="font-medium">5. Make your bank email you about every payment</p>
				<p class="mt-0.5 text-muted">
					Banks only send an alert above a set amount, often S$10, S$50 or S$500, so small payments never reach Trail. In your bank's app, find the alert or notification settings and set the amount to the lowest it allows (S$0.01), with email switched on, for card payments, PayNow and transfers, and ATM withdrawals.
				</p>
			</li>
		</ol>
		<p class="mt-4 border-t border-line pt-3 text-sm text-muted">
			Want your history now? <a href="/import" class="text-p1 font-medium">Upload a DBS or POSB statement</a>, or <a href="/add" class="text-p1 font-medium">add something by hand</a>.
		</p>
	</section>
{/if}

<div class="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start lg:gap-5 xl:grid-cols-3">
	<div class="space-y-3 lg:space-y-5">
		<section class="card p-5 text-center">
			<p class="text-sm text-muted">Spent this month</p>
			<p class="amt figure mt-1 text-4xl">{spentParts.whole}<span class="cents">{spentParts.cents}</span></p>
			<div class="mt-4 grid grid-cols-2 gap-2 text-left">
				<div class="tint-1 min-w-0 rounded-xl p-3">
					<p class="flex items-center gap-1 text-xs text-muted"><Icon name="in" size={14} /> Income</p>
					<p class="amt text-p1 mt-0.5 text-lg font-semibold">{money(sgd?.income ?? 0, 'SGD')}</p>
				</div>
				<div class="tint-1 min-w-0 rounded-xl p-3">
					<p class="flex items-center gap-1 text-xs text-muted"><Icon name="in" size={14} /> Other in</p>
					<p class="amt text-p1 mt-0.5 text-lg font-semibold">{money(sgd?.otherIn ?? 0, 'SGD')}</p>
				</div>
			</div>
			{#if data.held.total !== null}
				<a href="/accounts" class="mt-2 flex items-center justify-between gap-3 rounded-xl bg-well p-3 text-left text-sm">
					<span class="min-w-0">
						<span class="block text-muted">You have about</span>
						{#if data.held.savings > 0}<span class="amt block text-xs text-muted">{money(data.held.savings, 'SGD')} of it saved</span>{/if}
					</span>
					<span class="amt shrink-0 font-semibold">{money(data.held.total, 'SGD')}</span>
				</a>
			{/if}
			{#if change !== null && Math.abs(change) >= 1}
				<p class="mt-3 text-xs text-muted">
					Spending is {change > 0 ? 'up' : 'down'}
					{Math.abs(change)}% on {pace.state === 'current' ? 'the same point last month' : 'the month before'}.
				</p>
			{/if}
			{#each others as o (o.currency)}
				<p class="amt mt-3 text-xs text-muted">
					Also {o.currency}:{#if o.income + o.otherIn > 0} in {money(o.income + o.otherIn, o.currency)} ·{/if} out {money(o.spend, o.currency)}
				</p>
			{/each}
		</section>

		{#if today}
			<section class="card p-4">
				<div class="flex items-baseline justify-between">
					<h2 class="font-semibold">Today</h2>
					<span class="amt text-lg font-semibold">{money(today.spent, 'SGD')}</span>
				</div>
				{#if today.allowance && today.allowance.allowance === 0}
					<p class="text-bad mt-1 text-sm font-medium">This month's budget is used up, so nothing is left for today.</p>
				{:else if today.allowance}
					<div class="bar mt-2.5"><div style="width:{dayPct}%;background:{levelFill(today.allowance.left < 0 ? 'over' : null)}"></div></div>
					<p class="mt-2 text-sm {today.allowance.left < 0 ? 'text-bad font-medium' : 'text-muted'}">
						{#if today.allowance.left < 0}
							<span class="amt">{money(-today.allowance.left, 'SGD')}</span> over today's <span class="amt">{money(today.allowance.allowance, 'SGD')}</span>.
						{:else}
							<span class="amt">{money(today.allowance.left, 'SGD')}</span> left of today's <span class="amt">{money(today.allowance.allowance, 'SGD')}</span>.
						{/if}
					</p>
				{:else if today.usual !== null}
					<p class="mt-1 text-sm text-muted">A usual day this month is <span class="amt">{money(today.usual, 'SGD')}</span>.</p>
				{:else if today.spent === 0}
					<p class="mt-1 text-sm text-muted">Nothing spent yet today.</p>
				{/if}
			</section>
		{/if}

		{#if pace.budget && pace.level}
			<a href="/budgets?m={data.month}" class="card block p-4">
				<div class="flex flex-wrap items-baseline justify-between gap-x-3">
					<h2 class="font-semibold">Budget</h2>
					<span class="amt text-sm text-muted">{money(spent, 'SGD')} of {money(pace.budget, 'SGD')}</span>
				</div>
				<div class="bar mt-2.5"><div style="width:{Math.min(100, pace.level.pct)}%;background:{barColour}"></div></div>
				{#if pace.level.level === 'over'}
					<p class="text-bad mt-2 text-sm font-medium">Over budget by <span class="amt">{money(spent - pace.budget, 'SGD')}</span>.</p>
				{:else if pace.level.level === 'warn'}
					<p class="text-warn mt-2 text-sm font-medium">{pace.level.pct}% of the budget is used.</p>
				{/if}
				{#if pace.safe !== null}
					<p class="mt-2 text-sm text-muted">On track for <span class="amt font-medium {pace.forecast > pace.budget ? 'text-warn' : ''}">{money(pace.forecast, 'SGD')}</span></p>
				{/if}
			</a>
		{:else if pace.state === 'current'}
			<a href="/budgets?m={data.month}" class="card flex items-center gap-3 p-3">
				<span class="icon-tile"><Icon name="target" size={18} /></span>
				<span class="flex-1">
					<span class="block font-semibold">On track for <span class="amt">{money(pace.forecast, 'SGD')}</span></span>
					<span class="block text-xs text-muted">Set a monthly budget to see what's safe to spend</span>
				</span>
				<Icon name="right" size={18} class="text-muted" />
			</a>
		{/if}

		{#if data.reviewCount > 0}
			<a href="/review" class="card flex items-center gap-3 p-3">
				<span class="icon-tile tint-2 text-p2"><Icon name="alert" size={18} /></span>
				<span class="flex-1">
					<span class="block font-semibold">{data.reviewCount} to check</span>
					<span class="block text-xs text-muted">Emails the app wasn't sure about</span>
				</span>
				<Icon name="right" size={18} class="text-muted" />
			</a>
		{/if}

		{#if stale.length}
			<p class="card p-3 text-sm text-muted">
				No alerts from {stale.map((s) => `${s.bank} for ${s.days} days`).join(', ')}. Check Gmail is still forwarding them.
			</p>
		{/if}
	</div>

	<div class="space-y-3 lg:space-y-5">
		<section class="card p-4">
			<div class="flex items-baseline justify-between">
				<h2 class="font-semibold">Where it went</h2>
				<a href="/insights?m={data.month}" class="text-p1 text-sm font-medium">Insights</a>
			</div>
			{#if cats.length}
				<ul class="mt-3 space-y-3">
					{#each cats.slice(0, 3) as c (c.name)}
						<li>
							<a href="/transactions?m={data.month}&cat={c.id ?? 'none'}" class="block">
								<div class="flex justify-between gap-3 text-sm">
									<span class="min-w-0 truncate">{c.name} <span class="text-muted">{Math.round((c.total / catTotal) * 100)}%</span></span>
									<span class="amt shrink-0 font-medium">{money(c.total, 'SGD')}</span>
								</div>
								<div class="bar mt-1.5"><div style="width:{(c.total / catTotal) * 100}%;background:var(--p2)"></div></div>
							</a>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="mt-2 text-sm text-muted">No spending this month yet.</p>
			{/if}
			{#if cats.some((c) => c.id === null)}
				<a href="/review#sort" class="text-p1 mt-3 flex items-center gap-1.5 text-sm font-medium"><Icon name="tag" size={15} /> Sort uncategorised</a>
			{/if}
		</section>

		{#if data.comingUp.length}
			<section class="card p-4">
				<div class="flex items-baseline justify-between">
					<h2 class="font-semibold">This week</h2>
					<a href="/subscriptions" class="text-p1 text-sm font-medium">Subscriptions</a>
				</div>
				<ul class="mt-2">
					{#each data.comingUp as r (r.key)}
						<li class="flex justify-between gap-3 py-1.5 text-sm">
							<span class="min-w-0 truncate">{r.name} <span class="text-muted">{due(r.inDays)}</span></span>
							<span class="amt shrink-0 font-medium">{money(r.amount, 'SGD')}</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if data.sources.length}
			<section class="card p-4">
				<h2 class="font-semibold">Where it came from</h2>
				<ul class="mt-2">
					{#each data.sources as s (s.name + s.currency)}
						<li>
							<a href="/transactions?m={data.month}&f=in&cat={s.id ?? 'none'}" class="flex justify-between gap-3 py-1.5 text-sm">
								<span class="min-w-0 truncate {s.id === null ? 'text-muted' : ''}">{s.name} <span class="text-muted">×{s.n}</span></span>
								<span class="amt text-p1 shrink-0 font-medium">{money(s.total, s.currency)}</span>
							</a>
						</li>
					{/each}
				</ul>
				{#if data.sources.some((s) => s.id === null)}
					<a href="/review#sort" class="text-p1 mt-2 flex items-center gap-1.5 text-sm font-medium"><Icon name="tag" size={15} /> Sort uncategorised</a>
				{/if}
			</section>
		{/if}
	</div>

	<section class="card p-4 lg:col-span-2 xl:col-span-1">
		<div class="flex items-baseline justify-between">
			<h2 class="font-semibold">History</h2>
			<a href="/transactions?m={data.month}" class="text-p1 text-sm font-medium">See all</a>
		</div>
		{#if data.recent.length === 0}
			<div class="py-6 text-center">
				<Symbol class="mx-auto h-12 w-12 text-muted" />
				<p class="mt-3 text-sm text-muted">Nothing yet. Bank alerts show up here once Gmail forwards them.</p>
			</div>
		{:else}
			<div class="mt-1 divide-y divide-line">
				{#each data.recent as t (t.id)}<TxRow {t} />{/each}
			</div>
		{/if}
	</section>
</div>
