<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import { minorToInput, money } from '$lib/format';

	let { data, form } = $props();

	const day = (iso: string) => new Date(iso).toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', year: 'numeric' });
	const others = (id: number) => data.accounts.filter((a) => a.id !== id);
	const typeName = (a: { kind: string; savings: boolean }) => (a.kind === 'credit' ? 'Credit card' : a.savings ? 'Savings' : 'Bank');

	// Balance over the last 30 days as one line. Flat lines are not worth drawing.
	const W = 300;
	const H = 56;
	const chart = $derived.by(() => {
		const v = data.series.map((p) => p.balance);
		if (v.length < 2) return null;
		const lo = Math.min(...v);
		const hi = Math.max(...v);
		if (hi === lo) return null;
		const points = v.map((b, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${(H - 4 - ((b - lo) / (hi - lo)) * (H - 8)).toFixed(1)}`).join(' ');
		return { points, lo, hi };
	});
</script>

<h1 class="text-xl font-bold tracking-tight lg:text-2xl">Accounts</h1>
<p class="mt-1 text-sm text-muted">Your accounts. A card is just a number under its account.</p>

{#snippet addForm()}
	<form method="POST" action="?/add" use:enhance class="mt-3 grid grid-cols-2 items-end gap-2">
		<label class="text-xs text-muted">
			Bank
			<select name="bank" class="field">
				{#each data.banks as b (b.key)}<option value={b.key}>{b.name}</option>{/each}
			</select>
		</label>
		<label class="text-xs text-muted">Last 4 digits<input name="last4" inputmode="numeric" pattern="[0-9][0-9][0-9][0-9]" minlength="4" maxlength="4" title="4 digits, like 1234" placeholder="1234" required class="field" /></label>
		<label class="text-xs text-muted">Name<input name="nickname" placeholder="Optional" maxlength="40" class="field" /></label>
		<label class="text-xs text-muted">
			Type
			<select name="kind" class="field">
				<option value="bank">Bank</option>
				<option value="savings">Savings</option>
				<option value="credit">Credit card</option>
			</select>
		</label>
		<button class="btn-ghost col-span-2 px-3 py-2 text-sm">Add</button>
	</form>
	{#if form?.addError}<p class="mt-2 text-sm text-p2" role="alert">{form.addError}</p>{/if}
	<p class="mt-2 text-xs text-muted">Alerts that name these 4 digits land here on their own. Another bank? Add it in <a href="/settings" class="text-p1 font-medium">Settings</a>.</p>
{/snippet}

{#if data.accounts.length === 0}
	<section class="card mt-4 p-4 lg:p-5">
		<p class="text-sm text-muted">
			Nothing yet. An account appears when an alert or an <a href="/import" class="text-p1 font-medium">uploaded statement</a> names it, or add one:
		</p>
		{@render addForm()}
	</section>
{:else}
	<section class="card mt-4 p-4 lg:p-5">
		<dl class="grid grid-cols-3 gap-x-3 text-sm sm:gap-x-4">
			<div>
				<dt class="text-muted">Money in</dt>
				<dd class="amt mt-0.5 font-semibold sm:text-lg">{money(data.monthIn, 'SGD')}</dd>
			</div>
			<div>
				<dt class="text-muted">Money out</dt>
				<dd class="amt mt-0.5 font-semibold sm:text-lg">{money(data.monthOut, 'SGD')}</dd>
			</div>
			{#if data.total !== null}
				<div>
					<dt class="text-muted">
						{data.totalOf === data.accounts.length ? 'You have' : `In ${data.totalOf} of ${data.accounts.length}`}
					</dt>
					<dd class="amt mt-0.5 font-semibold sm:text-lg">{money(data.total, 'SGD')}</dd>
					{#if data.savings > 0}<p class="amt mt-0.5 text-xs text-muted">{money(data.savings, 'SGD')} of it in savings</p>{/if}
				</div>
			{/if}
		</dl>
		{#if data.accounts.length > 1}
			<a href="/add?move" class="btn-ghost btn-sm mt-3 w-full gap-2"><Icon name="transfer" size={16} /> Move money</a>
		{/if}
		{#if data.monthEnd !== null}
			<p class="mt-3 border-t border-line pt-3 text-sm text-muted">
				Month end, about <span class="amt font-semibold text-ink">{money(data.monthEnd, 'SGD')}</span> if spending keeps this pace.
			</p>
		{/if}
		{#if chart}
			<figure class="mt-3">
				<figcaption class="flex justify-between text-xs text-muted">
					<span>Last 30 days</span>
					<span class="amt">{money(chart.lo, 'SGD')} to {money(chart.hi, 'SGD')}</span>
				</figcaption>
				<svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" class="mt-1 h-14 w-full" role="img" aria-label="Balance over the last 30 days, from {money(chart.lo, 'SGD')} to {money(chart.hi, 'SGD')}">
					<polyline points={chart.points} fill="none" stroke="var(--p2)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
				</svg>
			</figure>
		{/if}
	</section>

	<div class="mt-3 grid grid-cols-1 gap-3 lg:mt-5 lg:grid-cols-2 lg:items-start lg:gap-5">
		{#each data.accounts as a (a.id)}
			<section class="card p-4 lg:p-5">
				<div class="flex items-start gap-3">
					<span class="tint-2 text-p2 grid h-10 w-10 shrink-0 place-items-center rounded-xl"><Icon name="card" size={20} /></span>
					<div class="min-w-0 flex-1">
						<h2 class="truncate font-semibold">{a.label}</h2>
						<p class="text-xs text-muted">{a.number} · {typeName(a)}</p>
					</div>
					<a href="/transactions?acc={a.id}" class="text-p1 shrink-0 text-sm font-medium">Activity</a>
				</div>

				<div class="mt-4">
					{#if a.balance !== null}
						<p class="text-sm text-muted">{a.kind === 'credit' ? 'You owe about' : 'Balance, about'}</p>
						<p class="amt figure mt-0.5 text-3xl">{money(a.balance, 'SGD')}</p>
						<p class="mt-1 text-xs text-muted">
							<span class="amt">{money(a.setBalance, 'SGD')}</span> on {day(a.balanceAt!)}{a.changed ? ', adjusted for everything recorded since' : ''}.
						</p>
					{:else}
						<p class="text-sm text-muted">No balance yet. Set one under Change, or upload a statement.</p>
					{/if}
				</div>

				<dl class="mt-4 divide-y divide-line text-sm">
					{#if a.kind === 'credit'}
						<div class="flex justify-between py-2"><dt class="text-muted">Spent this month</dt><dd class="amt font-medium">{money(a.monthOut, 'SGD')}</dd></div>
					{:else}
						<div class="flex justify-between py-2"><dt class="text-muted">In this month</dt><dd class="amt font-medium">{money(a.monthIn, 'SGD')}</dd></div>
						<div class="flex justify-between py-2"><dt class="text-muted">Out this month</dt><dd class="amt font-medium">{money(a.monthOut, 'SGD')}</dd></div>
					{/if}
					<div class="flex justify-between py-2">
						<dt class="text-muted">Transactions</dt>
						<dd class="font-medium">{a.count}{a.lastAt ? ` · last on ${day(a.lastAt)}` : ''}</dd>
					</div>
				</dl>

				<!-- Cards are just numbers under the account: payments made with them count here. -->
				<div class="mt-4 flex flex-wrap items-center gap-2 text-sm">
					<span class="text-muted">{a.cards.length > 1 ? 'Cards' : 'Card'}</span>
					{#each a.cards as c (c.id)}
						<form method="POST" action="?/unlink" use:enhance class="flex items-center gap-1 rounded-lg bg-well py-1 pr-1 pl-2.5">
							<input type="hidden" name="id" value={c.id} />
							<span class="font-medium">•{c.last4}</span>
							<button class="rounded p-0.5 text-muted hover:text-ink" aria-label="Remove card ending {c.last4}"><Icon name="x" size={14} /></button>
						</form>
					{/each}
					<form method="POST" action="?/addCard" use:enhance class="flex items-center gap-1">
						<input type="hidden" name="id" value={a.id} />
						<input
							name="last4"
							inputmode="numeric"
							pattern="[0-9][0-9][0-9][0-9]"
							minlength="4"
							maxlength="4"
							required
							placeholder="Last 4"
							aria-label="Card's last 4 digits"
							class="field-sm w-20"
						/>
						<button class="btn-ghost btn-sm">Add</button>
					</form>
				</div>

				{#if form?.error && form?.id === a.id}<p class="mt-3 text-sm text-p2" role="alert">{form.error}</p>{/if}
				{#if form?.fixed && form?.id === a.id && form.fixed.before !== form.fixed.real}
					{@const off = form.fixed.credit ? form.fixed.real - form.fixed.before : form.fixed.before - form.fixed.real}
					<p class="mt-3 rounded-xl bg-well p-3 text-sm" role="status">
						Trail had <span class="amt font-medium">{money(form.fixed.before, 'SGD')}</span>, so it was
						<span class="amt font-medium">{money(Math.abs(off), 'SGD')}</span>
						{#if off > 0}
							too high. That is spending Trail never heard about, most often payments below your bank's alert amount, GIRO, or fees.
						{:else}
							too low. That is money in Trail never heard about, such as interest or a transfer with no alert.
						{/if}
					</p>
				{/if}

				<details class="mt-3 border-t border-line pt-3">
					<summary class="text-p1 cursor-pointer text-sm font-medium">Change</summary>

					<form method="POST" action="?/save" use:enhance={() => ({ update }) => update({ reset: false })} class="mt-3 flex flex-wrap items-end gap-2">
						<input type="hidden" name="id" value={a.id} />
						<label class="min-w-32 flex-1 text-xs text-muted">Name<input name="nickname" value={a.nickname ?? ''} placeholder={a.number} maxlength="40" class="field" /></label>
						<label class="text-xs text-muted">
							Type
							<select name="kind" class="field">
								<option value="bank" selected={a.kind === 'bank' && !a.savings}>Bank</option>
								<option value="savings" selected={a.kind === 'bank' && a.savings}>Savings</option>
								<option value="credit" selected={a.kind === 'credit'}>Credit card</option>
							</select>
						</label>
						<button class="btn-ghost px-3 py-2 text-sm">Save</button>
					</form>

					<form method="POST" action="?/balance" use:enhance class="mt-3 flex flex-wrap items-end gap-2">
						<input type="hidden" name="id" value={a.id} />
						<label class="min-w-32 flex-1 text-xs text-muted">
							{a.kind === 'credit' ? 'Owed now (S$)' : 'Balance now (S$)'}
							<input name="amount" inputmode="decimal" value={minorToInput(a.balance, 'SGD')} placeholder="Leave empty for none" class="field" />
						</label>
						<button class="btn-ghost px-3 py-2 text-sm">Fix balance</button>
					</form>

					{#if a.count === 0 && a.cards.length === 0}
						<form method="POST" action="?/remove" use:enhance class="mt-3">
							<input type="hidden" name="id" value={a.id} />
							<button class="text-bad text-sm font-medium">Delete account</button>
						</form>
					{:else}
						<p class="mt-3 text-xs text-muted">
							Can't delete: it has {a.count ? 'transactions' : 'a card'}.{a.count && a.cards.length === 0 && others(a.id).length ? ' If this is really a card, add its number under the right account.' : ''}
						</p>
					{/if}
				</details>
			</section>
		{/each}
		<section class="card p-4 lg:p-5">
			<h2 class="font-semibold">Add account</h2>
			{@render addForm()}
		</section>
	</div>

	<p class="mt-4 text-xs text-muted">
		Balances are estimates from what Trail has seen. Set one again if it drifts. Credit card bill payments count as transfers, not spending.
		{#if data.loose}{data.loose} {data.loose === 1 ? 'transaction has' : 'transactions have'} no account, because {data.loose === 1 ? 'it was' : 'they were'} added by hand or the alert did not name one.{/if}
	</p>
{/if}
