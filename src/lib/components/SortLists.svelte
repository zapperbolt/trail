<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { money } from '$lib/format';

	import type { loadSort } from '$lib/server/sort-page';

	// `form` is whatever the last action on the page returned.
	let { data, form }: { data: Awaited<ReturnType<typeof loadSort>>; form: Record<string, any> | null } = $props();

	let guessing = $state(false);
	// What is picked for each name. Starts from the AI guess when there is one.
	let picked = $state<Record<string, string>>({});
	$effect(() => {
		const groups = [...data.groups, ...data.income];
		// Keep what was already picked by hand; only the list itself is watched.
		untrack(() => {
			const next: Record<string, string> = {};
			for (const g of groups) next[g.key] = picked[g.key] || (g.guess ? String(g.guess) : '');
			picked = next;
		});
	});
	const ready = $derived([...data.groups, ...data.income].filter((g) => picked[g.key]));
</script>

{#if data.groups.length || data.income.length}
	<div class="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-3 lg:items-start lg:gap-5">
		<section class="card p-4 lg:p-5">
			<p class="text-sm text-muted">Uncategorised spending</p>
			<p class="amt figure mt-1 text-3xl">{money(data.total, 'SGD')}</p>
			<p class="mt-1 text-sm text-muted">{data.payments} payments to {data.names} names</p>
			{#if data.incomeTotal}<p class="amt mt-1 text-sm text-muted">Money in, unsorted: {money(data.incomeTotal, 'SGD')}</p>{/if}

			{#if data.groups.length}
			<form
				method="POST"
				action="?/sortGuess"
				class="mt-4"
				use:enhance={() => {
					guessing = true;
					return async ({ update }) => {
						await update();
						guessing = false;
					};
				}}
			>
				<button class="btn-ghost w-full" disabled={guessing}>{guessing ? 'Guessing…' : 'Guess categories with AI'}</button>
			</form>
			<p class="mt-2 text-xs text-muted">
				Sends only names to the AI, never amounts. Nothing is filed until you save.
			</p>
			{#if form?.asked !== undefined}
				<p class="mt-2 text-sm text-muted">
					{form.asked === 0 ? 'Every name here has been tried already.' : `Guessed ${form.guessed} of ${form.asked} names.`}
				</p>
			{/if}
			{/if}

			<form method="POST" action="?/sortSave" use:enhance class="mt-4">
				{#each ready as g (g.key)}
					<input type="hidden" name="pattern" value={g.pattern} />
					<input type="hidden" name="category_id" value={picked[g.key]} />
				{/each}
				<button class="btn w-full" disabled={ready.length === 0}>Save {ready.length}</button>
			</form>
			{#if form?.saved}<p class="mt-2 text-sm text-muted">{form.saved} {form.saved === 1 ? 'name' : 'names'} filed.{form.left ? ` Press Save again for the other ${form.left}.` : ''}</p>{/if}
			{#if form?.error}<p class="text-bad mt-2 text-sm">{form.error}</p>{/if}
			{#if data.more}<p class="mt-3 text-xs text-muted">{data.more} more names appear once these are done.</p>{/if}
		</section>

		<div class="space-y-3 lg:col-span-2 lg:space-y-5">
			{@render list('Spending', data.groups, data.categories, 'payment')}
			{@render list('Money in', data.income, data.incomeCategories, 'receipt')}
		</div>
	</div>
{/if}

{#snippet list(title: string, groups: typeof data.groups, categories: typeof data.categories, noun: string)}
	{#if groups.length}
		<section class="card px-4 pt-3 pb-1 lg:px-5">
			<h2 class="font-semibold">{title}</h2>
			<ul class="divide-y divide-line text-sm">
				{#each groups as g (g.key)}
					<li class="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
						<a href="/transactions?q={encodeURIComponent(g.pattern)}" class="min-w-0 flex-1 basis-40">
							<span class="block truncate font-medium">{g.name}</span>
							<span class="amt block text-xs text-muted">{g.count} {g.count === 1 ? noun : `${noun}s`} · {money(g.total, 'SGD')}</span>
						</a>
						<form method="POST" action="?/sortSave" use:enhance class="flex shrink-0 items-center gap-2">
							<input type="hidden" name="pattern" value={g.pattern} />
							<select name="category_id" bind:value={picked[g.key]} class="field-sm w-40" aria-label="Category for {g.name}">
								<option value="">Choose…</option>
								{#each categories as c (c.id)}<option value={String(c.id)}>{c.name}</option>{/each}
							</select>
							<button class="btn-ghost btn-sm" disabled={!picked[g.key]}>Save</button>
						</form>
						{#if g.guess && picked[g.key] === String(g.guess)}
							<span class="tint-1 text-p1 basis-full rounded px-1.5 py-0.5 text-[11px] font-medium sm:basis-auto">AI guess</span>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}
{/snippet}
