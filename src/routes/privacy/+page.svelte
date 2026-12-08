<script lang="ts">
	let { data } = $props();
</script>

<div class="mx-auto max-w-2xl">
	<h1 class="text-xl font-bold tracking-tight lg:text-2xl">Privacy</h1>
	<p class="mt-1 text-sm text-muted">What Trail keeps, where, and how to remove it. Plain words, not legal advice.</p>

	<div class="card mt-4 space-y-5 p-4 text-sm lg:p-6">
		<section>
			<h2 class="font-semibold">Who runs this</h2>
			<p class="mt-1 text-muted">
				This copy of Trail is run by the person who invited you, on their own Cloudflare and Neon accounts. It is not a company service. They are responsible for it, so ask them anything about your data.
			</p>
		</section>
		<section>
			<h2 class="font-semibold">What is kept</h2>
			<ul class="mt-1 list-disc space-y-1 pl-5 text-muted">
				<li>Your email address, to sign you in.</li>
				<li>The bank alert emails you forward, and the transactions read from them: amount, date, who was paid, and the last 4 digits of the account or card.</li>
				<li>Statements you upload are read and then discarded. Only the transactions you tick are kept.</li>
				<li>What you add yourself: categories, rules, budgets, goals, notes and balances.</li>
			</ul>
			<p class="mt-2 text-muted">Trail never signs in to your bank or to Gmail, never sees your bank password, and cannot move money.</p>
		</section>
		<section>
			<h2 class="font-semibold">Where it is kept</h2>
			<p class="mt-1 text-muted">
				In one database shared by everyone using this copy, on the host's Neon account, with original emails and backups on the host's Cloudflare account. The database keeps each person's rows apart, so other people using this copy cannot see yours. The host does not see it in the app, but as the account owner they have technical access to everything stored there, so only join a copy run by someone you trust.
			</p>
		</section>
		<section>
			<h2 class="font-semibold">Who else sees it</h2>
			<ul class="mt-1 list-disc space-y-1 pl-5 text-muted">
				<li>Cloudflare runs the app and stores original emails and backups. Neon stores the database. Both act as hosting providers.</li>
				<li>An alert in an unfamiliar layout is read once by an AI model that runs on the same Cloudflare account. "Guess categories" sends shop names only, never amounts.</li>
				<li>Nothing is sold, shared with advertisers or used for tracking. There are no analytics.</li>
			</ul>
		</section>
		<section>
			<h2 class="font-semibold">How long</h2>
			<ul class="mt-1 list-disc space-y-1 pl-5 text-muted">
				<li>An original bank email is deleted 90 days after you confirm its transaction.</li>
				<li>Transactions stay until you delete them.</li>
				<li>A weekly backup of your own data is kept, eight weeks back.</li>
			</ul>
		</section>
		<section>
			<h2 class="font-semibold">Your choices</h2>
			<ul class="mt-1 list-disc space-y-1 pl-5 text-muted">
				<li>Download everything as a spreadsheet or a full backup, in Settings.</li>
				<li>Delete your data, or your whole account, in Settings. It is removed straight away, backups included.</li>
				<li>Stop new data at any time by removing the forwarding filter in Gmail.</li>
				<li>Turn off the weekly summary and budget emails in Settings.</li>
			</ul>
		</section>
	</div>

	<p class="mt-4 text-center text-sm"><a href={data.authed ? '/settings' : '/login'} class="text-p1 font-medium">Back</a></p>
</div>
