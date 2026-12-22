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

function tileWeight(words: number, median: number) {
	// A median-length entry starts at the base width. Longer ones approach twice that.
	const share = words === 0 ? 0 : (2 * words) / (words + median);
	return Math.max(0.65, share);
}

export function layoutJournalTimeline(entries: readonly TimelineEntry[]) {
	const dated = entries.map(entry => ({
		entry,
		date: journalEntryDate(entry).toPlainDate(),
	}));
	const months = Map.groupBy(dated, item =>
		item.date.toPlainYearMonth().toString()
	);
	return Array.from(months, ([month, days]) => {
		const median = medianWordCount(days);
		return {
			month,
			items: days.map(day => ({
				...day,
				weight: tileWeight(day.entry.wordCount, median),
			})),
		};
	});
}
