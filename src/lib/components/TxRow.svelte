<script lang="ts">
	import Icon, { iconFor } from './Icon.svelte';
	import { DIRECTION_LABEL, money, sgtTime } from '$lib/format';
	import type { LedgerRow } from '$lib/server/ledger';

	let { t, meta = 'date', showReasons = false }: { t: LedgerRow; meta?: 'date' | 'time'; showReasons?: boolean } = $props();

	const incoming = $derived(t.direction === 'credit' || t.direction === 'refund');
	const sign = $derived(incoming ? '+' : t.direction === 'debit' ? '−' : '');
	const title = $derived(t.counterparty ?? DIRECTION_LABEL[t.direction ?? ''] ?? 'Needs a look');
	const sub = $derived(
		[
			meta === 'time' ? sgtTime(t.occurred_at) : null,
			t.category_name ?? (t.direction === 'transfer' ? 'Transfer' : t.direction === 'debit' || t.direction === 'credit' ? 'Uncategorised' : DIRECTION_LABEL[t.direction ?? ''])
		]
			.filter(Boolean)
			.join(' · ')
	);
	const reasons = $derived.by(() => {
		try {
			return t.review_reasons ? (JSON.parse(t.review_reasons) as string[]).join(' · ') : '';
		} catch {
			return '';
		}
	});
	const day = $derived(
		new Date(t.occurred_at).toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short' })
	);
</script>

<a href="/transactions/{t.id}" class="flex items-center gap-3 py-2.5 {t.ignored ? 'opacity-50' : ''}">
	<span class="icon-tile"><Icon name={iconFor(t.category_name, t.direction)} size={18} /></span>
	<span class="min-w-0 flex-1">
		<span class="block truncate font-medium">
			{title}
			{#if t.needs_review && !t.confirmed_at}
				<span class="tint-2 text-p2 ml-1 rounded px-1.5 py-0.5 align-middle text-[10px] font-semibold">check</span>
			{/if}
		</span>
		<span class="block truncate text-xs text-muted">{sub}</span>
		{#if showReasons && reasons}<span class="text-p2 block text-xs">{reasons}</span>{/if}
	</span>
	<span class="shrink-0 text-right">
		<span class="amt block font-medium {incoming ? 'text-p1' : ''}">{sign}{money(t.amount_minor, t.currency, false)}</span>
		{#if meta === 'date'}<span class="block text-xs text-muted">{day}</span>{/if}
	</span>
</a>
