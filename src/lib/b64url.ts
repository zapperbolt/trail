// Base64url, as WebAuthn uses for ids, challenges and signatures. Safe on the server and in the browser.
export const b64url = {
	encode(bytes: ArrayBuffer | Uint8Array): string {
		const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
		let s = '';
		for (const x of b) s += String.fromCharCode(x);
		return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
	},
	decode(text: string): Uint8Array<ArrayBuffer> {
		const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
		const out = new Uint8Array(new ArrayBuffer(s.length));
		for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
		return out;
	}
};
