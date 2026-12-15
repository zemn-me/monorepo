import { catalogue } from './catalogue.server.js';

export async function loader() {
	return Response.json(await catalogue(new Date()));
}
