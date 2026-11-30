<script lang="ts">
	import '@fontsource-variable/instrument-sans/wght.css';
	import '@fontsource-variable/fraunces/full.css';
	import '../app.css';
	import { setContext } from 'svelte';
	import { enhance } from '$app/forms';
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import { navigating, page, updated } from '$app/state';
	import Icon, { type IconName } from '$lib/components/Icon.svelte';
	import Wordmark from '$lib/components/Wordmark.svelte';
	import { themeVars } from '$lib/themes';

	let { data, children } = $props();

	// When a new version has been deployed, turn the next tap into a full page
	// load so the home-screen app never keeps running stale code.
	beforeNavigate(({ willUnload, to }) => {
		if (updated.current && !willUnload && to?.url) location.href = to.url.href;
	});

	// The home-screen app stays open for days. Coming back to it after a while
	// re-reads everything, so colours and figures changed on another device show up.
	let hiddenAt = 0;
	function onVisibility() {
		if (document.hidden) hiddenAt = Date.now();
		else if (hiddenAt && Date.now() - hiddenAt > 15_000 && data.authed) invalidateAll();
	}

	// Live theme: Settings can preview a palette before saving it.
	// svelte-ignore state_referenced_locally
	const theme = $state({ p1: data.theme.p1, p2: data.theme.p2 });
	$effect(() => {
		theme.p1 = data.theme.p1;
		theme.p2 = data.theme.p2;
	});
	setContext('theme', theme);
	const vars = $derived(themeVars(theme.p1, theme.p2));

	// Mirror the mode onto <html> so the area behind the app matches it.
	$effect(() => {
		document.documentElement.dataset.mode = data.mode;
	});

	type Link = { href: string; label: string; icon: IconName };
	// Phone: four tabs around the + button. Insights and Budgets sit under More.
	const tabs: Link[] = [
		{ href: '/', label: 'Home', icon: 'home' },
		{ href: '/transactions', label: 'Activity', icon: 'list' },
		{ href: '/calendar', label: 'Calendar', icon: 'calendar' },
		{ href: '/settings', label: 'More', icon: 'settings' }
	];
	// Desktop: everything in the sidebar.
	const side: Link[] = [
		{ href: '/', label: 'Home', icon: 'home' },
		{ href: '/transactions', label: 'Activity', icon: 'list' },
		{ href: '/calendar', label: 'Calendar', icon: 'calendar' },
		{ href: '/insights', label: 'Insights', icon: 'chart' },
		{ href: '/budgets', label: 'Budgets', icon: 'target' },
		{ href: '/accounts', label: 'Accounts', icon: 'card' },
		{ href: '/subscriptions', label: 'Subscriptions', icon: 'repeat' },
		{ href: '/review', label: 'To check', icon: 'alert' },
		{ href: '/settings', label: 'Settings', icon: 'settings' }
	];
	// The month picked on one page carries over to the other pages that show a month,
	// until the month is moved back or one of them is opened with no month chosen.
	const MONTHLY = ['/', '/transactions', '/calendar', '/insights', '/budgets'];
	let month = $state<string | null>(null);
	$effect(() => {
		if (!MONTHLY.includes(page.url.pathname)) return;
		const m = page.url.searchParams.get('m');
		month = m && /^\d{4}-\d{2}$/.test(m) ? m : null;
	});
	const to = (href: string) => (month && MONTHLY.includes(href) ? `${href}?m=${month}` : href);

	const active = (href: string) => (href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href));
	// On a phone, the pages without their own tab light up More.
	const tabActive = (href: string) =>
		href === '/settings' ? ['/settings', '/insights', '/budgets', '/accounts', '/subscriptions', '/sort', '/import', '/review'].some((p) => page.url.pathname.startsWith(p)) : active(href);
</script>

<svelte:document onvisibilitychange={onVisibility} />

<svelte:head>
	<title>Trail</title>
	<meta name="theme-color" content="#f5f6f8" media="(prefers-color-scheme: light)" />
	<meta name="theme-color" content="#0f1114" media="(prefers-color-scheme: dark)" />
</svelte:head>

<div id="app" style={vars} data-mode={data.mode} class="min-h-dvh bg-page {data.hideAmounts ? 'hide-amounts' : ''}">
	<!-- A thin bar across the top while the next page is loading. -->
	{#if navigating.to}<div class="loading-bar" aria-hidden="true"></div>{/if}
	{#if data.authed}
		<!-- Desktop sidebar -->
		<aside class="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-line bg-card p-4 lg:flex">
			<a href="/" class="block px-2 pt-2 pb-1" aria-label="Trail, home">
				<Wordmark class="h-10 w-auto" />
			</a>
			<a href="/add" class="btn mt-5 gap-2 py-2.5 text-sm" style="background:var(--p2);color:var(--on-p2)">
				<Icon name="plus" size={18} /> Add
			</a>
			<nav class="mt-5 flex flex-col gap-0.5" aria-label="Main">
				{#each side as l (l.href)}
					<a href={to(l.href)} class="side-link {active(l.href) ? 'on' : ''}" aria-current={active(l.href) ? 'page' : undefined}>
						<Icon name={l.icon} size={19} />
						<span class="flex-1">{l.label}</span>
						{#if l.href === '/review' && data.reviewCount > 0}
							<span class="rounded-full px-2 py-0.5 text-xs font-semibold" style="background:var(--p2);color:var(--on-p2)">{data.reviewCount}</span>
						{/if}
					</a>
				{/each}
			</nav>
			<div class="mt-auto flex flex-col gap-0.5">
				<form method="POST" action="/settings?/toggleHide" use:enhance>
					<button class="side-link w-full">
						<Icon name={data.hideAmounts ? 'eye' : 'eyeOff'} size={19} />
						{data.hideAmounts ? 'Show amounts' : 'Hide amounts'}
					</button>
				</form>
				<form method="POST" action="/logout" use:enhance>
					<button class="side-link w-full"><Icon name="lock" size={19} /> Lock</button>
				</form>
			</div>
		</aside>
	{/if}

	<div class={data.authed ? 'lg:pl-60' : ''}>
		<main class="mx-auto max-w-lg px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-32 lg:max-w-6xl lg:px-10 lg:pt-8 lg:pb-16">
			{@render children()}
		</main>
	</div>

	{#if data.authed}
		<!-- Phone tab bar -->
		<nav class="fixed inset-x-0 bottom-0 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Main">
			<div class="mx-auto grid max-w-lg grid-cols-5 items-end">
				{#each tabs.slice(0, 2) as tab (tab.href)}
					{@render tabLink(tab)}
				{/each}
				<a href="/add" class="flex justify-center" aria-label="Add transaction">
					<span
						class="-mt-5 flex h-14 w-14 items-center justify-center rounded-full border-4 border-card shadow-md"
						style="background:var(--p2);color:var(--on-p2)"><Icon name="plus" size={24} /></span
					>
				</a>
				{#each tabs.slice(2) as tab (tab.href)}
					{@render tabLink(tab)}
				{/each}
			</div>
		</nav>
	{/if}
</div>

{#snippet tabLink(tab: Link)}
	<a
		href={to(tab.href)}
		class="relative flex flex-col items-center gap-0.5 py-2 text-[11px] {tabActive(tab.href) ? 'text-p1 font-semibold' : 'text-muted'}"
	>
		<Icon name={tab.icon} size={22} />
		{tab.label}
		{#if tab.href === '/' && data.reviewCount > 0}
			<span class="absolute top-1.5 right-[28%] h-2 w-2 rounded-full" style="background:var(--p2)"></span>
		{/if}
	</a>
{/snippet}
