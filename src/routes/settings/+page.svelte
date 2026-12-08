<script lang="ts">
	import { deserialize, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { getContext, onDestroy } from 'svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { b64url } from '$lib/b64url';
	import { monthLabel } from '$lib/payday';
	import { DEFAULT_THEME } from '$lib/themes';

	let { data, form } = $props();

	// Shared with the layout, so picking a palette previews it on the whole app.
	const theme = getContext<{ p1: string; p2: string }>('theme');
	const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
	// A mix that is not one of the five presets has to take the place of one to be kept.
	const isPreset = $derived(data.presets.some((p) => same(p.p1, theme.p1) && same(p.p2, theme.p2)));
	let replacing = $state(false);
	const dirty = $derived(!same(theme.p1, data.theme.p1) || !same(theme.p2, data.theme.p2));

	// Leaving without saving drops the preview.
	onDestroy(() => {
		theme.p1 = data.theme.p1;
		theme.p2 = data.theme.p2;
	});

	const ACTION_LABEL: Record<string, string> = {
		category: 'set category',
		ignore: 'exclude',
		mark_transfer: 'own transfer'
	};
	let action = $state('category');

	// Removing a person clears their data in steps; keep calling until it is done.
	let removing = $state('');
	let removeError = $state('');
	async function removePerson(email: string) {
		if (!confirm(`Remove ${email}? Everything of theirs is deleted for good.`)) return;
		removeError = '';
		removing = email;
		for (let i = 0; i < 500; i++) {
			const body = new FormData();
			body.set('email', email);
			const res = await fetch('?/removePerson', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
			const result = deserialize(await res.text());
			if (result.type !== 'success') {
				removeError = result.type === 'failure' ? String(result.data?.peopleError ?? 'Could not remove them.') : 'Could not remove them. Try again.';
				break;
			}
			if (result.data?.removed) break;
		}
		removing = '';
		await invalidateAll();
	}
	let changingEmail = $state(false);

	// Adds this device as a passkey: the device makes a key pair and keeps the private half.
	let passkeyBusy = $state(false);
	let passkeyError = $state('');
	let passkeyNote = $state('');
	let passkeyOk = $state(false);
	$effect(() => {
		passkeyOk = !!window.PublicKeyCredential;
	});
	function deviceName() {
		const ua = navigator.userAgent;
		return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : 'This device';
	}
	async function addPasskey() {
		passkeyError = '';
		passkeyNote = '';
		passkeyBusy = true;
		try {
			const o = (await (await fetch('/settings/passkey')).json()) as { challenge: string; rpId: string; userId: string };
			const cred = (await navigator.credentials.create({
				publicKey: {
					challenge: b64url.decode(o.challenge),
					rp: { name: 'Trail', id: o.rpId },
					user: { id: b64url.decode(o.userId), name: 'Trail', displayName: 'Trail' },
					pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
					// Kept on the device under this site's name, so signing in needs no list of passkeys from the server.
					authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
					excludeCredentials: data.passkeys.map((k) => ({ type: 'public-key' as const, id: b64url.decode(k.id) })),
					attestation: 'none',
					timeout: 60_000
				}
			})) as PublicKeyCredential | null;
			if (!cred) return;
			const r = cred.response as AuthenticatorAttestationResponse;
			const key = r.getPublicKey();
			if (!key) throw new Error('This device offers a kind of passkey Trail cannot use.');
			const res = await fetch('/settings/passkey', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ id: cred.id, clientDataJSON: b64url.encode(r.clientDataJSON), publicKey: b64url.encode(key), alg: r.getPublicKeyAlgorithm(), name: deviceName() })
			});
			if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? 'Could not add it.');
			await invalidateAll();
		} catch (e) {
			// A cancelled prompt is not worth a message.
			if (!(e instanceof DOMException)) passkeyError = e instanceof Error ? e.message : 'Could not add it.';
			else if (e.name === 'InvalidStateError') passkeyNote = 'This device can already unlock Trail. A passkey you added on another device is shared with it through your iCloud or Google account, so there is nothing more to add.';
		} finally {
			passkeyBusy = false;
		}
	}
	const MODE_LABEL = { system: 'System', light: 'Light', dark: 'Dark' } as const;
	// What a category is for, one short word each. Income is what you earn; Other is money in
	// that is not earned (allowance, gifts); Refund is money back, which lowers spending.
	const TYPES = [
		{ v: 'spend', l: 'Spending' },
		{ v: 'earned', l: 'Income' },
		{ v: 'other', l: 'Other' },
		{ v: 'offset', l: 'Refund' }
	];
	// A few older categories work for money in and out. Kept as they are, but not offered for new ones.
	const MIXED = { v: 'both', l: 'Mixed' };
	// The pay-day form shows what is saved, and keeps showing it after Save.
	// svelte-ignore state_referenced_locally
	let payKind = $state(data.payRule.kind);
	$effect(() => {
		payKind = data.payRule.kind;
	});
	const typeOf = (c: { kind: string; money_in: string | null }) => (c.kind === 'income' ? (c.money_in ?? 'other') : c.kind);
	const when = (iso: string) =>
		new Date(iso).toLocaleString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

	// Delete-all runs in steps on the server; keep calling until it is done.
	let confirmText = $state('');
	let wipeState = $state<'idle' | 'working' | 'done'>('idle');
	let wipeError = $state('');
	async function wipe(e: SubmitEvent, action = '?/wipe') {
		e.preventDefault();
		wipeError = '';
		wipeState = 'working';
		for (let i = 0; i < 500; i++) {
			const body = new FormData();
			body.set('confirm', confirmText);
			const res = await fetch(action, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
			const result = deserialize(await res.text());
			if (result.type === 'success' && result.data?.wiped) {
				wipeState = 'done';
				confirmText = '';
				// The account is gone: nothing left to show but the sign-in page.
				if (action === '?/deleteAccount') location.href = '/login';
				else await invalidateAll();
				return;
			}
			if (result.type !== 'success') {
				wipeState = 'idle';
				wipeError = result.type === 'failure' ? String(result.data?.wipeError ?? 'Could not delete.') : 'Could not delete. Try again.';
				return;
			}
		}
		wipeState = 'idle';
		wipeError = 'Still deleting. Press the button again to continue.';
	}
</script>

<h1 class="text-xl font-bold tracking-tight lg:text-2xl">Settings</h1>
<p class="mt-1 text-sm text-muted">
	Signed in as {data.me.email} ·
	<button type="button" class="text-p1 font-medium" onclick={() => (changingEmail = !changingEmail)}>Change</button>
</p>
{#if changingEmail || form?.emailSentTo || form?.emailError}
	<form method="POST" action="?/changeEmail" use:enhance class="card mt-3 flex flex-wrap items-end gap-2 p-4">
		{#if form?.emailSentTo}
			<input type="hidden" name="email" value={form.emailSentTo} />
			<label class="min-w-0 flex-1 text-xs text-muted">Code sent to {form.emailSentTo}<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required class="field" /></label>
			<button class="btn-ghost h-[2.875rem] px-3 py-2 text-sm">Confirm</button>
		{:else}
			<label class="min-w-0 flex-1 text-xs text-muted">New email<input name="email" type="email" autocapitalize="off" required class="field" /></label>
			<button class="btn-ghost h-[2.875rem] px-3 py-2 text-sm">Send code</button>
		{/if}
		{#if form?.emailError}<p class="basis-full text-sm text-p2" role="alert">{form.emailError}</p>{/if}
	</form>
{/if}
{#if form?.emailChanged}<p class="mt-2 text-sm font-medium">Email changed.</p>{/if}

<!-- Phone: the pages that have no tab of their own. -->
<nav class="card mt-4 divide-y divide-line px-4 lg:hidden" aria-label="More">
	{#each [{ href: '/insights', label: 'Insights', icon: 'chart' }, { href: '/budgets', label: 'Budgets', icon: 'target' }, { href: '/accounts', label: 'Accounts', icon: 'card' }, { href: '/subscriptions', label: 'Subscriptions', icon: 'repeat' }, { href: '/review', label: 'To check', icon: 'alert' }] as const as l (l.href)}
		<a href={l.href} class="flex items-center gap-3 py-3">
			<span class="icon-tile"><Icon name={l.icon} size={18} /></span>
			<span class="flex-1 font-medium">{l.label}</span>
			{#if l.href === '/review' && data.reviewCount > 0}<span class="text-p2 text-sm font-semibold">{data.reviewCount}</span>{/if}
			<Icon name="right" size={18} class="text-muted" />
		</a>
	{/each}
</nav>

<div class="mt-4 gap-5 lg:columns-2 [&>*]:mb-3 [&>*]:break-inside-avoid lg:[&>*]:mb-5">

<section class="card p-4">
	<div class="flex items-center gap-2"><Icon name="alert" size={18} /><h2 class="font-semibold">Bank emails</h2></div>
	<p class="mt-1 text-sm text-muted">In Gmail, forward your bank's alerts to this private address. Keep it to yourself.</p>
	<p class="mt-1 text-xs text-muted">
		Missing small payments? Banks only email above a set amount. In your bank's app, set the alert amount to the lowest it allows (S$0.01) for cards, PayNow and transfers, and ATM withdrawals.
	</p>
	{#if data.inbox}
		<button
			type="button"
			class="mt-3 w-full rounded-xl bg-well p-3 text-left font-mono text-sm break-all"
			onclick={() => navigator.clipboard?.writeText(data.inbox!)}
			title="Copy">{data.inbox}</button
		>
		<p class="mt-1 text-xs text-muted">Tap to copy.</p>
	{/if}
	{#if data.verification}
		<div class="tint-1 mt-3 rounded-xl p-3 text-sm">
			<p class="font-semibold">Gmail confirmation received</p>
			{#if data.verification.link}
				<a href={data.verification.link} target="_blank" rel="noopener noreferrer" class="btn mt-2 w-full">Confirm in Gmail</a>
				<p class="mt-2 text-xs text-muted">Opens Google's confirmation page; click Confirm there. Use the browser where you're signed in to Gmail.</p>
			{:else}
				<p class="mt-1 text-xs text-muted">No confirmation link found in Gmail's email.</p>
			{/if}
			<p class="mt-1 text-xs text-muted">Received {new Date(data.verification.at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}.</p>
		</div>
	{/if}
	<p class="mt-3 text-xs text-muted">
		{data.emailCount} alerts received{data.lastEmailAt
			? `, last ${new Date(data.lastEmailAt).toLocaleString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}`
			: ''}.
	</p>
</section>

<section class="card p-4">
	<div class="flex items-center gap-2"><Icon name="moon" size={18} /><h2 class="font-semibold">Appearance</h2></div>
	<form method="POST" action="?/setMode" use:enhance class="seg mt-3" aria-label="Light or dark">
		{#each ['system', 'light', 'dark'] as const as m (m)}
			<button name="mode" value={m} class={data.mode === m ? 'on' : ''} aria-pressed={data.mode === m}>{MODE_LABEL[m]}</button>
		{/each}
	</form>
	<p class="mt-1 text-xs text-muted">System follows your phone or computer.</p>
	<form method="POST" action="?/toggleHide" use:enhance class="mt-4 flex items-center justify-between gap-3">
		<span class="text-sm">
			<span class="block font-medium">Hide amounts</span>
			<span class="block text-xs text-muted">Blurs every figure.</span>
		</span>
		<button class="btn-ghost btn-sm shrink-0 gap-1.5"><Icon name={data.hideAmounts ? 'eye' : 'eyeOff'} size={16} /> {data.hideAmounts ? 'Show' : 'Hide'}</button>
	</form>
	<form method="POST" action="?/payDay" use:enhance={() => ({ update }) => update({ reset: false })} class="mt-4 text-sm">
		<span class="block font-medium">Month starts</span>
		<span class="block text-xs text-muted">Set it to your pay day. Spending and budgets then run from one pay day to the next.</span>
		<div class="mt-2 flex flex-wrap items-end gap-2">
			<label class="text-xs text-muted">
				On
				<select name="kind" bind:value={payKind} class="field-sm mt-1 w-40">
					<option value="day">A date</option>
					<option value="first">First working day</option>
					<option value="last">Last working day</option>
				</select>
			</label>
			{#if payKind === 'day'}
				<label class="text-xs text-muted">
					Date
					<select name="day" class="field-sm mt-1 w-16">
						{#each Array.from({ length: 31 }, (_, i) => i + 1) as d (d)}<option value={d} selected={data.payRule.day === d}>{d}</option>{/each}
					</select>
				</label>
				<label class="text-xs text-muted">
					If a day off
					<select name="shift" class="field-sm mt-1 w-28">
						<option value="none" selected={data.payRule.shift === 'none'}>Same day</option>
						<option value="before" selected={data.payRule.shift === 'before'}>Before</option>
						<option value="after" selected={data.payRule.shift === 'after'}>After</option>
					</select>
				</label>
			{/if}
			<button class="btn-ghost btn-sm">Save</button>
		</div>
		<p class="mt-2 text-xs text-muted">This month: {monthLabel(data.thisMonth, data.payRule)}. A day off is a weekend or Singapore public holiday.</p>
	</form>
	<form method="POST" action="?/toggleDigest" use:enhance class="mt-4 flex items-center justify-between gap-3">
		<span class="text-sm">
			<span class="block font-medium">Emails to you</span>
			<span class="block text-xs text-muted">
				A summary every Monday, and a nudge at 80% and 100% of your budget.
				{#if data.digest && data.digestStatus}
					{data.digestStatus.ok ? `Last sent ${when(data.digestStatus.at)}.` : `Could not send on ${when(data.digestStatus.at)}: your address must be verified under Email Routing in Cloudflare.`}
				{/if}
			</span>
		</span>
		<button class="btn-ghost btn-sm shrink-0">{data.digest ? 'On' : 'Off'}</button>
	</form>
</section>

{#if data.people}
	<section class="card p-4">
		<div class="flex items-center gap-2"><Icon name="home" size={18} /><h2 class="flex-1 font-semibold">People</h2><span class="text-xs text-muted">{data.people.users.length + data.people.invites.length} of {data.people.places} places</span></div>
		<p class="mt-1 text-sm text-muted">Everyone's data is in one database, which keeps each person's rows apart. Nobody sees anyone else's money, you included.</p>
		<ul class="mt-2 divide-y divide-line text-sm">
			{#each data.people.users as u (u.email)}
				<li class="flex items-center justify-between gap-3 py-2">
					<span class="min-w-0 truncate">{u.email}</span>
					{#if u.admin}
						<span class="shrink-0 text-xs text-muted">Host</span>
					{:else}
						<button type="button" class="text-p1 shrink-0 text-sm font-medium" onclick={() => removePerson(u.email)} disabled={!!removing}>
							{removing === u.email ? 'Removing…' : 'Remove'}
						</button>
					{/if}
				</li>
			{/each}
			{#each data.people.invites as i (i.email)}
				<li class="flex items-center justify-between gap-3 py-2">
					<span class="min-w-0"><span class="block truncate">{i.email}</span><span class="block text-xs text-muted">Invited, not signed in yet</span></span>
					<form method="POST" action="?/uninvite" use:enhance>
						<input type="hidden" name="email" value={i.email} />
						<button class="text-p1 shrink-0 text-sm font-medium">Remove</button>
					</form>
				</li>
			{/each}
		</ul>
		<form method="POST" action="?/invite" use:enhance class="mt-3 flex items-end gap-2">
			<label class="min-w-0 flex-1 text-xs text-muted">Invite by email<input name="email" type="email" autocapitalize="off" placeholder="friend@example.com" required class="field" /></label>
			<button class="btn-ghost h-[2.875rem] px-3 py-2 text-sm">Invite</button>
		</form>
		{#if form?.peopleError || removeError}<p class="mt-2 text-sm text-p2" role="alert">{form?.peopleError ?? removeError}</p>{/if}
		<p class="mt-2 text-xs text-muted">
			They sign in at this site with that email and a code sent to it. On Cloudflare's free plan, codes only reach addresses you have verified under Email Routing, so add theirs there too.
		</p>
	</section>
{/if}

<section class="card p-4">
	<div class="flex items-center gap-2"><Icon name="lock" size={18} /><h2 class="font-semibold">Unlock</h2></div>
	<p class="mt-1 text-sm text-muted">Use Face ID, a fingerprint or this device's PIN instead of an emailed code.</p>
	{#if data.passkeys.length}
		<ul class="mt-2 divide-y divide-line text-sm">
			{#each data.passkeys as k (k.id)}
				<li class="flex items-center justify-between gap-3 py-2">
					<span class="min-w-0"><span class="block font-medium">Passkey from your {k.name}</span><span class="block text-xs text-muted">Added {when(k.created_at)}. Works on your other devices on the same iCloud or Google account.</span></span>
					<form method="POST" action="?/removePasskey" use:enhance>
						<input type="hidden" name="id" value={k.id} />
						<button class="text-p1 shrink-0 text-sm font-medium">Remove</button>
					</form>
				</li>
			{/each}
		</ul>
	{/if}
	{#if passkeyOk}
		<button type="button" class="btn-ghost btn-sm mt-3 w-full" onclick={addPasskey} disabled={passkeyBusy}>Add this device</button>
	{:else}
		<p class="mt-2 text-xs text-muted">This browser does not support it.</p>
	{/if}
	{#if passkeyNote}<p class="mt-2 text-sm text-muted" role="status">{passkeyNote}</p>{/if}
	{#if passkeyError}<p class="mt-2 text-sm text-p2" role="alert">{passkeyError}</p>{/if}
</section>

<section class="card p-4">
	<div class="flex items-center gap-2"><Icon name="palette" size={18} /><h2 class="font-semibold">Colours</h2></div>
	<p class="mt-1 text-sm text-muted">Pick a preset or mix two colours.</p>

	<div class="mt-3 grid grid-cols-5 gap-2">
		{#each data.presets as p, i (i)}
			{@const on = same(p.p1, theme.p1) && same(p.p2, theme.p2)}
			<button
				type="button"
				onclick={() => {
					theme.p1 = p.p1;
					theme.p2 = p.p2;
					replacing = false;
				}}
				class="flex justify-center rounded-xl border bg-card py-2.5 {on ? '' : 'border-line'}"
				style={on ? 'border-color:var(--p1);box-shadow:0 0 0 1px var(--p1)' : ''}
				aria-pressed={on}
				aria-label="Preset {i + 1}"
			>
				<span class="h-6 w-6 rounded-full border border-card" style="background:{p.p1}"></span>
				<span class="-ml-2 h-6 w-6 rounded-full border border-card" style="background:{p.p2}"></span>
			</button>
		{/each}
	</div>

	<div class="mt-3 grid grid-cols-2 gap-2">
		<label class="flex items-center gap-2.5 rounded-xl border border-line bg-card p-2 text-sm">
			<input type="color" bind:value={theme.p1} class="h-9 w-9 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" />
			<span class="leading-tight">Main<span class="block text-xs text-muted">Links, money in, tabs</span></span>
		</label>
		<label class="flex items-center gap-2.5 rounded-xl border border-line bg-card p-2 text-sm">
			<input type="color" bind:value={theme.p2} class="h-9 w-9 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" />
			<span class="leading-tight">Accent<span class="block text-xs text-muted">Buttons, charts, alerts</span></span>
		</label>
	</div>

	{#if replacing && !isPreset}
		<form
			method="POST"
			action="?/setTheme"
			use:enhance={() =>
				async ({ update }) => {
					await update();
					replacing = false;
				}}
			class="mt-4 rounded-xl bg-well p-3"
		>
			<input type="hidden" name="p1" value={theme.p1} />
			<input type="hidden" name="p2" value={theme.p2} />
			<p class="text-sm font-medium">Replace which preset?</p>
			<p class="mt-0.5 text-xs text-muted">Your mix takes its place. There are always five.</p>
			<div class="mt-2 grid grid-cols-5 gap-2">
				{#each data.presets as p, i (i)}
					<button name="replace" value={i} class="flex justify-center rounded-xl border border-line bg-card py-2.5" aria-label="Replace preset {i + 1}">
						<span class="h-6 w-6 rounded-full border border-card" style="background:{p.p1}"></span>
						<span class="-ml-2 h-6 w-6 rounded-full border border-card" style="background:{p.p2}"></span>
					</button>
				{/each}
			</div>
			<button type="button" class="text-p1 mt-2 text-sm font-medium" onclick={() => (replacing = false)}>Cancel</button>
		</form>
	{:else}
		<form method="POST" action="?/setTheme" use:enhance class="mt-4 flex gap-2">
			<input type="hidden" name="p1" value={theme.p1} />
			<input type="hidden" name="p2" value={theme.p2} />
			{#if isPreset}
				<button class="btn flex-1" disabled={!dirty}>{dirty ? 'Save' : 'Saved'}</button>
			{:else}
				<button type="button" class="btn flex-1" onclick={() => (replacing = true)}>Save as preset</button>
			{/if}
			<button
				type="button"
				class="btn-ghost"
				onclick={() => {
					theme.p1 = DEFAULT_THEME.p1;
					theme.p2 = DEFAULT_THEME.p2;
				}}>Reset</button
			>
		</form>
	{/if}
	{#if form?.themeError}<p class="mt-2 text-sm text-bad">{form.themeError}</p>{/if}
</section>

<details class="card fold p-4">
	<summary class="flex cursor-pointer list-none items-center gap-2"><Icon name="tag" size={18} /><h2 class="flex-1 font-semibold">Rules</h2><Icon name="right" size={16} class="fold-mark text-muted" /></summary>
	<p class="mt-1 text-sm text-muted">
		Applies when a name contains the text. Confirmed rows are never changed.
	</p>
	<form method="POST" action="?/addRule" use:enhance class="mt-3 space-y-2">
		<input name="pattern" placeholder="GRAB" class="field" />
		<div class="grid grid-cols-2 gap-2">
			<select name="action" bind:value={action} class="field mt-0">
				<option value="category">Set category</option>
				<option value="ignore">Exclude from totals</option>
				<option value="mark_transfer">Own transfer</option>
			</select>
			<select name="category_id" class="field mt-0" disabled={action !== 'category'}>
				{#each data.categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
			</select>
		</div>
		{#if form?.error}<p class="text-sm text-bad">{form.error}</p>{/if}
		<button class="btn w-full">Add rule</button>
	</form>
	{#if data.rules.length}
		<ul class="mt-3 divide-y divide-line">
			{#each data.rules as r (r.id)}
				<li class="flex items-center justify-between gap-2 py-2.5 text-sm">
					<span>“{r.pattern}” → {ACTION_LABEL[r.action]}{r.category ? `: ${r.category}` : ''}</span>
					<form method="POST" action="?/deleteRule" use:enhance>
						<input type="hidden" name="id" value={r.id} />
						<button class="text-p2 text-sm font-medium">Remove</button>
					</form>
				</li>
			{/each}
		</ul>
	{/if}
</details>

<details class="card fold p-4">
	<summary class="flex cursor-pointer list-none items-center gap-2"><Icon name="cart" size={18} /><h2 class="flex-1 font-semibold">Known shops</h2><Icon name="right" size={16} class="fold-mark text-muted" /></summary>
	<p class="mt-1 text-sm text-muted">
		Common Singapore shops are filed for you. Your rules win. This fills older ones with no category.
	</p>
	<form method="POST" action="?/fillCategories" use:enhance class="mt-3">
		<button class="btn-ghost btn-sm w-full">Fill older</button>
	</form>
	{#if form?.filled !== undefined}
		<p class="mt-2 text-sm text-muted">{form.filled === 0 ? 'Nothing to fill in.' : `${form.filled} filled in.`}{form.more ? ' Press again to continue.' : ''}</p>
	{/if}
</details>

<details class="card fold p-4">
	<summary class="flex cursor-pointer list-none items-center gap-2"><Icon name="card" size={18} /><h2 class="flex-1 font-semibold">Banks</h2><Icon name="right" size={16} class="fold-mark text-muted" /></summary>
	<p class="mt-1 text-sm text-muted">Trail accepts emails from these banks. For each one you use, add its address to your Gmail forwarding filter. Tap to copy.</p>
	<ul class="mt-2 divide-y divide-line text-sm">
		{#each data.builtinBanks as b (b.name)}
			<li class="flex items-center justify-between gap-3 py-2">
				<span class="min-w-0 font-medium">{b.name}</span>
				<button type="button" class="shrink-0 rounded-lg bg-well px-2 py-1 font-mono text-xs" onclick={() => navigator.clipboard?.writeText(b.gmail)} aria-label="Copy {b.name}'s address">{b.gmail}</button>
			</li>
		{/each}
		{#each data.banks as b (b.domain)}
			<li class="flex items-center justify-between gap-3 py-2">
				<span class="min-w-0"><span class="block font-medium">{b.name}</span><span class="block truncate text-xs text-muted">{b.domain}</span></span>
				<form method="POST" action="?/removeBank" use:enhance>
					<input type="hidden" name="domain" value={b.domain} />
					<button class="text-p1 shrink-0 text-sm font-medium">Remove</button>
				</form>
			</li>
		{/each}
	</ul>
	<form method="POST" action="?/addBank" use:enhance class="mt-3 flex flex-wrap items-end gap-2">
		<label class="min-w-28 flex-1 text-xs text-muted">Bank name<input name="name" placeholder="Bank" maxlength="30" required class="field" /></label>
		<label class="min-w-36 flex-1 text-xs text-muted">Email domain<input name="domain" placeholder="bank.com" maxlength="80" required autocapitalize="off" autocomplete="off" class="field" /></label>
		<button class="btn-ghost px-3 py-2 text-sm">Add bank</button>
	</form>
	{#if form?.bankError}<p class="mt-2 text-sm text-p2" role="alert">{form.bankError}</p>{/if}
	<p class="mt-2 text-xs text-muted">
		Also add its alert address to your Gmail filter. Statement upload is DBS/POSB only.
	</p>
	<a href="/accounts" class="text-p1 mt-3 inline-block text-sm font-medium">Accounts</a>
</details>

<details class="card fold p-4">
	<summary class="flex cursor-pointer list-none items-center gap-2"><Icon name="tag" size={18} /><h2 class="flex-1 font-semibold">Categories</h2><Icon name="right" size={16} class="fold-mark text-muted" /></summary>
	<p class="mt-1 text-sm text-muted">
		<b>Income</b> is what you earn. <b>Other</b> is allowance and gifts. <b>Refund</b> is money back, like cashback.
	</p>
	<ul class="mt-2 space-y-2">
		{#each data.categories.filter((c) => c.name !== 'Other') as c (c.id)}
			<li class="flex items-center gap-2">
				<form method="POST" action="?/renameCategory" use:enhance class="flex flex-1 items-center gap-2">
					<input type="hidden" name="id" value={c.id} />
					<input name="name" value={c.name} maxlength="40" class="field-sm" aria-label="Name of {c.name}" />
					<button class="btn-ghost btn-sm">Save</button>
				</form>
				<form method="POST" action="?/categoryType" use:enhance={() => ({ update }) => update({ reset: false })}>
					<input type="hidden" name="id" value={c.id} />
					<select
						name="type"
						class="field-sm w-28"
						aria-label="Type of {c.name}"
						onchange={(e) => e.currentTarget.form?.requestSubmit()}
					>
						{#each typeOf(c) === 'both' ? [...TYPES, MIXED] : TYPES as t (t.v)}<option value={t.v} selected={typeOf(c) === t.v}>{t.l}</option>{/each}
					</select>
				</form>
				<form
					method="POST"
					action="?/deleteCategory"
					use:enhance={({ cancel }) => {
						if (!confirm(`Remove "${c.name}"? Its transactions become uncategorised, and its rules and budget are removed.`)) cancel();
					}}
				>
					<input type="hidden" name="id" value={c.id} />
					<button class="rounded p-1.5 text-muted hover:bg-well" aria-label="Remove {c.name}"><Icon name="trash" size={16} /></button>
				</form>
			</li>
		{/each}
	</ul>
	<p class="mt-2 text-xs text-muted">"Other" is always in every list.</p>
	<form method="POST" action="?/addCategory" use:enhance class="mt-3 flex gap-2">
		<input name="name" placeholder="New category" maxlength="40" class="field-sm flex-1" aria-label="New category name" />
		<select name="type" class="field-sm w-28" aria-label="Type">
			{#each TYPES as t (t.v)}<option value={t.v}>{t.l}</option>{/each}
		</select>
		<button class="btn btn-sm">Add</button>
	</form>
	{#if form?.categoryError}<p class="text-bad mt-2 text-sm">{form.categoryError}</p>{/if}
</details>

<section class="card p-4">
	<div class="flex items-center gap-2"><Icon name="download" size={18} /><h2 class="font-semibold">Your data</h2></div>
	<h3 class="eyebrow mt-3">Stored</h3>
	<ul class="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
		<li>Trail only sees emails you forward to its address. It never signs in to your bank or to Gmail, and it cannot move money.</li>
		{#if data.me.admin}
			<li>Everything is stored in your own Neon database and your own Cloudflare account. Nothing is shared with anyone else, and there are no trackers.</li>
		{:else}
			<li>Your data is in a database shared by everyone here, on the Neon and Cloudflare accounts of whoever invited you. The database keeps each person's rows apart, so other people here cannot see yours. The host runs the accounts, so trust them as you would anyone holding your data.</li>
		{/if}
		<li>Standard DBS alerts are read by Trail itself. Any other layout is read once by an AI model on your Cloudflare account.</li>
		<li>
			Held now: {data.stored.transactions} transactions and {data.stored.emails_kept} original emails. {data.stored.emails_deleted} original
			emails have already been deleted.
		</li>
	</ul>
	<p class="mt-3 text-sm text-muted">
		CSV opens in a spreadsheet. Backup holds everything, rules and budgets included.
	</p>
	<a href="/import" class="btn-ghost btn-sm mt-3 w-full gap-2"><Icon name="download" size={16} class="rotate-180" /> Import statement</a>
	<div class="mt-2 grid grid-cols-2 gap-2">
		<a href="/export?from=2000-01-01" class="btn-ghost btn-sm text-center" data-sveltekit-reload>CSV</a>
		<a href="/export/backup" class="btn-ghost btn-sm text-center" data-sveltekit-reload>Backup</a>
	</div>
	<p class="mt-2 text-xs text-muted">
		{#if data.lastBackup}
			Last automatic backup {when(data.lastBackup.at)}, kept in {data.lastBackup.where}.
		{:else}
			An automatic backup runs every Sunday. None has run yet.
		{/if}
		Original bank emails are deleted 90 days after you confirm a transaction.
	</p>

	<h3 class="text-bad mt-5 flex items-center gap-2 font-semibold"><Icon name="trash" size={16} /> Delete all data</h3>
	<p class="mt-1 text-sm text-muted">
		Removes every transaction, stored email, account, rule, budget and backup. This cannot be undone. Colours and appearance are kept.
	</p>
	{#if wipeState === 'done'}
		<p class="mt-2 text-sm font-medium">Everything has been deleted.</p>
	{:else}
		<form onsubmit={wipe} class="mt-2 flex gap-2">
			<input bind:value={confirmText} placeholder="Type DELETE" autocomplete="off" class="field-sm flex-1" aria-label="Type DELETE to confirm" />
			<button class="btn-ghost btn-sm text-bad" disabled={confirmText.trim() !== 'DELETE' || wipeState === 'working'}>
				{wipeState === 'working' ? 'Deleting…' : 'Delete everything'}
			</button>
		</form>
		{#if wipeError}<p class="text-bad mt-2 text-sm">{wipeError}</p>{/if}
	{/if}
</section>

{#if !data.me.admin}
	<section class="card p-4">
		<h3 class="text-bad flex items-center gap-2 font-semibold"><Icon name="trash" size={16} /> Delete my account</h3>
		<p class="mt-1 text-sm text-muted">Deletes everything of yours and the account itself. This cannot be undone.</p>
		<form onsubmit={(e) => wipe(e, '?/deleteAccount')} class="mt-2 flex gap-2">
			<input bind:value={confirmText} placeholder="Type DELETE" autocomplete="off" class="field-sm flex-1" aria-label="Type DELETE to confirm" />
			<button class="btn-ghost btn-sm text-bad" disabled={confirmText.trim() !== 'DELETE' || wipeState === 'working'}>{wipeState === 'working' ? 'Deleting…' : 'Delete account'}</button>
		</form>
	</section>
{/if}

<p class="text-center text-xs text-muted"><a href="/privacy" class="text-p1 font-medium">Privacy</a></p>

<form method="POST" action="/logout" use:enhance>
	<button class="btn-ghost w-full gap-2"><Icon name="lock" size={18} /> Sign out</button>
</form>
<form method="POST" action="?/signOutEverywhere" use:enhance>
	<button class="btn-ghost w-full gap-2 text-sm text-muted">Sign out on every device</button>
</form>
</div>
