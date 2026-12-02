import { Temporal } from 'temporal-polyfill';
import type { components } from '#root/project/me/zemn/api/api_client.gen.js';

type TimelineEntry = components['schemas']['JournalTimelineEntry'];

export function journalEntryDate(
	entry: Pick<TimelineEntry, 'recordedAt' | 'timeZone'>
): Temporal.ZonedDateTime {
	return Temporal.Instant.from(entry.recordedAt).toZonedDateTimeISO(
		entry.timeZone
	);
}

function medianWordCount(entries: readonly { entry: TimelineEntry }[]) {
	// Empty transcripts have no text to size and should not skew the baseline.
	const counts = entries
		.map(({ entry }) => entry.wordCount)
		.filter(count => count > 0)
		.sort((a, b) => a - b);
	if (!counts.length) return 0;
	const middle = Math.floor(counts.length / 2);
	return counts.length % 2
		? counts[middle]!
		: (counts[middle - 1]! + counts[middle]!) / 2;
}

function tileSize(words: number, median: number) {
	if (words === 0) return { rows: 13, wide: false };
	// Opposite proportional changes (half and double) get equal visual weight.
	const deviation = (words - median) / (words + median);
	const rows = Math.max(13, Math.min(40, Math.round(24 + 32 * deviation)));
	return { rows, wide: words >= 1.5 * median };
}

export function layoutJournalTimeline(entries: readonly TimelineEntry[]) {
	const dated = entries.map(entry => {
		const date = journalEntryDate(entry);
		return {
			entry,
			date,
			month: date.toPlainDate().toPlainYearMonth().toString(),
		};
	});
	const medians = new Map<string, number>();
	for (const [month, items] of Map.groupBy(dated, item => item.month)) {
		medians.set(month, medianWordCount(items));
	}

	// Travel across time zones can split a local month into several runs.
	// Keep chronological order while sharing its baseline across all runs.
	const groups: {
		month: string;
		items: {
			entry: TimelineEntry;
			date: Temporal.ZonedDateTime;
			rows: number;
			wide: boolean;
		}[];
	}[] = [];
	for (const { entry, date, month } of dated) {
		const item = {
			entry,
			date,
			...tileSize(entry.wordCount, medians.get(month)!),
		};
		const previous = groups.at(-1);
		if (previous?.month === month) previous.items.push(item);
		else groups.push({ month, items: [item] });
	}
	return groups;
}
