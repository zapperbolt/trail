<script lang="ts">
	import TxForm from '$lib/components/TxForm.svelte';
	let { data, form } = $props();
</script>

<div class="max-w-xl">
	<h1 class="text-xl font-bold tracking-tight lg:text-2xl">Add</h1>
	<p class="mt-1 text-sm text-muted">For cash, moving money, or anything the bank didn't email about.</p>
	<div class="mt-4">
		<TxForm
			categories={data.categories}
			accounts={data.accounts}
			error={form?.error ?? null}
			submitLabel="Add"
			allowRemember={false}
			moveMoney
			startDirection={data.move ? 'transfer' : 'debit'}
		/>
	</div>
</div>
