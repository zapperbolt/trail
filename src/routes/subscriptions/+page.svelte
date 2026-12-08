<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import { money } from '$lib/format';

	let { data, form } = $props();

	const CADENCE: Record<string, string> = { weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };
	const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short' });
	const due = (n: number) => (n === 0 ? 'Due about now' : n === 1 ? 'Tomorrow' : `In ${n} days`);
</script>

<h1 class="text-xl font-bold tracking-tight lg:text-2xl">Subscriptions</h1>
<p class="mt-1 text-sm text-muted">Charges that repeat.</p>

<div class="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3 lg:items-start lg:gap-5">
	<section class="card p-4 lg:p-5">
		<p class="text-sm text-muted">Every month</p>
		<p class="amt figure mt-1 text-3xl">{money(data.monthly, 'SGD')}</p>
		<dl class="mt-3 divide-y divide-line text-sm">
			<div class="flex justify-between py-2"><dt class="text-muted">Over a year</dt><dd class="amt font-medium">{money(data.yearly, 'SGD')}</dd></div>
			<div class="flex justify-between py-2"><dt class="text-muted">Next 30 days</dt><dd class="amt font-medium">{money(data.next30, 'SGD')}</dd></div>
			<div class="flex justify-between py-2"><dt class="text-muted">Charges</dt><dd class="font-medium">{data.items.length}</dd></div>
			<div class="flex justify-between py-2">
				<dt class="text-muted">Price rises</dt>
				<dd class="font-medium {data.hikes ? 'text-p2' : ''}">{data.hikes}</dd>
			</div>
		</dl>
	</section>

	<section class="card p-4 lg:col-span-2 lg:p-5">
		<div class="flex items-center gap-2"><Icon name="repeat" size={18} /><h2 class="font-semibold">Coming up</h2></div>
		{#if data.items.length}
			<ul class="mt-2 divide-y divide-line text-sm">
				{#each data.items as r (r.key)}
					<li class="flex items-center gap-2 py-2.5">
						<a href={r.manualId ? '/subscriptions' : `/transactions?q=${encodeURIComponent(r.name)}`} class="flex min-w-0 flex-1 items-center gap-3">
							<span class="min-w-0 flex-1">
								<span class="block truncate font-medium">
									{r.name}
									{#if r.hike}
										<span class="tint-2 text-p2 ml-1 rounded px-1.5 py-0.5 align-middle text-[10px] font-semibold">up {r.hike.pct}%</span>
									{/if}
								</span>
								<span class="block text-xs text-muted">
									{due(r.inDays)} · {r.manualId ? '' : 'around '}{shortDate(r.next)} · {CADENCE[r.cadence]} · {r.manualId ? 'added by you' : `${r.count} charges`}
								</span>
								{#if r.hike}
									<span class="amt block text-xs text-muted">Was {money(r.hike.from, 'SGD')}, now {money(r.hike.to, 'SGD')}</span>
								{/if}
							</span>
							<span class="amt shrink-0 text-right">
								<span class="block font-medium">{money(r.amount, 'SGD')}</span>
								{#if r.cadence !== 'monthly'}<span class="block text-xs text-muted">{money(r.monthly, 'SGD')} a month</span>{/if}
							</span>
						</a>
						{#if r.manualId}
							<form method="POST" action="?/remove" use:enhance>
								<input type="hidden" name="id" value={r.manualId} />
								<button class="rounded p-1 text-muted hover:bg-well" aria-label="Remove {r.name}" title="Remove"><Icon name="trash" size={16} /></button>
							</form>
						{:else}
							<form method="POST" action="?/hide" use:enhance>
								<input type="hidden" name="name" value={r.name} />
								<input type="hidden" name="key" value={r.key} />
								<button class="rounded p-1 text-muted hover:bg-well" aria-label="Not a subscription: hide {r.name}" title="Not a subscription"><Icon name="x" size={16} /></button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
			{#if data.items.some((r) => !r.manualId)}
				<p class="mt-2 text-xs text-muted">Dates are estimates. Press × on anything that isn't a subscription.</p>
			{/if}
		{:else}
			<p class="mt-2 text-sm text-muted">
				None yet. A charge shows here after it repeats on a steady rhythm: three months in a row, or four weeks.
			</p>
		{/if}

		<h3 class="eyebrow mt-5">Add</h3>
		<form method="POST" action="?/add" use:enhance class="mt-1 grid grid-cols-2 items-end gap-2 sm:grid-cols-6">
			<label class="col-span-2 text-xs text-muted">Name<input name="name" placeholder="Netflix" maxlength="60" required class="field" /></label>
			<label class="text-xs text-muted">Amount (S$)<input name="amount" inputmode="decimal" placeholder="12.50" required class="field" /></label>
			<label class="text-xs text-muted">
				Every
				<select name="cadence" class="field">
					<option value="monthly">Month</option>
					<option value="weekly">Week</option>
					<option value="yearly">Year</option>
				</select>
			</label>
			<label class="col-span-2 text-xs text-muted">Next on<input name="date" type="date" value={data.today} required class="field" /></label>
			<button class="btn-ghost col-span-2 px-3 py-2 text-sm sm:col-span-6">Add</button>
		</form>
		{#if form?.addError}<p class="mt-2 text-sm text-p2" role="alert">{form.addError}</p>{/if}

		{#if data.hidden.length}
			<h3 class="eyebrow mt-5">Hidden</h3>
			<ul class="mt-1 divide-y divide-line text-sm">
				{#each data.hidden as h (h.key)}
					<li class="flex items-center justify-between gap-3 py-2">
						<span class="min-w-0 truncate text-muted">{h.name}</span>
						<form method="POST" action="?/unhide" use:enhance>
							<input type="hidden" name="key" value={h.key} />
							<button class="text-p1 text-sm font-medium">Show again</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>
