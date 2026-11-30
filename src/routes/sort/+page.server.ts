import { redirect } from '@sveltejs/kit';

// Sorting moved into To check.
export const load = () => {
	throw redirect(308, '/review#sort');
};
