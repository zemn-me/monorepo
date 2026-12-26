import { Box3 } from 'three';
import type * as T from 'three';
import { bedsideKinds, bedsideLamp } from './bedside-lamps.js';
import { edition, type BookSpread, wrap } from './book-layout.js';
import { annualMatter, titleLeaf } from './book-matter.js';
import { noteFor } from './furniture-notes.js';
import { createPlatePrinter, type FurnitureSubject } from './furniture-plates.js';
import { inscriptionLanguage, roomText } from './language.js';

export function furnitureCatalogue(
	subjects: FurnitureSubject[],
	measure: CanvasRenderingContext2D,
	renderer: T.WebGLRenderer,
	languages: readonly string[]
) {
	const lang = inscriptionLanguage(languages) === 'zh' ? 1 : 0;
	const text = roomText(languages);
	const title = ['Furnishings of the Study', '书房陈设录'][lang]!;
	measure.font = '35px Georgia';
	const print = createPlatePrinter(renderer);
	const inventory = [...subjects, ...bedsideKinds.map(kind => {
		const model = bedsideLamp(kind);
		return {kind, model, bounds:new Box3().setFromObject(model)};
	})];
	const entries = inventory.map(subject => {
		const { title: name, provenance, use, reference, useReference, includes } = noteFor(subject.kind);
		const pieces = [subject, ...subjects.filter(piece => includes?.includes(piece.kind))];
		const spreads: BookSpread[] = [provenance, use].map((paragraph, i) => ({
			label: name[lang],
			reference: i === 0 ? reference : useReference,
			pages: [[], wrap(measure, paragraph[lang], 643)],
			plate: () => print(pieces, i === 1),
		}));
		return { title: name[lang], spreads };
	});
	const spreads = annualMatter(entries, titleLeaf(title, '', ['An illustrated inventory', '图录'][lang]),
		text('Contents'), text('Index'), languages);
	return {
		volume: { ...edition('furniture-catalogue', spreads, 'hardcover'), title, year: '', letter: false },
		// The screen carries individual illustrated offprints. Keep the plates
		// lazy and share the same captions and sources as the bound inventory.
		offprints: () => entries.map((entry,i) => ({
			...edition('study-plate-'+inventory[i]!.kind,[titleLeaf(entry.title,''),...entry.spreads],'pamphlet'),
			title: entry.title, year: '', letter: false,
		})),
	};
}
