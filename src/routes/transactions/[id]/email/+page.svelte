<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import { sgtDate } from '$lib/format';

	let { data } = $props();
</script>

<header class="flex items-center gap-2">
	<a href="/transactions/{data.id}" class="rounded-lg p-1 text-muted hover:bg-well" aria-label="Back to the transaction"><Icon name="left" /></a>
	<h1 class="text-base font-semibold lg:text-2xl lg:font-bold lg:tracking-tight">Original email</h1>
</header>

<section class="card mt-4 max-w-4xl p-4 text-sm lg:p-5">
	<dl class="divide-y divide-line">
		<div class="flex justify-between gap-3 py-2"><dt class="text-muted">Subject</dt><dd class="min-w-0 text-right break-words">{data.subject || '—'}</dd></div>
		<div class="flex justify-between gap-3 py-2"><dt class="text-muted">From</dt><dd class="min-w-0 text-right break-all">{data.from || '—'}</dd></div>
		<div class="flex justify-between gap-3 py-2"><dt class="text-muted">Sent</dt><dd>{sgtDate(data.date)}</dd></div>
	</dl>
	{#if data.formatted}
		<!-- The real email. Its own response headers lock it down (no scripts, an
		     origin of its own). A sandbox attribute here would make the browser
		     drop the session cookie on the request, so the lock is on the response. -->
		<iframe
			src="/transactions/{data.id}/email/raw"
			title="Original email"
			referrerpolicy="no-referrer"
			class="mt-3 h-[70vh] w-full rounded-lg border border-line bg-white"
		></iframe>
	{:else if data.text}
		<pre class="amt mt-3 rounded-lg bg-well p-3 font-mono text-xs break-words whitespace-pre-wrap">{data.text}</pre>
	{:else}
		<p class="mt-3 text-muted">This email has no readable text.</p>
	{/if}
	<p class="mt-3 text-xs text-muted">
		{data.formatted ? 'Shown as the bank sent it. Links in it are switched off.' : 'Shown as plain text.'} {data.purgeAfter ? `It is deleted after ${sgtDate(data.purgeAfter).split(',')[0]}.` : 'It is deleted 90 days after you confirm the transaction.'}
	</p>
</section>
