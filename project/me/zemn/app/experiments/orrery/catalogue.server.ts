import {
	Bio,
	type Event,
	eventHasStarted,
} from '#root/project/me/zemn/bio/bio.js';

import { readManuscript } from './manuscript.server.js';
import type { CatalogueEntry } from '#root/project/me/zemn/app/experiments/orrery/client/entry.js';

const month = new Intl.DateTimeFormat('en-GB', {
	month: 'long',
	timeZone: 'UTC',
});

export async function catalogue(now: Date) {
	const events: readonly Event[] = Bio.timeline;
	const published = events.filter(event => eventHasStarted(event, now))
		.sort((a,b)=>b.date.getTime()-a.date.getTime());
	const currentRole = published.find(event=>event.employer && !(event.until instanceof Date && event.until <= now));
	const profile = {
		author: [Bio.who.firstName.text, Bio.who.lastName.text].join(' '),
		host: Bio.officialWebsite.host,
		email: Bio.email[0],
		role: currentRole?.title.text ?? '',
		skills: Bio.skills.slice(0,3).map(skill=>skill.text).join(' · '),
	};
	const entries: CatalogueEntry[] = await Promise.all(
		published.map(async event => {
				const href =
					event.url instanceof URL
						? event.url.href
						: event.url?.value;

				return {
					id: event.id,
					title: event.title.text,
					description: event.description?.text ?? '',
					href,
					month: month.format(event.date),
					year: String(event.date.getUTCFullYear()),
					manuscript: event.manuscript
						? await readManuscript(event.manuscript)
						: null,
				};
			})
	);
	return {entries, profile};
}
