<script lang="ts">
	import MonthNav from '$lib/components/MonthNav.svelte';
	import TxRow from '$lib/components/TxRow.svelte';
	import { dayLabel, money } from '$lib/format';

	let { data } = $props();

	const grid = $derived.by(() => {
		const firstDow = (new Date(`${data.days[0]}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
		const cells: ({ day: string; n: number; spend: number; future: boolean } | null)[] = Array(firstDow).fill(null);
		for (const day of data.days) cells.push({ day, n: Number(day.slice(8)), spend: data.spend[day] ?? 0, future: day > data.today });
		return cells;
	});
	const days = $derived(grid.filter((c) => c !== null));
	const past = $derived(days.filter((c) => !c.future));
	const max = $derived(Math.max(1, ...days.map((c) => c.spend)));
	const total = $derived(past.reduce((s, c) => s + c.spend, 0));
	const avg = $derived(past.length ? Math.round(total / past.length) : 0);
	const busiest = $derived(past.reduce((b, c) => (c.spend > (b?.spend ?? 0) ? c : b), null as (typeof past)[number] | null));
	const noSpend = $derived(past.filter((c) => c.spend <= 0).length);
	const selectedTotal = $derived(data.day ? (data.spend[data.day] ?? 0) : 0);

	const shade = (spend: number) => {
		if (spend <= 0) return '';
		const pct = Math.round(12 + (spend / max) * 80);
		return `background:color-mix(in srgb, var(--p2) ${pct}%, var(--color-card));color:${pct > 55 ? 'var(--on-p2)' : 'inherit'}`;
	};
</script>

<MonthNav title="Calendar" month={data.month} />

<div class="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-6">
	<div class="space-y-3 lg:space-y-5">
		<section class="card p-3 lg:p-5">
			<div class="grid grid-cols-7 gap-1 text-center text-[11px] text-muted lg:gap-2 lg:text-xs">
				{#each ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as w (w)}<span><span class="lg:hidden">{w[0]}</span><span class="hidden lg:inline">{w}</span></span>{/each}
			</div>
			<div class="mt-1 grid grid-cols-7 gap-1 lg:mt-2 lg:gap-2">
				{#each grid as c, i (i)}
					{#if c}
						<a
							href="?m={data.month}&d={c.day}"
							class="flex aspect-square flex-col items-center justify-center rounded-lg text-xs lg:aspect-[4/3] lg:items-start lg:justify-between lg:rounded-xl lg:p-2.5 lg:text-sm {c.future ? 'text-faint' : ''} {c.spend > 0 ? '' : 'bg-well'}"
							style="{shade(c.spend)}{c.day === data.day ? ';outline:2px solid var(--p1);outline-offset:1px' : ''}"
							aria-label="{c.day}: {money(c.spend, 'SGD')}"
						>
							<span class="font-medium">{c.n}</span>
							{#if c.spend > 0}<span class="amt hidden text-xs lg:block">{Math.round(c.spend / 100).toLocaleString('en-SG')}</span>{/if}
						</a>
					{:else}
						<span></span>
					{/if}
				{/each}
			</div>
		</section>

		<section class="card p-4">
			<div class="flex justify-between text-sm"><span class="text-muted">Daily spend</span><span class="amt font-semibold">{money(total, 'SGD')}</span></div>
			<div class="mt-3 flex h-20 items-end gap-[2px] lg:h-28">
				{#each days as c (c.day)}
					<div
						class="flex-1 rounded-t-sm"
						title="{c.day}: {money(c.spend, 'SGD')}"
						style="height:{Math.max(2, (Math.max(0, c.spend) / max) * 100)}%;background:{c.day === data.day
							? 'var(--p2)'
							: 'color-mix(in srgb, var(--p2) 30%, var(--color-card))'}"
					></div>
				{/each}
			</div>
		</section>
	</div>

	<div class="space-y-3 lg:space-y-5">
		<section class="grid grid-cols-3 gap-2">
			<div class="card p-3"><p class="text-xs text-muted">Daily avg</p><p class="amt mt-0.5 font-semibold">{money(avg, 'SGD')}</p></div>
			<div class="card p-3">
				<p class="text-xs text-muted">Busiest</p>
				<p class="mt-0.5 font-semibold">{busiest ? new Date(`${busiest.day}T12:00:00Z`).toLocaleDateString('en-SG', { timeZone: 'UTC', weekday: 'short', day: 'numeric' }) : '—'}</p>
			</div>
			<div class="card p-3"><p class="text-xs text-muted">No-spend days</p><p class="text-p1 mt-0.5 font-semibold">{noSpend}</p></div>
		</section>

		{#if data.day}
			<section>
				<div class="flex justify-between px-1 text-sm text-muted">
					<span>{dayLabel(data.day)}</span><span><span class="amt">{money(selectedTotal, 'SGD')}</span> spent</span>
				</div>
				{#if data.dayRows.length}
					<div class="card mt-1.5 divide-y divide-line px-4">
						{#each data.dayRows as t (t.id)}<TxRow {t} meta="time" />{/each}
					</div>
				{:else}
					<p class="card mt-1.5 p-4 text-sm text-muted">Nothing on this day.</p>
				{/if}
			</section>
		{/if}
	</div>
</div>
