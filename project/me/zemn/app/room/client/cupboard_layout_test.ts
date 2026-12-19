import * as T from 'three';
import { createSceneWorkshop } from './scene-workshop.js';
import { buildBookcase } from './bookcase.js';
import { expect, test } from '@jest/globals';
import { allocateCupboards, cabinetBinding } from './cupboard-layout.js';
import { edition, leafCaliper } from './book-layout.js';
import { journalSpreads, journalVolumes, type JournalInventory, type JournalVolume } from './journal-volume.js';

test('the shelf measurement matches both endpapers and every recording opening across New Year', () => {
	const entries = [
		{ id: 'a', revision: 'a-1', recordedAt: '2025-12-31T12:00:00Z', title: 'First', words: ['short'] },
		{ id: 'b', revision: 'b-1', recordedAt: '2026-01-02T12:00:00Z', title: 'Second', words: ['語'.repeat(15 * 28), '🎵'] },
	];
	const transcripts = entries.map(e => ({ ...e, paragraphs: [e.words.join(' ')] }));
	const recordings = entries.map(e => ({ ...e, wordRuns: e.id === 'a' ? [[5]] : [[-15 * 28], [-1]] }));
	const [book] = journalVolumes({ revision: 'shelf', recordings: recordings.reverse(), zone: 'UTC', owner: 'reader' });
	const spreads = journalSpreads(book!, transcripts, ['en-GB']);
	expect(spreads[1]!.pages[1]?.[0]).toBe('Journal · 1');
	expect(spreads[2]!.directory?.flat().map(row => row.targets)).toEqual([[3], [4]]);
	expect(spreads.slice(3, -1).map(s => s.label)).toEqual(['31 December 2025 · First', '2 January 2026 · Second', '2 January 2026 · Second']);
	expect(spreads[4]!.pages[0]).toEqual(Array(14).fill('語'.repeat(15)));
	expect(spreads.at(-2)!.pages).toEqual([['🎵'], []]);
	expect(book!.pages).toBe(14);
	expect(edition('voice', spreads, 'journal').pages).toBe(book!.pages);
	expect(cabinetBinding(book!).format.depth).toBeCloseTo(0.005 + 7 * leafCaliper, 8);
	expect(allocateCupboards(Array(100).fill(book), 0.484).length).toBeGreaterThan(1);
	expect(allocateCupboards([book!], 0.484)).toHaveLength(1);
});

test('a measured summary starts its own spread before the transcript', () => {
	const entry = { id: 'one', revision: 'r', recordedAt: '2026-01-01T12:00:00Z', title: 'Walk',
		paragraphs: ['Résumé 語', 'Original words'] };
	const [volume] = journalVolumes({ revision: 'shelf', zone: 'UTC', owner: 'reader',
		recordings: [{ ...entry, summaryWordRuns: [[6], [-1]], wordRuns: [[8], [5]] }] });
	const pages = journalSpreads(volume!, [entry], ['en-GB']);
	expect(pages[3]!.label).toBe('1 January 2026 · Walk · Summary');
	expect(pages[3]!.closingRule).toBe(true);
	expect(pages[4]!.closingRule).toBeUndefined();
	expect(pages[3]!.pages).toEqual([['Résumé 語'], []]);
	expect(pages[4]!.pages).toEqual([['Original words'], []]);
	expect(edition('one', pages, 'journal').pages).toBe(volume!.pages);
});

test('a long recording continues into the next volume without dropping or duplicating a word', () => {
	const words = Array.from({ length: 28 * 95 }, (_, i) => String(i).padStart(30, 'x'));
	const entry = { id: 'long', revision: 'long-1', recordedAt: '2026-01-01T00:00:00Z', title: '', paragraphs: [words.join(' ')] };
	const books = journalVolumes({ revision: 'shelf', recordings: [{ ...entry, wordRuns: words.map(w => [w.length]) }], zone: 'UTC', owner: 'reader' });
	expect(books.map(book => book.number)).toEqual([1, 2]);
	const read = books.flatMap(book => {
		const { firstCharacter, endCharacter } = book.recordings[0]!;
		const selected = words.slice(firstCharacter / 30, endCharacter / 30);
		expect(selected.length).toBeLessThan(words.length);
		return journalSpreads(book, [{ ...entry, paragraphs: [selected.join(' ')] }], ['en']).filter(s => !s.titleLeaf).flatMap(s => s.pages.flat());
	});
	expect(read).toEqual(words);
	const first = books[0]!;
	const prefix = words.slice(0, first.recordings[0]!.endCharacter / 30).join(' ');
	expect(() => journalSpreads(first, [{ ...entry, revision: 'edited', paragraphs: [prefix] }], ['en'])).toThrow();
});

test('shelf tabs exchange every tray within reach as the authorised collection grows during a visit', async () => {
	const scene = new T.Scene();
	const w = createSceneWorkshop(scene, new T.Texture(), new T.Texture(), new T.Texture());
	w.surface = (width, height) => ({ width, height, redraw() {}, texture: new T.CanvasTexture({} as HTMLCanvasElement) });
	const targets: T.Object3D[] = [];
	const measure = { measureText: (line: string) => ({ width: line.length * 18 }) } as CanvasRenderingContext2D;
	const profile = { author: 'A', role: '', host: '', skills: '', email: '', biography: [], links: [] };
	const archive = Array.from({ length: 110 }, (_, i) => ({
		id: String(i), date: '2026-01-01', dateLabel: 'January', year: '2026', title: 'Letter ' + i,
		description: '', manuscript: { letter: true, paragraphs: ['Hello'] },
	}));
	let journal: JournalInventory | undefined = { revision: 'empty', owner: 'reader', zone: 'UTC', recordings: [] };
	let readyRecordings: JournalInventory['recordings'] = [];
	let logs = true, staleInventory = false;
	const replacement = { id: 'replacement', revision: 'replacement-1', recordedAt: '2026-01-02T12:00:00Z', title: '', paragraphs: ['Current'] };
	const access = {
		get journal() { return journal; },
		visitor: () => 'reader', canReadJournal: () => true, logCredential: () => logs ? scene : undefined,
		zone: () => 'UTC',
		refreshJournal() {
			journal = { revision: 'shelf', owner: 'reader', zone: 'UTC', recordings: staleInventory ? [{ ...replacement, wordRuns: [[7]] }] : readyRecordings };
		},
		journalRange: async (volume: JournalVolume) => {
			const part = volume.recordings[0]!;
			if (part.id === replacement.id) return [replacement];
			return staleInventory ? [] : [{ ...part, title: 'Early recording', paragraphs: ['w'.repeat(part.endCharacter)] }];
		}, keyEvents: async () => ({ events: [] }), appointments: async () => [],
	};
	const shelves = buildBookcase(w, archive, profile, targets, {} as T.WebGLRenderer, measure, access);
	const [privateTab, publicTab] = targets.filter(t => t.name === 'Next shelf tray');
	expect(privateTab!.parent!.visible).toBe(false);
	const seen = new Set<string>();
	const first = targets.find(t => t.userData.letter)!.userData.title;
	for (let bank = 0; bank < archive.length; bank++) {
		for (const book of targets.filter(t => t.userData.letter)) {
			expect(book.position.y).toBeLessThan(1.85);
			seen.add(book.userData.title);
		}
		publicTab!.userData.useFitting();
		if (targets.some(t => t.userData.title === first)) break;
	}
	expect(seen.size).toBe(archive.length);

	const doors = [...new Set(targets.map(t => t.userData.toggleCabinet).filter(Boolean))];
	const keys = scene.getObjectsByProperty('name', 'Register cabinet key');
	keys[0]!.children[0]!.userData.pressSwitch();
	expect(doors[0]()).toBe(true);
	shelves.advance(1, () => {});
	const diary = targets.find(t => t.name === 'Appointment diary')!;
	expect(await diary.userData.openRegister()).toBe(true);
	const appointmentPages = diary.userData.edition;
	const recordings = Array.from({ length: 130 }, (_, i) => ({
		id: String(i), revision: String(i), recordedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
		wordRuns: [[30 * 28 * 92]],
	}));
	readyRecordings = recordings;
	shelves.advance(0, () => {});
	expect(privateTab!.parent!.visible).toBe(false);
	expect(doors[1]!()).toBe(false);
	keys[1]!.children[0]!.userData.pressSwitch();
	expect(doors[1]!()).toBe(true);
	shelves.advance(0, () => {});
	expect(privateTab!.parent!.visible).toBe(true);
	expect(targets).toContain(diary);
	expect(diary.userData.canRead()).toBe(true);
	expect(diary.userData.edition).toBe(appointmentPages);
	const cabinet = scene.getObjectByName('Register cabinet');
	shelves.advance(1, () => {});
	const [firstCabinet, secondCabinet] = scene.getObjectsByProperty('name', 'Register cabinet');
	const doorsAt = (cabinet: T.Object3D) => new T.Box3().setFromObject(cabinet, true);
	expect(doorsAt(firstCabinet!).intersectsBox(doorsAt(secondCabinet!))).toBe(false);
	const names = new Set<string>();
	for (let i = 0; i < recordings.length; i++) {
		const volumes = targets.filter(t => t.name.startsWith('Journal ·'));
		for (const book of volumes) {
			expect(book.position.y).toBeLessThan(1.85);
			expect(book.name).toMatch(/^Journal · \d+ · /);
			names.add(book.name);
		}
		privateTab!.userData.useFitting();
		if (i === 0) {
			const next = targets.find(t => t.name.startsWith('Journal ·'))!;
			expect(await next.userData.openRegister()).toBe(true);
			expect(next.userData.edition.spreads[3].label).toContain('Early recording');
			next.userData.closeRegister();
		}
		if (targets.some(t => t.name.startsWith('Journal · 1 ·'))) break;
	}
	expect(names.size).toBe(recordings.length);
	expect(scene.getObjectByName('Register cabinet')).toBe(cabinet);
	staleInventory = true;
	const stale = targets.find(t => t.name.startsWith('Journal ·'))!;
	expect(await stale.userData.openRegister()).toBe(false);
	expect(stale.userData.edition).toBeUndefined();
	shelves.advance(0, () => {});
	expect(targets).not.toContain(stale);
	const current = targets.find(t => t.name.startsWith('Journal ·'))!;
	expect(await current.userData.openRegister()).toBe(true);
	expect(current.userData.edition.spreads[3].pages[0]).toEqual(['Current']);
	const pages = current.userData.edition;
	journal = { revision: 'shelf', owner: 'reader', zone: 'UTC', recordings: [
		{ ...replacement, wordRuns: [[7]] },
		{ id: 'later', revision: 'later-1', recordedAt: '2026-03-01T12:00:00Z', wordRuns: [[30 * 28 * 92]] },
	] };
	shelves.advance(0, () => {});
	expect(targets).toContain(current);
	expect(current.userData.edition).toBe(pages);
	const neighbor = targets.find(t => t.name.startsWith('Journal · 2 ·'));
	expect(neighbor).toBeDefined();
	journal = { ...journal, recordings: journal.recordings.slice(0, 1) };
	shelves.advance(0, () => {});
	expect(targets).not.toContain(neighbor);
	expect(targets).toContain(current);
	logs = false;
	shelves.advance(0, () => {});
	expect(current.userData.canRead()).toBe(true);
	expect(current.userData.edition.spreads[3].pages[0]).toEqual(['Current']);
	expect(current.children.every(face => face.receiveShadow)).toBe(true);
	journal = { ...journal, recordings: journal.recordings.map(r =>
		r.id === replacement.id ? { ...r, recordedAt: '2026-01-03T12:00:00Z' } : r) };
	shelves.advance(0, () => {});
	expect(current.userData.canRead()).toBe(false);
	expect(targets).not.toContain(current);
	journal = undefined;
	shelves.advance(0, () => {});
	expect(privateTab!.parent!.visible).toBe(false);
	expect(targets.some(t => t.name.startsWith('Journal ·'))).toBe(false);
});
