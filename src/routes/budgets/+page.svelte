<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import MonthNav from '$lib/components/MonthNav.svelte';
	import { minorToInput, money } from '$lib/format';
	import { levelFill, levelText } from '$lib/levels';

	let { data, form } = $props();

	const colour = levelFill;
	const left = $derived(data.overall ? data.overall - data.spent : 0);
	const alerts = $derived(
		data.rows.filter((r) => r.level && (r.level.level === 'over' || r.level.level === 'warn'))
	);
</script>

<MonthNav title="Budgets" month={data.month} />

<div class="mt-4 grid gap-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start lg:gap-6">
	<div class="space-y-3 lg:sticky lg:top-6">
		<section class="card p-5">
			<h2 class="font-semibold">Monthly budget</h2>
			{#if data.overall && data.level}
				<p class="amt figure mt-2 text-3xl">{money(data.spent, 'SGD')}</p>
				<p class="text-sm text-muted">of <span class="amt">{money(data.overall, 'SGD')}</span> · {data.level.pct}% used</p>
				<div class="bar mt-3 h-2.5"><div style="width:{Math.min(100, data.level.pct)}%;background:{colour(data.level.level)}"></div></div>
				<div class="mt-4 grid grid-cols-2 gap-2">
					<div class="rounded-xl bg-well p-3">
						<p class="text-xs text-muted">{left >= 0 ? 'Left' : 'Over by'}</p>
						<p class="amt mt-0.5 font-semibold {left < 0 ? 'text-bad' : ''}">{money(Math.abs(left), 'SGD')}</p>
					</div>
					{#if data.safe !== null}
						<div class="rounded-xl bg-well p-3">
							<p class="text-xs text-muted">Safe to spend today</p>
							<p class="amt mt-0.5 font-semibold">{money(data.safe, 'SGD')}</p>
						</div>
					{/if}
					{#if data.state === 'current'}
						<div class="col-span-2 rounded-xl bg-well p-3">
							<p class="text-xs text-muted">On track for, by month end</p>
							<p class="amt mt-0.5 font-semibold {data.forecast > data.overall ? 'text-warn' : ''}">{money(data.forecast, 'SGD')}</p>
							<p class="mt-0.5 text-xs text-muted">
								If the next {data.remainingDays} {data.remainingDays === 1 ? 'day goes' : 'days go'} like the month so far.
							</p>
						</div>
					{/if}
				</div>
			{:else}
				<p class="mt-1 text-sm text-muted">
					Set one number for the month to see what's left, what's safe to spend today and where the month is heading.
				</p>
				{#if data.state === 'current'}
					<p class="mt-3 text-sm">On track for <span class="amt font-semibold">{money(data.forecast, 'SGD')}</span> this month.</p>
				{/if}
			{/if}
			<form method="POST" action="?/setOverall" use:enhance class="mt-4 flex gap-2">
				<label class="flex-1">
					<span class="sr-only">Monthly budget</span>
					<input name="amount" inputmode="decimal" placeholder="e.g. 2500" value={minorToInput(data.overall, 'SGD')} class="amt field mt-0" />
				</label>
				<button class="btn">{data.overall ? 'Update' : 'Set'}</button>
			</form>
			<p class="mt-1 text-xs text-muted">Leave empty and save to remove it.</p>
			{#if form?.error && !form.errorFor}<p class="text-bad mt-2 text-sm">{form.error}</p>{/if}
		</section>

		{#each alerts as a (a.id)}
			<p class="card tint-2 flex items-start gap-2 p-3 text-sm">
				<Icon name="alert" size={16} class="text-p2 mt-0.5 shrink-0" />
				<span>
					{#if a.level!.level === 'over'}
						<b>{a.name}</b> is over budget by <span class="amt">{money(a.spent - a.budget!, 'SGD')}</span>.
					{:else}
						<b>{a.name}</b> has used {a.level!.pct}% of its budget.
					{/if}
				</span>
			</p>
		{/each}
	</div>

	<section class="card p-4 lg:p-5">
		<div class="flex items-baseline justify-between">
			<h2 class="font-semibold">By category</h2>
			{#if data.allocated > 0}
				<span class="amt text-sm text-muted">{money(data.allocated, 'SGD')} planned</span>
			{/if}
		</div>
		<ul class="mt-2 divide-y divide-line">
			{#each data.rows as r (r.id)}
				<li class="py-3">
					<div class="flex items-center gap-3">
						<a href="/transactions?m={data.month}&cat={r.id}" class="min-w-0 flex-1">
							<span class="block truncate text-sm font-medium">{r.name}</span>
							<span class="amt block text-xs text-muted">
								{money(r.spent, 'SGD')}{r.budget ? ` of ${money(r.budget, 'SGD')}` : ' spent'}
								{#if r.level && r.level.level !== 'ok'}
									· <span class="{levelText(r.level.level)} {r.level.level === 'half' ? '' : 'font-medium'}">{r.level.pct}%</span>
								{/if}
							</span>
						</a>
						<form method="POST" action="?/setCategory" use:enhance class="flex shrink-0 gap-1.5">
							<input type="hidden" name="category_id" value={r.id} />
							<input
								name="amount"
								inputmode="decimal"
								placeholder="No budget"
								value={minorToInput(r.budget, 'SGD')}
								class="amt field-sm w-28 text-right"
								aria-label="Budget for {r.name}"
							/>
							<button class="btn-ghost btn-sm">Save</button>
						</form>
					</div>
					{#if r.budget && r.level}
						<div class="bar mt-2"><div style="width:{Math.min(100, r.level.pct)}%;background:{colour(r.level.level)}"></div></div>
					{/if}
					{#if form?.errorFor === r.id}<p class="text-bad mt-1 text-sm">{form.error}</p>{/if}
				</li>
			{/each}
		</ul>
	</section>
</div>

<section class="card mt-3 p-4 lg:mt-5 lg:p-5">
	<div class="flex items-center gap-2"><Icon name="target" size={18} /><h2 class="font-semibold">Goals</h2></div>
	{#if data.goals.length}
		<ul class="mt-2 divide-y divide-line">
			{#each data.goals as g (g.id)}
				{@const pct = Math.min(100, Math.round((g.saved_minor / g.target_minor) * 100))}
				<li class="py-3">
					<div class="flex items-baseline justify-between gap-3">
						<span class="min-w-0 truncate text-sm font-medium">{g.name}</span>
						<span class="amt shrink-0 text-sm">{money(g.saved_minor, 'SGD')} <span class="text-muted">of {money(g.target_minor, 'SGD')}</span></span>
					</div>
					<div class="bar mt-2"><div style="width:{pct}%;background:var(--p2)"></div></div>
					<p class="amt mt-1 text-xs text-muted">
						{#if g.saved_minor >= g.target_minor}
							Reached.
						{:else if g.pace}
							{pct}% · {money(g.pace.monthly, 'SGD')} a month to reach it by {new Date(`${g.target_date}T12:00:00Z`).toLocaleDateString('en-SG', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })}
						{:else}
							{pct}% · {money(g.target_minor - g.saved_minor, 'SGD')} to go
						{/if}
					</p>
					<div class="mt-2 flex items-center gap-1.5">
						<form method="POST" action="?/saveToGoal" use:enhance class="flex min-w-0 flex-1 gap-1.5">
							<input type="hidden" name="id" value={g.id} />
							<input name="amount" inputmode="decimal" placeholder="Amount" class="amt field-sm min-w-0 flex-1" aria-label="Amount for {g.name}" />
							<button name="way" value="in" class="btn-ghost btn-sm">Add</button>
							<button name="way" value="out" class="btn-ghost btn-sm">Take</button>
						</form>
						<form
							method="POST"
							action="?/deleteGoal"
							use:enhance={({ cancel }) => {
								if (!confirm(`Remove "${g.name}"?`)) cancel();
							}}
						>
							<input type="hidden" name="id" value={g.id} />
							<button class="rounded p-1.5 text-muted hover:bg-well" aria-label="Remove {g.name}"><Icon name="trash" size={16} /></button>
						</form>
					</div>
					{#if form?.goalError && form?.goalId === g.id}<p class="mt-1 text-sm text-p2" role="alert">{form.goalError}</p>{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="mt-1 text-sm text-muted">Something to save towards, like a trip. You record what you put aside.</p>
	{/if}
	<form method="POST" action="?/addGoal" use:enhance class="mt-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-4">
		<label class="col-span-2 text-xs text-muted sm:col-span-1">Name<input name="name" placeholder="Japan trip" maxlength="60" required class="field" /></label>
		<label class="text-xs text-muted">Target (S$)<input name="target" inputmode="decimal" placeholder="2000" required class="field" /></label>
		<label class="text-xs text-muted">By (optional)<input name="date" type="date" class="field" /></label>
		<button class="btn-ghost col-span-2 h-[2.875rem] px-3 py-2 text-sm sm:col-span-1">Add goal</button>
	</form>
	{#if form?.goalError && !form?.goalId}<p class="mt-2 text-sm text-p2" role="alert">{form.goalError}</p>{/if}
</section>
