<script lang="ts" module>
	// Stroke icons in the Tabler style (24px grid). Path data adapted from
	// Tabler Icons and Feather, both MIT licensed.
	export const ICONS = {
		home: 'M5 12h-2l9-9l9 9h-2 M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7 M9 21v-6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6',
		list: 'M9 6h11 M9 12h11 M9 18h11 M5 6v.01 M5 12v.01 M5 18v.01',
		plus: 'M12 5v14 M5 12h14',
		calendar: 'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2z M16 3v4 M8 3v4 M4 11h16',
		settings:
			'M12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33a1.65 1.65 0 0 0-1 1.51v.17a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82a1.65 1.65 0 0 0-1.51-1h-.17a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51v-.17a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1h.17a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
		food: 'M4 3h8l-1 9h-6z M7 18h2v3h-2z M20 3v12h-5c-.02-3.68.18-7.41 5-12z M20 15v6h-1v-3 M8 12v6',
		cart: 'M4 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M15 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M17 17h-11v-14h-2 M6 5l14 1l-1 7h-13',
		car: 'M5 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M15 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M5 17h-2v-6l2-5h9l4 5h1a2 2 0 0 1 2 2v4h-2m-4 0h-6m-6-6h15m-6 0v-5',
		bag: 'M6.33 8h11.34a2 2 0 0 1 1.98 2.3l-1.26 8.16a3 3 0 0 1-2.97 2.54h-6.84a3 3 0 0 1-2.97-2.54l-1.26-8.16a2 2 0 0 1 1.98-2.3z M9 11v-5a3 3 0 0 1 6 0v5',
		bolt: 'M13 3v7h6l-8 11v-7h-6l8-11',
		film: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2z M8 4v16 M16 4v16 M4 8h4 M4 16h4 M4 12h16 M16 8h4 M16 16h4',
		heart: 'M19.5 12.57l-7.5 7.43l-7.5-7.43a5 5 0 1 1 7.5-6.57a5 5 0 1 1 7.5 6.57',
		briefcase: 'M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-14a2 2 0 0 1-2-2z M8 7v-2a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2 M12 12v.01 M3 13a20 20 0 0 0 18 0',
		in: 'M17 7l-10 10 M16 17h-9v-9',
		out: 'M7 17l10-10 M8 7h9v9',
		refund: 'M5 21v-16a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-3-2l-2 2l-2-2l-2 2l-2-2l-3 2 M15 14v-2a2 2 0 0 0-2-2h-4l2-2m0 4l-2-2',
		transfer: 'M7 10h14l-4-4 M17 14h-14l4 4',
		alert: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M12 8v4 M12 16h.01',
		right: 'M9 6l6 6l-6 6',
		left: 'M15 6l-6 6l6 6',
		check: 'M5 12l5 5l10-10',
		lock: 'M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2z M11 16a1 1 0 1 0 2 0a1 1 0 0 0-2 0 M8 11v-4a4 4 0 1 1 8 0v4',
		palette: 'M12 21a9 9 0 0 1 0-18c4.97 0 9 3.58 9 8c0 1.06-.47 2.08-1.32 2.83c-.84.75-1.99 1.17-3.18 1.17h-2.5a2 2 0 0 0-1 3.75a1.3 1.3 0 0 1-1 2.25 M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M11.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M15.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
		tag: 'M7.5 7.5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M3 6v5.17a2 2 0 0 0 .59 1.42l7.81 7.81a2.1 2.1 0 0 0 2.97 0l5.24-5.24a2.1 2.1 0 0 0 0-2.97l-7.82-7.82a2 2 0 0 0-1.41-.59h-5.38a3 3 0 0 0-3 3z',
		chart: 'M3 13a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z M15 9a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z M9 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z',
		target: 'M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0 M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0',
		search: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M21 21l-6-6',
		eye: 'M10 12a2 2 0 1 0 4 0a2 2 0 0 0-4 0 M21 12c-2.4 4-5.4 6-9 6c-3.6 0-6.6-2-9-6c2.4-4 5.4-6 9-6c3.6 0 6.6 2 9 6',
		eyeOff: 'M10.585 10.587a2 2 0 0 0 2.829 2.828 M16.681 16.673a8.717 8.717 0 0 1-4.681 1.327c-3.6 0-6.6-2-9-6c1.272-2.12 2.712-3.678 4.32-4.674m2.86-1.146a9.055 9.055 0 0 1 1.82-.18c3.6 0 6.6 2 9 6c-.666 1.11-1.379 2.067-2.138 2.87 M3 3l18 18',
		download: 'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2 M7 11l5 5l5-5 M12 4v12',
		trash: 'M4 7h16 M10 11v6 M14 11v6 M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12 M9 7v-3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3',
		repeat: 'M4 12v-3a3 3 0 0 1 3-3h13m-3-3l3 3l-3 3 M20 12v3a3 3 0 0 1-3 3h-13m3 3l-3-3l3-3',
		moon: 'M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1-8.313-12.454z',
		split: 'M21 17h-8l-3.5-5h-6.5 M21 7h-8l-3.495 5 M18 10l3-3l-3-3 M18 20l3-3l-3-3',
		x: 'M18 6l-12 12 M6 6l12 12',
		card: 'M3 8a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-12a3 3 0 0 1-3-3z M3 10h18 M7 15h.01 M11 15h2'
	} as const;
	export type IconName = keyof typeof ICONS;

	const BY_CATEGORY: Record<string, IconName> = {
		'Food & drink': 'food',
		Groceries: 'cart',
		Transport: 'car',
		Shopping: 'bag',
		'Bills & utilities': 'bolt',
		Entertainment: 'film',
		Health: 'heart',
		Salary: 'briefcase',
		'Transfers in': 'transfer',
		Refunds: 'refund'
	};

	export function iconFor(category: string | null, direction: string | null): IconName {
		if (category && BY_CATEGORY[category]) return BY_CATEGORY[category];
		if (direction === 'transfer') return 'transfer';
		if (direction === 'refund') return 'refund';
		if (direction === 'credit') return 'in';
		return 'out';
	}
</script>

<script lang="ts">
	let { name, size = 20, class: cls = '' }: { name: IconName; size?: number; class?: string } = $props();
</script>

<svg
	viewBox="0 0 24 24"
	width={size}
	height={size}
	fill="none"
	stroke="currentColor"
	stroke-width="1.8"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	class={cls}><path d={ICONS[name]} /></svg
>
