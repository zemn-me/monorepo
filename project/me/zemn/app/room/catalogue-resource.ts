import { catalogue } from './catalogue.server.js';

export async function loader({ request }: { request: Request }) {
	const tags = new URL(request.url).searchParams.getAll('lang');
	let languages: string[];
	try {
		languages = Intl.getCanonicalLocales(tags);
	} catch {
		return new Response(null, { status: 400 });
	}
	return Response.json(await catalogue(new Date(), languages));
}
