import {
	Bio,
	type Event,
	eventHasStarted,
} from '#root/project/me/zemn/bio/bio.js';

import { readManuscript } from './manuscript.server.js';
import { correspondenceAddress, type CatalogueEntry } from '#root/project/me/zemn/app/room/client/entry.js';

import { inscriptionLanguage } from './client/language.js';
import {
	biography,
	biographyChinese,
	homepageLinks,
} from '#root/project/me/zemn/bio/homepage.js';
import { resolveText } from '#root/ts/react/lang/index.js';

export async function catalogue(now: Date, languages: readonly string[] = []) {
	const month = new Intl.DateTimeFormat(
		languages.length ? languages : 'en-GB',
		{ month: 'long', year: 'numeric', timeZone: 'UTC' }
	);
	const events: readonly Event[] = Bio.timeline;
	const published = events
		.filter(event => eventHasStarted(event, now))
		.sort((a, b) => b.date.getTime() - a.date.getTime());
	const currentRole = published.find(
		event =>
			event.employer &&
			!(event.until instanceof Date && event.until <= now)
	);
	const profile = {
		initials: Bio.who.fullName.text.split(/\s+/).map(part => part[0]).join(''),
		author: [Bio.who.firstName.text, Bio.who.lastName.text].join(' '),
		host: Bio.officialWebsite.host,
		biography: (inscriptionLanguage(languages) === 'zh'
			? biographyChinese
			: biography
		).map(paragraph =>
			paragraph
				.map(run => (typeof run === 'string' ? run : run.text))
				.join('')
		),
		links: homepageLinks.map(([caption, url]) => ({
			label: resolveText(caption, languages).text,
			href: url.href,
		})),

		email: correspondenceAddress(Bio.email),
		role: currentRole?.title.text ?? '',
		skills: Bio.skills
			.slice(0, 3)
			.map(skill => skill.text)
			.join(' · '),
	};
	const entries: CatalogueEntry[] = await Promise.all(
		published.map(async event => {
			const href =
				event.url instanceof URL ? event.url.href : event.url?.value;

			return {
				id: event.id,
				publisher: event.publisher?.text,
				subjects: [...(event.tags ?? []), event.employer, event.publisher].flatMap(term => term ? [term.text] : []),
				title: event.title.text,
				description: event.description?.text ?? '',
				href,
				date: event.date.toISOString(),
				dateLabel: month.format(event.date),
				year: String(event.date.getUTCFullYear()),
				manuscript: event.manuscript
					? await readManuscript(event.manuscript)
					: null,
			};
		})
	);
	return { entries, profile };
}
