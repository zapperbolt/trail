<script lang="ts">
	import { enhance } from '$app/forms';
	import { minorToInput, toLocalInput } from '$lib/format';
	import type { Category, LedgerRow } from '$lib/server/ledger';

	let {
		row = null,
		categories,
		accounts = [],
		error = null,
		submitLabel = 'Save',
		allowRemember = true,
		moveMoney = false,
		startDirection = 'debit',
		back = ''
	}: {
		row?: LedgerRow | null;
		categories: Category[];
		accounts?: { id: number; label: string }[];
		error?: string | null;
		submitLabel?: string;
		allowRemember?: boolean;
		/** New entries only: a transfer is entered as a move from one account to another. */
		moveMoney?: boolean;
		/** Which type a new entry starts on. */
		startDirection?: 'debit' | 'credit' | 'refund' | 'transfer';
		/** Page to return to after saving. */
		back?: string;
	} = $props();

	const dirs = $derived([
		{ v: 'debit', l: 'Expense' },
		{ v: 'credit', l: 'Income' },
		{ v: 'refund', l: 'Refund' },
		{ v: 'transfer', l: moveMoney ? 'Move' : 'Transfer' }
	]);
	// The form starts from the row's values and is then edited locally.
	// svelte-ignore state_referenced_locally
	let direction = $state(row?.direction ?? startDirection);
	// svelte-ignore state_referenced_locally
	let amount = $state(minorToInput(row?.amount_minor ?? null, row?.currency ?? 'SGD'));
	// Learning: when the category is changed on a named row, offer to remember it.
	// svelte-ignore state_referenced_locally
	const startCategory = String(row?.category_id ?? '');
	// svelte-ignore state_referenced_locally
	let category = $state(startCategory);
	let remember = $state(false);
	// Spending categories for money out, income ones for money in. The one already chosen always stays.
	const shown = $derived(
		categories.filter(
			(c) =>
				String(c.id) === category ||
				c.kind === 'both' ||
				direction === 'transfer' ||
				(c.kind === 'income') === (direction === 'credit')
		)
	);
	const moving = $derived(moveMoney && direction === 'transfer');
	// svelte-ignore state_referenced_locally
	let currency = $state(row?.currency ?? 'SGD');
	// The currencies the server accepts (parse/currency.ts), with SGD first.
	const CURRENCIES = ['SGD', 'MYR', 'USD', 'HKD', 'AUD', 'EUR', 'GBP', 'JPY', 'CNY', 'THB', 'IDR', 'PHP', 'VND', 'INR', 'KRW', 'TWD', 'CAD', 'NZD', 'CHF'];
	const symbol = $derived(currency === 'SGD' ? 'S$' : currency);
</script>

<form method="POST" action="?/save" use:enhance class="space-y-4">
	{#if back}<input type="hidden" name="back" value={back} />{/if}
	<div class="seg" role="radiogroup" aria-label="Type">
		{#each dirs as d (d.v)}
			<label class={direction === d.v ? 'on' : ''}>
				<input type="radio" name="direction" value={d.v} bind:group={direction} class="sr-only" />{d.l}
			</label>
		{/each}
	</div>

	<!-- One amount box: the figure is typed straight into the big number. -->
	<label class="card block p-5 text-center">
		<span class="block text-sm text-muted">Amount</span>
		<span class="figure mt-1 flex items-baseline justify-center gap-1 text-4xl">
			<span class="text-muted">{symbol}</span>
			<input
				name="amount"
				inputmode="decimal"
				required
				bind:value={amount}
				placeholder="0.00"
				size={Math.max(4, (amount || '0.00').length)}
				class="amt min-w-0 bg-transparent text-left outline-none placeholder:text-faint"
				aria-label="Amount"
			/>
		</span>
	</label>

	<div class="card divide-y divide-line px-4">
		{#if moving}
			<label class="flex items-center gap-3 py-3 text-sm">
				<span class="w-20 text-muted">From</span>
				<select name="from_account" class="flex-1 bg-transparent text-right outline-none">
					<option value="">Outside</option>
					{#each accounts as a (a.id)}<option value={String(a.id)}>{a.label}</option>{/each}
				</select>
			</label>
			<label class="flex items-center gap-3 py-3 text-sm">
				<span class="w-20 text-muted">To</span>
				<select name="to_account" class="flex-1 bg-transparent text-right outline-none">
					<option value="">Outside</option>
					{#each accounts as a (a.id)}<option value={String(a.id)}>{a.label}</option>{/each}
				</select>
			</label>
		{:else}
		<label class="flex items-center gap-3 py-3 text-sm">
			<span class="w-20 text-muted">{direction === 'credit' ? 'From' : 'Where'}</span>
			<input name="counterparty" value={row?.counterparty ?? ''} class="flex-1 bg-transparent text-right outline-none" placeholder={direction === 'credit' ? 'Payer' : 'Merchant'} />
		</label>
		{/if}
		<label class="flex items-center gap-3 py-3 text-sm">
			<span class="w-20 text-muted">When</span>
			<input name="occurred_at" type="datetime-local" required value={toLocalInput(row?.occurred_at ?? new Date().toISOString())} class="flex-1 bg-transparent text-right outline-none" />
		</label>
		{#if !moving}
		<label class="flex items-center gap-3 py-3 text-sm">
			<span class="w-20 text-muted">Category</span>
			<select
				name="category_id"
				bind:value={category}
				onchange={() => (remember = allowRemember && category !== '' && category !== startCategory && !!row?.counterparty)}
				class="flex-1 bg-transparent text-right outline-none"
			>
				<option value="">Uncategorised</option>
				{#each shown as c (c.id)}
					<option value={String(c.id)}>{c.name}</option>
				{/each}
			</select>
		</label>
		{#if accounts.length}
			<label class="flex items-center gap-3 py-3 text-sm">
				<span class="w-20 text-muted">Account</span>
				<select name="account_id" class="flex-1 bg-transparent text-right outline-none">
					<option value="">None</option>
					{#each accounts as a (a.id)}
						<option value={String(a.id)} selected={row?.root_account_id === a.id}>{a.label}</option>
					{/each}
				</select>
			</label>
		{/if}
		{/if}
		<label class="flex items-center gap-3 py-3 text-sm">
			<span class="w-20 text-muted">Currency</span>
			<select name="currency" bind:value={currency} class="flex-1 bg-transparent text-right outline-none">
				{#each CURRENCIES as c (c)}<option value={c}>{c}</option>{/each}
			</select>
		</label>
		<label class="flex items-center gap-3 py-3 text-sm">
			<span class="w-20 text-muted">Note</span>
			<input name="note" value={row?.note ?? ''} class="flex-1 bg-transparent text-right outline-none" placeholder="Optional" />
		</label>
	</div>

	{#if moving}
		<p class="px-1 text-sm text-muted">Not spending or income. Both balances update.</p>
	{:else}
	<div class="card space-y-3 p-4 text-sm">
		{#if allowRemember}
			<label class="flex items-center gap-3">
				<input type="checkbox" name="remember" bind:checked={remember} class="h-4 w-4" style="accent-color:var(--p1)" />
				Remember for this name
			</label>
		{/if}
		<label class="flex items-center gap-3">
			<input type="checkbox" name="ignored" checked={!!row?.ignored} class="h-4 w-4" style="accent-color:var(--p1)" />
			Exclude from totals
		</label>
	</div>
	{/if}

	{#if error}<p class="text-sm text-bad">{error}</p>{/if}
	<button class="btn w-full">{submitLabel}</button>
</form>
