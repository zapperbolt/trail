<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import { money } from '$lib/format';

	let { data, form } = $props();

	let busy = $state(false);
	const rows = $derived(data.preview?.rows ?? []);
	// New entries start ticked. Ones that match an existing transaction start
	// unticked, and ones imported before cannot be ticked at all.
	let picked = $state<Record<number, boolean>>({});
	$effect(() => {
		const list = rows;
		// A refresh of the page's data must not undo what was ticked by hand.
		untrack(() => {
			picked = Object.fromEntries(list.map((r) => [r.i, picked[r.i] ?? r.status === 'new']));
		});
	});
	const count = $derived(rows.filter((r) => picked[r.i]).length);
	const tally = $derived({
		fresh: rows.filter((r) => r.status === 'new').length,
		matched: rows.filter((r) => r.status === 'matched').length,
		imported: rows.filter((r) => r.status === 'imported').length
	});
	// Tick everything, only the new entries, or nothing. Entries imported before can never be ticked.
	function tick(which: 'all' | 'new' | 'none') {
		picked = Object.fromEntries(rows.map((r) => [r.i, r.status !== 'imported' && (which === 'all' || (which === 'new' && r.status === 'new'))]));
	}
	const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-SG', { timeZone: 'UTC', day: 'numeric', month: 'short' });
	const LABEL = { debit: 'Spent', credit: 'Received', transfer: 'Own transfer' } as const;
</script>

<h1 class="text-xl font-bold tracking-tight lg:text-2xl">Import statement</h1>

{#if data.preview}
	{@const p = data.preview}
	<div class="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3 lg:items-start lg:gap-5">
		<section class="card p-4 lg:p-5">
			<h2 class="font-semibold">What was found</h2>
			{#each p.accounts as a (a.number)}
				<dl class="mt-2 divide-y divide-line text-sm">
					<div class="flex justify-between gap-3 py-2"><dt class="text-muted">Account</dt><dd class="text-right">{a.name}</dd></div>
					<div class="flex justify-between py-2"><dt class="text-muted">Entries</dt><dd class="font-medium">{a.rows}</dd></div>
					<div class="flex justify-between py-2"><dt class="text-muted">Money out</dt><dd class="amt font-medium">{money(a.out, 'SGD')}</dd></div>
					<div class="flex justify-between py-2"><dt class="text-muted">Money in</dt><dd class="amt font-medium">{money(a.in, 'SGD')}</dd></div>
				</dl>
				<p class="mt-2 flex items-start gap-2 text-xs {a.checked ? 'text-muted' : 'text-bad'}">
					<Icon name={a.checked ? 'check' : 'alert'} size={14} class="mt-0.5 shrink-0" />
					{a.checked ? "Adds up to the statement's own totals." : "Does not add up to the statement's totals. Some entries may be missing."}
				</p>
			{/each}
			{#each p.warnings as w (w)}<p class="text-bad mt-2 text-xs">{w}</p>{/each}

			<ul class="mt-4 space-y-1 text-sm">
				<li><span class="font-semibold">{tally.fresh}</span> new</li>
				<li><span class="font-semibold">{tally.matched}</span> already in Trail from a bank alert or by hand</li>
				{#if tally.imported}<li><span class="font-semibold">{tally.imported}</span> imported from a statement before</li>{/if}
			</ul>

			<form
				method="POST"
				action="?/confirm"
				class="mt-4"
				use:enhance={() => {
					busy = true;
					return async ({ update }) => {
						await update();
						busy = false;
					};
				}}
			>
				<input type="hidden" name="id" value={p.id} />
				{#each rows as r (r.i)}{#if picked[r.i]}<input type="hidden" name="row" value={r.i} />{/if}{/each}
				<button class="btn w-full" disabled={count === 0 || busy}>{busy ? 'Importing…' : `Import ${count} ${count === 1 ? 'entry' : 'entries'}`}</button>
			</form>
			<form method="POST" action="?/cancel" use:enhance class="mt-2">
				<input type="hidden" name="id" value={p.id} />
				<button class="btn-ghost w-full">Cancel</button>
			</form>
			{#if form?.error}<p class="text-bad mt-2 text-sm">{form.error}</p>{/if}
			<p class="mt-3 text-xs text-muted">Card entries use the day you paid. Times are set to midday.</p>
		</section>

		<section class="card px-4 py-2 lg:col-span-2 lg:px-5">
			<div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2.5 text-sm">
				<span class="flex-1 text-muted">{count} of {rows.length} ticked</span>
				<button type="button" class="text-p1 font-medium" onclick={() => tick('all')}>All</button>
				<button type="button" class="text-p1 font-medium" onclick={() => tick('new')}>New only</button>
				<button type="button" class="text-p1 font-medium" onclick={() => tick('none')}>None</button>
			</div>
			<ul class="divide-y divide-line text-sm">
				{#each rows as r (r.i)}
					<li>
						<label class="flex items-center gap-3 py-2.5 {r.status === 'imported' ? 'opacity-50' : ''}">
							<input type="checkbox" bind:checked={picked[r.i]} disabled={r.status === 'imported'} class="h-4 w-4 shrink-0" />
							<span class="min-w-0 flex-1">
								<span class="block truncate font-medium">{r.counterparty ?? r.type}</span>
								<span class="block truncate text-xs text-muted">
									{day(r.date)} · {LABEL[r.direction]}
									{#if r.status === 'matched'}
										· <a href="/transactions/{r.matchId}" class="text-p1 font-medium">already in Trail</a>
									{:else if r.status === 'imported'}
										· imported before
									{/if}
								</span>
							</span>
							<span class="amt shrink-0 font-medium {r.flow === 'in' ? 'text-p1' : ''}">{r.flow === 'in' ? '+' : '−'}{money(r.amount_minor, 'SGD', false)}</span>
						</label>
					</li>
				{/each}
			</ul>
		</section>
	</div>
{:else}
	<section class="card mt-4 max-w-xl p-4 lg:p-5">
		{#if data.done !== null}
			<p class="tint-1 mb-4 flex items-center gap-2 rounded-xl p-3 text-sm font-medium">
				<Icon name="check" size={16} />
				{data.done} {data.done === 1 ? 'entry' : 'entries'} imported.
				<a href="/review#sort" class="text-p1 ml-auto">Sort</a>
			</p>
		{/if}
		<p class="text-sm text-muted">
			Upload a DBS or POSB monthly statement PDF. You review every entry first; ones already in Trail are skipped.
		</p>
		<form
			method="POST"
			action="?/upload"
			enctype="multipart/form-data"
			class="mt-4 space-y-3"
			use:enhance={() => {
				busy = true;
				return async ({ update }) => {
					await update();
					busy = false;
				};
			}}
		>
			<input type="file" name="file" accept="application/pdf,.pdf" required class="field" aria-label="Statement PDF" />
			<button class="btn w-full" disabled={busy}>{busy ? 'Reading…' : 'Read statement'}</button>
		</form>
		{#if form?.error}<p class="text-bad mt-2 text-sm">{form.error}</p>{/if}
		<p class="mt-3 text-xs text-muted">The PDF itself is not kept. Only DBS and POSB statements are understood for now.</p>
	</section>
{/if}
