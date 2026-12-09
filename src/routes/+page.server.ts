import { homeData } from '$lib/server/home';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url, platform }) => homeData(platform!.env, url.searchParams.get('m'));
