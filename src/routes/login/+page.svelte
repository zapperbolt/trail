<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { b64url } from '$lib/b64url';
	import Wordmark from '$lib/components/Wordmark.svelte';
	let { data, form } = $props();

	let canPasskey = $state(false);
	let busy = $state(false);
	let passkeyError = $state('');
	let usePasscode = $state(false);

	// Which form is waiting on the server, so its button can say so.
	let waiting = $state('');
	const track = (name: string) => () => {
		waiting = name;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			waiting = '';
		};
	};
	const passcodeMode = $derived(usePasscode || !!(form as { usePasscode?: boolean } | null)?.usePasscode);
	onMount(() => {
		canPasskey = data.hasPasskey && !!window.PublicKeyCredential;
	});

	async function unlock() {
		passkeyError = '';
		busy = true;
		try {
			const o = (await (await fetch('/login/passkey')).json()) as { challenge: string; rpId: string; ids: string[] };
			const cred = (await navigator.credentials.get({
				publicKey: {
					challenge: b64url.decode(o.challenge),
					rpId: o.rpId,
					allowCredentials: o.ids.map((id) => ({ type: 'public-key' as const, id: b64url.decode(id) })),
					userVerification: 'required',
					timeout: 60_000
				}
			})) as PublicKeyCredential | null;
			if (!cred) return;
			const r = cred.response as AuthenticatorAssertionResponse;
			const res = await fetch('/login/passkey', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					id: cred.id,
					clientDataJSON: b64url.encode(r.clientDataJSON),
					authenticatorData: b64url.encode(r.authenticatorData),
					signature: b64url.encode(r.signature)
				})
			});
			if (res.ok) location.href = '/';
			else passkeyError = res.status === 429 ? 'Too many attempts. Try again in 15 minutes.' : 'That did not work. Use your passcode.';
		} catch {
			// Cancelled or not available on this device: the passcode is right there.
		} finally {
			busy = false;
		}
	}
</script>

<div class="mx-auto flex min-h-[85dvh] max-w-sm flex-col justify-center">
	<h1 class="flex justify-center"><Wordmark class="h-20 w-auto" /></h1>
	<p class="mt-3 text-center text-sm text-muted">Where'd it go?</p>
	<div class="card mt-8 space-y-4 p-5">
		{#if canPasskey}
			<button type="button" class="btn w-full" onclick={unlock} disabled={busy}>Unlock with Face ID or fingerprint</button>
			{#if passkeyError}<p class="text-bad text-sm" role="alert">{passkeyError}</p>{/if}
		{/if}
		{#if passcodeMode}
			<form method="POST" action="?/passcode" use:enhance={track('passcode')} class="space-y-4">
				<label class="block text-sm font-medium">
					Passcode
					<input name="passcode" type="password" inputmode="numeric" autocomplete="current-password" required class="field" />
				</label>
				<button class="btn-ghost w-full" disabled={!!waiting}>{waiting === 'passcode' ? 'Unlocking…' : 'Unlock'}</button>
			</form>
		{:else if form?.sent}
			<form method="POST" action="?/verify" use:enhance={track('verify')} class="space-y-4">
				<input type="hidden" name="email" value={form.email} />
				<label class="block text-sm font-medium">
					Code
					<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required class="field text-center text-lg tracking-widest" />
				</label>
				<p class="text-xs text-muted">If {form.email} has an account or an invite, a 6-digit code is on its way. It works for 10 minutes.</p>
				<p class="text-xs text-muted">Nothing after a minute? Check spam. If you are new, whoever runs this Trail has to invite this exact address first, under Settings, People.</p>
				<button class="{canPasskey ? 'btn-ghost' : 'btn'} w-full" disabled={!!waiting}>{waiting === 'verify' ? 'Signing in…' : 'Sign in'}</button>
			</form>
			<form method="POST" action="?/code" use:enhance={track('again')}>
				<input type="hidden" name="email" value={form.email} />
				<button class="text-p1 w-full text-sm font-medium" disabled={!!waiting}>{waiting === 'again' ? 'Sending…' : 'Send a new code'}</button>
			</form>
		{:else}
			<form method="POST" action="?/code" use:enhance={track('code')} class="space-y-4">
				<label class="block text-sm font-medium">
					Email
					<input name="email" type="email" autocomplete="email" autocapitalize="off" value={form?.email ?? ''} required class="field" />
				</label>
				<button class="{canPasskey ? 'btn-ghost' : 'btn'} w-full" disabled={!!waiting}>{waiting === 'code' ? 'Sending your code…' : 'Email me a code'}</button>
			</form>
		{/if}
		{#if form?.error}<p class="text-bad text-sm" role="alert">{form.error}</p>{/if}
		{#if !passcodeMode}
			<button type="button" class="w-full text-center text-xs text-muted" onclick={() => (usePasscode = true)}>Use the setup passcode</button>
		{/if}
	</div>
	<p class="mt-4 text-center text-xs text-muted"><a href="/privacy" class="text-p1 font-medium">Privacy</a></p>
</div>
