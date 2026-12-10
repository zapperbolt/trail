<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import MonthNav from '$lib/components/MonthNav.svelte';
	import TxRow from '$lib/components/TxRow.svelte';
	import { DIRECTION_LABEL, dayLabel, money, sgtDay, sgtTime } from '$lib/format';
	import type { LedgerRow } from '$lib/server/ledger';

	let { data } = $props();

	// Everything except month and flow, as a query-string tail.
	const rest = $derived.by(() => {
		const p = new URLSearchParams();
		for (const k of ['q', 'cat', 'acc', 'min', 'max', 'from', 'to'] as const) if (data[k]) p.set(k, data[k]);
		const s = p.toString();
		return s ? `&${s}` : '';
	});
	const flowPart = $derived(data.flow === 'all' ? '' : `&f=${data.flow}`);
	const flowHref = (f: string) => `?m=${data.month}${f === 'all' ? '' : `&f=${f}`}${rest}`;

	// svelte-ignore state_referenced_locally
	let showFilters = $state(data.filtered);

	const totals = $derived.by(() => {
		let inn = 0;
		let out = 0;
		for (const r of data.rows) {
			if (r.ignored || (r.possible_dup_of !== null && !r.confirmed_at) || r.currency !== 'SGD' || r.amount_minor === null) continue;
			if (r.direction === 'credit') inn += r.amount_minor;
			else if (r.direction === 'debit') out += r.amount_minor;
			else if (r.direction === 'refund') out -= r.amount_minor;
		}
		return { inn, out };
	});

	// Phone: grouped by Singapore day, newest first, with a net total per day.
	const days = $derived.by(() => {
		const map = new Map<string, LedgerRow[]>();
		for (const r of data.rows) {
			const d = sgtDay(r.occurred_at);
			if (!map.has(d)) map.set(d, []);
			map.get(d)!.push(r);
		}
		return [...map.entries()].map(([day, rows]) => {
			const net = rows.reduce((sum, r) => {
				if (r.ignored || (r.possible_dup_of !== null && !r.confirmed_at) || r.currency !== 'SGD' || r.amount_minor === null) return sum;
				if (r.direction === 'credit' || r.direction === 'refund') return sum + r.amount_minor;
				if (r.direction === 'debit') return sum - r.amount_minor;
				return sum;
			}, 0);
			return { day, rows, net };
		});
	});

	const sign = (r: LedgerRow) => (r.direction === 'credit' || r.direction === 'refund' ? '+' : r.direction === 'debit' ? '−' : '');
	const shortDay = (iso: string) =>
		new Date(iso).toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', year: '2-digit' });
</script>

{#if data.scope === 'month'}
	<MonthNav title="Activity" month={data.month} extra="{flowPart}{rest}" />
{:else}
	<header class="flex items-center justify-between gap-4">
		<h1 class="text-xl font-bold tracking-tight lg:text-2xl">Activity</h1>
		<span class="text-sm text-muted">{data.scope === 'all' ? 'All time' : `${data.from || 'Start'} to ${data.to || 'today'}`}</span>
	</header>
{/if}

<form method="GET" class="mt-4">
	<input type="hidden" name="m" value={data.month} />
	{#if data.flow !== 'all'}<input type="hidden" name="f" value={data.flow} />{/if}
	<div class="flex gap-2">
		<label class="relative flex-1">
			<span class="sr-only">Search</span>
			<Icon name="search" size={18} class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
			<input name="q" value={data.q} placeholder="Search merchant or note" class="field mt-0 pl-10" />
		</label>
		<button type="button" class="btn-ghost px-3 lg:hidden" onclick={() => (showFilters = !showFilters)} aria-expanded={showFilters}>
			Filters
		</button>
		<button class="btn hidden px-5 lg:inline-flex">Search</button>
	</div>

	<div class="card mt-2 grid-cols-2 gap-3 p-3 lg:grid lg:grid-cols-[repeat(6,minmax(0,1fr))_auto] lg:items-end {showFilters ? 'grid' : 'hidden'}">
		<label class="text-xs text-muted">
			Category
			<select name="cat" class="field-sm mt-1">
				<option value="">Any</option>
				<option value="none" selected={data.cat === 'none'}>Uncategorised</option>
				{#each data.categories as c (c.id)}<option value={c.id} selected={data.cat === String(c.id)}>{c.name}</option>{/each}
			</select>
		</label>
		<label class="text-xs text-muted">
			Account
			<select name="acc" class="field-sm mt-1">
				<option value="">Any</option>
				{#each data.accounts as a (a.id)}
					<option value={a.id} selected={data.acc === String(a.id)}>{a.nickname ?? `${a.institution.toUpperCase()} •${a.last4}`}</option>
				{/each}
			</select>
		</label>
		<label class="text-xs text-muted">Min amount<input name="min" value={data.min} inputmode="decimal" placeholder="Any" class="field-sm mt-1" /></label>
		<label class="text-xs text-muted">Max amount<input name="max" value={data.max} inputmode="decimal" placeholder="Any" class="field-sm mt-1" /></label>
		<label class="text-xs text-muted">From<input name="from" type="date" value={data.from} class="field-sm mt-1" /></label>
		<label class="text-xs text-muted">To<input name="to" type="date" value={data.to} class="field-sm mt-1" /></label>
		<div class="col-span-2 flex gap-2 lg:col-span-1">
			<button class="btn btn-sm flex-1">Apply</button>
			{#if data.filtered}<a href="?m={data.month}{flowPart}" class="btn-ghost btn-sm">Clear</a>{/if}
		</div>
	</div>
</form>

<div class="mt-3 flex flex-wrap items-center gap-3">
	<nav class="seg w-full lg:w-auto" aria-label="Show">
		<a href={flowHref('all')} class={data.flow === 'all' ? 'on' : ''}>All</a>
		<a href={flowHref('in')} class={data.flow === 'in' ? 'on' : ''}>Income</a>
		<a href={flowHref('out')} class={data.flow === 'out' ? 'on' : ''}>Expense</a>
	</nav>
	<p class="flex-1 text-sm text-muted">
		{data.rows.length}{data.capped ? '+' : ''}
		{data.rows.length === 1 ? 'transaction' : 'transactions'} · in <span class="amt">{money(totals.inn, 'SGD')}</span> · out
		<span class="amt">{money(totals.out, 'SGD')}</span>
	</p>
	<a href="/export?m={data.month}{flowPart}{rest}" class="text-p1 flex items-center gap-1 text-sm font-medium" data-sveltekit-reload>
		<Icon name="download" size={16} /> CSV
	</a>
</div>
{#if data.capped}<p class="mt-2 text-xs text-muted">Showing the newest {data.rows.length}. Narrow the filters to see older ones.</p>{/if}

{#if data.rows.length === 0}
	<p class="card mt-4 p-4 text-sm text-muted">{data.filtered ? 'Nothing matches these filters.' : 'No transactions here yet.'}</p>
{:else}
	<!-- Phone: day groups -->
	<div class="lg:hidden">
		{#each days as d (d.day)}
			<div class="mt-5 flex justify-between px-1 text-sm text-muted">
				<span>{dayLabel(d.day)}</span>
				<span class="amt">{d.net > 0 ? '+' : ''}{money(d.net, 'SGD', false)}</span>
			</div>
			<div class="card mt-1.5 divide-y divide-line px-4">
				{#each d.rows as t (t.id)}<TxRow {t} meta="time" />{/each}
			</div>
		{/each}
	</div>

	<!-- Desktop: table -->
	<div class="card mt-4 hidden overflow-hidden lg:block" role="table" aria-label="Transactions">
		<div class="eyebrow grid grid-cols-[7.5rem_minmax(0,1fr)_9rem_8rem_7rem] gap-4 border-b border-line bg-well px-5 py-2.5" role="row">
			<span role="columnheader">Date</span>
			<span role="columnheader">Name</span>
			<span role="columnheader">Category</span>
			<span role="columnheader">Account</span>
			<span role="columnheader" class="text-right">Amount</span>
		</div>
		{#each data.rows as t (t.id)}
			<a
				href="/transactions/{t.id}"
				role="row"
				class="grid grid-cols-[7.5rem_minmax(0,1fr)_9rem_8rem_7rem] items-center gap-4 border-b border-line px-5 py-2.5 text-sm last:border-b-0 hover:bg-well {t.ignored ? 'opacity-50' : ''}"
			>
				<span role="cell" class="text-muted">{shortDay(t.occurred_at)} <span class="text-faint">{sgtTime(t.occurred_at)}</span></span>
				<span role="cell" class="truncate font-medium">
					{t.counterparty ?? DIRECTION_LABEL[t.direction ?? ''] ?? 'Needs a look'}
					{#if t.needs_review && !t.confirmed_at}
						<span class="tint-2 text-p2 ml-1 rounded px-1.5 py-0.5 align-middle text-[10px] font-semibold">check</span>
					{/if}
					{#if t.note}<span class="ml-2 font-normal text-muted">{t.note}</span>{/if}
				</span>
				<span role="cell" class="truncate text-muted">{t.category_name ?? (t.direction === 'transfer' ? 'Transfer' : 'Uncategorised')}</span>
				<span role="cell" class="truncate text-muted">{t.account_label ?? '—'}</span>
				<span role="cell" class="amt text-right font-medium {sign(t) === '+' ? 'text-p1' : ''}">{sign(t)}{money(t.amount_minor, t.currency, false)}</span>
			</a>
		{/each}
	</div>
{/if}
