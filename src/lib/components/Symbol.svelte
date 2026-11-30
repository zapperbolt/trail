<script lang="ts">
	// The symbol from the brand kit: a dotted path ending in the blue dot. Used on its own
	// (empty and loading states), never beside the wordmark.
	let { class: cls = '' }: { class?: string } = $props();
</script>

<svg xmlns="http://www.w3.org/2000/svg" viewBox="8.8 16 81.2 75.2" aria-hidden="true" class={cls}>
	<g fill="currentColor">
		<circle cx="16" cy="84" r="3.2" fill-opacity="0.35" />
		<circle cx="24" cy="72" r="3.8" fill-opacity="0.5" />
		<circle cx="34" cy="61" r="4.4" fill-opacity="0.65" />
		<circle cx="46" cy="51" r="5" fill-opacity="0.8" />
		<circle cx="59" cy="42" r="5.6" fill-opacity="0.95" />
	</g>
	<circle cx="76" cy="30" r="10" class="brand-dot" />
</svg>
