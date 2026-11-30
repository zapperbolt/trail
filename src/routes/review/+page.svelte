<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import Icon, { type IconName } from '$lib/components/Icon.svelte';
	import SortLists from '$lib/components/SortLists.svelte';
	import TxRow from '$lib/components/TxRow.svelte';
	import { money, sgtDate } from '$lib/format';
	let { data, form } = $props();

	let busy = $state(false);
	let progress = $state('');

	// Re-reads each email in turn (one small request per email).
	async function rereadAll() {
		const ids = data.rows.filter((r) => r.source === 'email').map((r) => r.id);
		busy = true;
		let done = 0;
		for (const id of ids) {
			progress = `Re-reading ${done + 1} of ${ids.length}…`;
			const body = new FormData();
			body.set('id', String(id));
			await fetch('?/reread', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } }).catch(() => {});
			done++;
		}
		progress = '';
		busy = false;
		await invalidateAll();
	}

	const COPY: Record<string, { icon: IconName; title: string; yes: string; a: string; b: string }> = {
		transfer: { icon: 'transfer', title: 'Move between your own accounts?', yes: 'Yes, a transfer', a: 'Out', b: 'In' },
		refund: { icon: 'refund', title: 'Refund for this spend?', yes: 'Yes, link them', a: 'Spend', b: 'Money back' },
		double: { icon: 'alert', title: 'Charged twice?', yes: 'Leave the second out', a: 'First', b: 'Second' }
	};
</script>

<h1 class="text-xl font-bold tracking-tight lg:text-2xl">To check</h1>
<p class="mt-1 text-sm text-muted">Unsure emails, likely pairs and names with no category.</p>

<div class="mt-4 grid gap-6 lg:grid-cols-2 lg:items-start">
	<section>
		<h2 class="eyebrow px-1">Unsure emails</h2>
		{#if data.rows.length === 0}
			<p class="card mt-2 p-4 text-sm text-muted">All clear.</p>
		{:else}
			<button class="btn-ghost mt-2 w-full" onclick={rereadAll} disabled={busy}>
				{busy ? progress : `Re-read ${data.rows.length}`}
			</button>
			<div class="card mt-3 divide-y divide-line px-4">
				{#each data.rows as t (t.id)}<TxRow {t} showReasons />{/each}
			</div>
		{/if}
	</section>

	<section>
		<h2 class="eyebrow px-1">Matches</h2>
		{#if data.matches.length === 0}
			<p class="card mt-2 p-4 text-sm text-muted">No transfers, refunds or double charges to match.</p>
		{:else}
			<ul class="mt-2 space-y-3">
				{#each data.matches as m (m.kind + m.a.id + '-' + m.b.id)}
					{@const c = COPY[m.kind]}
					<li class="card p-4">
						<p class="flex items-center gap-2 font-semibold"><Icon name={c.icon} size={18} /> {c.title}</p>
						<div class="mt-2 divide-y divide-line text-sm">
							{#each [{ label: c.a, t: m.a }, { label: c.b, t: m.b }] as side (side.t.id)}
								<a href="/transactions/{side.t.id}" class="flex items-center gap-3 py-2">
									<span class="w-20 shrink-0 text-xs text-muted">{side.label}</span>
									<span class="min-w-0 flex-1">
										<span class="block truncate font-medium">{side.t.counterparty ?? side.t.account_label ?? 'Unnamed'}</span>
										<span class="block text-xs text-muted">{sgtDate(side.t.occurred_at)}{side.t.account_label ? ` · ${side.t.account_label}` : ''}</span>
									</span>
									<span class="amt font-medium">{money(side.t.amount_minor, side.t.currency)}</span>
								</a>
							{/each}
						</div>
						<div class="mt-3 flex gap-2">
							<form method="POST" action="?/confirmMatch" use:enhance class="flex-1">
								<input type="hidden" name="kind" value={m.kind} />
								<input type="hidden" name="a" value={m.a.id} />
								<input type="hidden" name="b" value={m.b.id} />
								<button class="btn btn-sm w-full">{c.yes}</button>
							</form>
							<form method="POST" action="?/dismissMatch" use:enhance>
								<input type="hidden" name="kind" value={m.kind} />
								<input type="hidden" name="a" value={m.a.id} />
								<input type="hidden" name="b" value={m.b.id} />
								<button class="btn-ghost btn-sm">No</button>
							</form>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>

{#if data.sort.groups.length || data.sort.income.length}
	<h2 class="eyebrow mt-6 px-1" id="sort">No category</h2>
	<SortLists data={data.sort} {form} />
{/if}
