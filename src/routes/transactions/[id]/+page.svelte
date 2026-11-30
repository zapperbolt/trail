<script lang="ts">
	import { enhance } from '$app/forms';
	import { afterNavigate } from '$app/navigation';
	import Icon from '$lib/components/Icon.svelte';
	import TxForm from '$lib/components/TxForm.svelte';
	import { money, sgtDate } from '$lib/format';

	let { data, form } = $props();

	// After confirming, go back to the page this was opened from (To check,
	// Home, a filtered Activity list) rather than always to Activity.
	let back = $state('');
	afterNavigate(({ from }) => {
		const key = `back:${data.row.id}`;
		const came = from?.url ? from.url.pathname + from.url.search : '';
		try {
			// Coming back from the original-email page keeps the earlier answer.
			if (came && !came.startsWith(`/transactions/${data.row.id}`)) sessionStorage.setItem(key, came);
			back = sessionStorage.getItem(key) ?? '';
		} catch {
			back = came.startsWith(`/transactions/${data.row.id}`) ? '' : came;
		}
	});
	const reasons: string[] = $derived.by(() => {
		try {
			return data.row.review_reasons ? JSON.parse(data.row.review_reasons) : [];
		} catch {
			return [];
		}
	});
	const splitTotal = $derived(data.splits.reduce((s, p) => s + p.amount_minor, 0));
	const rest = $derived((data.row.amount_minor ?? 0) - splitTotal);
</script>

<header class="flex items-center justify-between lg:justify-start lg:gap-2">
	<button type="button" onclick={() => history.back()} class="rounded-lg p-1 text-muted hover:bg-well" aria-label="Back"><Icon name="left" /></button>
	<h1 class="text-base font-semibold lg:text-2xl lg:font-bold lg:tracking-tight">{data.row.parse_path === 'statement' ? 'Transaction' : data.row.source === 'manual' ? 'Manual entry' : 'Transaction'}</h1>
	<span class="w-7 lg:hidden"></span>
</header>

<div class="mt-4 grid gap-4 lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)] lg:items-start lg:gap-8">
	<div>
		{#if data.row.needs_review && !data.row.confirmed_at && reasons.length}
			<div class="card tint-2 mb-4 p-4 text-sm">
				<p class="text-p2 flex items-center gap-2 font-semibold"><Icon name="alert" size={16} /> Please check</p>
				<ul class="mt-1 list-disc pl-6 text-muted">
					{#each reasons as r (r)}<li>{r}</li>{/each}
				</ul>
			</div>
		{/if}
		<TxForm row={data.row} categories={data.categories} accounts={data.accounts} error={form?.error ?? null} submitLabel="Confirm" {back} />
		<p class="mt-3 text-center text-xs text-muted">Confirming saves your values. Re-reading the email later never overwrites them.</p>
	</div>

	<div class="space-y-4">
		{#if data.spends.length}
			<section class="card p-4">
				<div class="flex items-center gap-2"><Icon name="refund" size={18} /><h2 class="font-semibold">Paid back for</h2></div>
				<p class="mt-1 text-sm text-muted">Someone returning their share? Pick the spend and it lowers that category instead of counting as income.</p>
				<form method="POST" action="?/paidBack" use:enhance class="mt-3 flex gap-2">
					<select name="spend" class="field-sm min-w-0 flex-1" aria-label="Spend it pays back">
						<option value="">Choose a spend</option>
						{#each data.spends as sp (sp.id)}
							<option value={sp.id}>{sgtDate(sp.occurred_at).split(',')[0]} · {sp.counterparty ?? 'Spend'} · {money(sp.amount_minor, sp.currency)}</option>
						{/each}
					</select>
					<button class="btn-ghost btn-sm shrink-0">Link</button>
				</form>
				{#if form?.paidError}<p class="mt-2 text-sm text-p2" role="alert">{form.paidError}</p>{/if}
			</section>
		{/if}
		{#if data.row.amount_minor !== null}
			<section class="card p-4">
				<div class="flex items-center gap-2"><Icon name="split" size={18} /><h2 class="font-semibold">Split</h2></div>
				<p class="mt-1 text-sm text-muted">Move part of this amount to another category. The rest stays where it is.</p>
				{#if data.splits.length}
					<ul class="mt-3 divide-y divide-line text-sm">
						{#each data.splits as s (s.id)}
							<li class="flex items-center gap-3 py-2">
								<span class="min-w-0 flex-1 truncate">{s.category_name ?? 'Uncategorised'}{#if s.note}<span class="text-muted"> · {s.note}</span>{/if}</span>
								<span class="amt font-medium">{money(s.amount_minor, data.row.currency)}</span>
								<form method="POST" action="?/deleteSplit" use:enhance>
									<input type="hidden" name="id" value={s.id} />
									<button class="rounded p-1 text-muted hover:bg-well" aria-label="Remove split"><Icon name="x" size={16} /></button>
								</form>
							</li>
						{/each}
						<li class="flex items-center gap-3 py-2 text-muted">
							<span class="flex-1">Rest · {data.row.category_name ?? 'Uncategorised'}</span>
							<span class="amt mr-8 font-medium">{money(rest, data.row.currency)}</span>
						</li>
					</ul>
				{/if}
				<form method="POST" action="?/addSplit" use:enhance class="mt-3 grid grid-cols-2 gap-2">
					<input name="amount" inputmode="decimal" placeholder="Amount" required class="field-sm" aria-label="Split amount" />
					<select name="category_id" class="field-sm" aria-label="Split category">
						<option value="">Uncategorised</option>
						{#each data.categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
					</select>
					<input name="note" placeholder="Note (optional)" class="field-sm" aria-label="Split note" />
					<button class="btn-ghost btn-sm">Add split</button>
				</form>
				{#if form?.splitError}<p class="text-bad mt-2 text-sm">{form.splitError}</p>{/if}
			</section>
		{/if}

		<section class="card p-4 text-sm">
			<h2 class="font-semibold">Details</h2>
			<dl class="mt-2 divide-y divide-line">
				<div class="flex justify-between gap-3 py-2"><dt class="text-muted">Source</dt><dd>{data.row.parse_path === 'statement' ? 'Bank statement' : data.row.source === 'manual' ? 'Added by hand' : 'Bank email'}</dd></div>
				{#if data.row.account_label}
					<div class="flex justify-between gap-3 py-2"><dt class="text-muted">Account</dt><dd>{data.row.account_label}</dd></div>
				{/if}
				{#if data.refundOf}
					<div class="flex justify-between gap-3 py-2">
						<dt class="text-muted">Paid back for</dt>
						<dd><a href="/transactions/{data.refundOf.id}" class="text-p1 font-medium">{data.refundOf.counterparty ?? 'Spend'} · {sgtDate(data.refundOf.occurred_at)}</a></dd>
					</div>
				{/if}
				{#if data.row.transfer_group_id}
					<div class="flex justify-between gap-3 py-2"><dt class="text-muted">Transfer</dt><dd>Between your own accounts</dd></div>
				{/if}
				{#if data.row.confirmed_at}
					<div class="flex justify-between gap-3 py-2"><dt class="text-muted">Confirmed</dt><dd>{sgtDate(data.row.confirmed_at)}</dd></div>
				{/if}
			</dl>
			{#if data.row.excerpt}
				<p class="mt-2 text-xs text-muted">{data.row.parse_path === 'statement' ? 'From the statement' : 'From the email'}</p>
				<p class="amt mt-1 rounded-lg bg-well p-2 font-mono text-xs break-words">{data.row.excerpt}</p>
			{/if}
			{#if data.email?.kept}
				<a href="/transactions/{data.row.id}/email" class="btn-ghost btn-sm mt-3 w-full">Original email</a>
				{#if data.email.purgeAfter}
					<p class="mt-1.5 text-center text-xs text-muted">Kept until {sgtDate(data.email.purgeAfter).split(',')[0]}, then deleted.</p>
				{/if}
			{:else if data.email}
				<p class="mt-3 text-xs text-muted">The original email has been deleted, 90 days after you confirmed this.</p>
			{/if}
		</section>
	</div>
</div>
