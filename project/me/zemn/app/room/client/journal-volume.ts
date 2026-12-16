import { leafCaliper } from './book-layout.js';
import { Temporal } from 'temporal-polyfill';

export interface JournalVolume {
	days: string[];
	pages: number;
	zone: string;
	owner: string;
}

export interface JournalInventory {
	counts: Record<string, number>;
	zone: string;
	owner: string;
}

const coverThickness = 0.005;
export function journalDepth(pages: number) {
	return coverThickness + (Math.ceil(pages / 2) + 2) * leafCaliper;
}

// Aim for a hand-sized binding with a 12 mm text block inside the two boards.
const minimumPages = 2 * Math.ceil(0.012 / leafCaliper);

export function journalVolumes({ counts, zone, owner }: JournalInventory, available: number) {
	const total = Object.values(counts).reduce((sum, pages) => sum + pages, 0);
	const minimum = Math.max(minimumPages, Math.ceil(total / Math.max(1, available)));
	const volumes: JournalVolume[] = [];
	let current: JournalVolume = { days: [], pages: 0, zone, owner };
	for (const [date, pages] of Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))) {
		if (pages <= 0) continue;
		const noon = Temporal.PlainDate.from(date).toZonedDateTime({ timeZone: zone, plainTime: '12:00' });
		current.days.push(noon.toInstant().toString());
		current.pages += pages;
		if (current.pages >= minimum) {
			volumes.push(current);
			current = { days: [], pages: 0, zone, owner };
		}
	}
	if (current.days.length) {
		const previous = volumes.at(-1);
		if (!previous) volumes.push(current);
		else {
			previous.days.push(...current.days);
			previous.pages += current.pages;
		}
	}
	return volumes;
}
