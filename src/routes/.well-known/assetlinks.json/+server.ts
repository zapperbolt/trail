import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * Tells Android which app may use this site's passkeys (Digital Asset Links). Needs the app's
 * package name and the SHA-256 of the key it is signed with; with either unset, not found.
 */
export const GET: RequestHandler = ({ platform }) => {
	const pkg = platform?.env.ANDROID_PACKAGE?.trim();
	const prints = (platform?.env.ANDROID_CERT_SHA256 ?? '')
		.split(',')
		.map((p) => p.replace(/[:\s]/g, '').toUpperCase())
		.filter((p) => /^[0-9A-F]{64}$/.test(p))
		// As Google writes them: pairs of hex digits joined by colons.
		.map((p) => p.match(/../g)!.join(':'));
	if (!pkg || !/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(pkg) || prints.length === 0) throw error(404);
	return json(
		[
			{
				relation: ['delegate_permission/common.get_login_creds'],
				target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: prints }
			}
		],
		{ headers: { 'cache-control': 'public, max-age=3600' } }
	);
};
