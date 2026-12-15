import { redirect, type LoaderFunctionArgs } from 'react-router';
import { catalogue } from './catalogue.server.js';

export async function loader({ request }: LoaderFunctionArgs) {
	if (new URL(request.url).searchParams.has('catalogue'))
		return Response.json(await catalogue(new Date()));
	return redirect('/#room');
}
