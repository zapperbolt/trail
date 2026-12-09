// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Locals {
			authed: boolean;
			user: { id: number; email: string; admin: boolean } | null;
		}
		interface Platform {
			env: {
				/** Signed in: this person's database. Signed out: the directory. Set by withDatabase. */
				DB: D1Database;
				/** One person's view of the shared database. Set by withDatabase. */
				DB_FOR: (userId: number) => D1Database;
				/** The Neon connection string (a secret). */
				DATABASE_URL?: string;
				/** How many accounts and invites there can be at once. */
				MAX_USERS?: string;
				RAW: KVNamespace;
				/** The directory of accounts; set once signed in. */
				CONTROL: D1Database;
				CONTROL_KV: KVNamespace;
				AI: Ai;
				BACKUPS?: R2Bucket;
				INBOX_ADDRESS: string;
				OWNER_EMAIL?: string;
				SESSION_SECRET: string;
				/** The iOS app allowed to use this site's passkeys, as "TEAMID.bundle.id". */
				APPLE_APP_ID?: string;
				/** The Android app's package name, and the SHA-256 of the key it is signed with (hex). */
				ANDROID_PACKAGE?: string;
				ANDROID_CERT_SHA256?: string;
				PASSCODE: string;
				/** Sends an email from the app's own domain. Added by worker/index.ts. */
				SEND_MAIL?: (mail: { to: string; subject: string; text: string }) => Promise<void>;
				[binding: string]: unknown;
			};
			ctx: ExecutionContext;
		}
	}
}

export {};
