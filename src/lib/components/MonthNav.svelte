<script lang="ts">
	import Icon from './Icon.svelte';
	import { page } from '$app/state';
	import { shiftMonth } from '$lib/format';
	import { monthLabel } from '$lib/payday';

	// Phone: the month with arrows fills the row. Desktop: page title on the
	// left, month switcher on the right.
	let { title, month, extra = '' }: { title: string; month: string; extra?: string } = $props();
</script>

<header class="flex items-center justify-between gap-4">
	<h1 class="sr-only text-2xl font-bold tracking-tight lg:not-sr-only">{title}</h1>
	<div class="flex flex-1 items-center justify-between lg:flex-none lg:gap-1">
		<a href="?m={shiftMonth(month, -1)}{extra}" class="rounded-lg p-1 text-muted hover:bg-well" aria-label="Previous month"><Icon name="left" /></a>
		<span class="text-base font-semibold lg:min-w-40 lg:text-center">{monthLabel(month, page.data.payRule)}</span>
		<a href="?m={shiftMonth(month, 1)}{extra}" class="rounded-lg p-1 text-muted hover:bg-well" aria-label="Next month"><Icon name="right" /></a>
	</div>
</header>
