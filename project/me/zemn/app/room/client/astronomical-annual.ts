import { Body, Equator, Observer } from 'astronomy-engine';
import { boundFormat, type BookSpread } from './book-layout.js';
import { directorySpreads, indexedCabinetBook, titleLeaf } from './book-matter.js';

// A reconstructed run of the observatory's ephemerides. Use the same sky
// model as the telescope, with a fixed station so old volumes stay valid.
const farway = new Observer(50.75, -3.15, 0);
const bodies = [Body.Sun, Body.Moon, Body.Mercury, Body.Venus, Body.Mars, Body.Jupiter, Body.Saturn];
const day = 86400000;

export function astronomicalAnnual(year: number) {
	const start = Date.UTC(year, 0);
	const days = (Date.UTC(year + 1, 0) - start) / day;
	const title = 'Ephemeris · ' + year;
	// Size the binding from the calendar. Compute coordinates only on reading.
	function opening(index: number): BookSpread {
		const date = new Date(start + index * day);
		let lines: string[][] | undefined;
		return {
			label: date.toISOString().slice(0, 10),
			rightLabel: 'Farway · Devon',
			get pages() {
				return lines ??= [0, 12].map(hour => {
					const when = new Date(date.getTime() + hour * day / 24);
					return [
						(hour ? 'Noon' : 'Midnight') + ' · UT',
						'Right ascension & declination', '',
						...bodies.map(body => {
							const { ra, dec } = Equator(body, when, farway, true, true);
							return body + '   ' + ra.toFixed(3) + ' h    ' + dec.toFixed(2) + '°';
						}),
					];
				});
			},
		};
	}
	const pages = 2 * (days + directorySpreads(12) + 3);
	let matter: BookSpread[] | undefined;
	return {
		id: 'ephemeris-' + year, title, year: String(year), letter: false,
		pages, ...boundFormat(pages, 'hardcover'),
		get spreads() {
			if (matter) return matter;
			const months = Array.from({ length: 12 }, (_, month) => ({
				label: new Date(Date.UTC(year, month)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' }),
				spread: (Date.UTC(year, month) - start) / day,
			}));
			return matter = indexedCabinetBook(titleLeaf(title, 'Farway Observatory', 'Apparent places of date'),
				'Months', Array.from({ length: days }, (_, i) => opening(i)), months);
		},
	};
}
