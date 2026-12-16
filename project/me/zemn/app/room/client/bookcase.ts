import { letterFrontBoard } from './book-binding.js';
import { journalVolumes } from './journal-volume.js';
import { allocateCupboards, cupboardCapacity, type CabinetVolume } from './cupboard-layout.js';
import { fitRegisterCabinet, type RegisterAccess } from './register-cabinet.js';
import { furnitureCatalogue } from './furniture-catalogue.js';
import { annualMatter, titleLeaf } from './book-matter.js';
import { buildCampaignStacks, campaignBay, reachableBays } from './bookcase-joinery.js';
import { contactMaterial, soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { CatalogueEntry } from './entry.js';
import { wrap, edition, paginate, minSpine, spineMargin } from './book-layout.js';

export function buildBookcase(
	workshop: SceneWorkshop,
	archive: CatalogueEntry[],
	years: string[],
	author: string,
	targets: T.Object3D[],
	renderer: T.WebGLRenderer,
	access: RegisterAccess
) {
	const {
		cloth,
		bindingColours: bindings,
		mat,
		timber,
		trim,
		paper,
		brass,
		cube,
		box,
		mesh,
		surface,
	} = workshop;
	const finishBookcase = workshop.furniture.begin('bookcase');
	const measure = document.createElement('canvas').getContext('2d');
	if (!measure) throw new Error('Canvas 2D is unavailable');
	const books = years.flatMap(year => {
		const entries = archive.filter(entry => entry.year === year);
		measure.font = '35px Georgia';
		const sectionsByEntry = entries.map(e => {
			const lines = wrap(measure, e.description || e.title, 643),
				sections = [];
			for (let j = 0; j < lines.length; j += 14)
				sections.push({
					label: e.dateLabel,
					pages: [
						wrap(measure, e.title, 643),
						lines.slice(j, j + 14),
					],
				});
			return {
				title: e.title,
				detail: [e.dateLabel, e.publisher].filter(Boolean).join(' · '),
				subjects: e.subjects,
				spreads: sections,
			};
		});
		const spreads = sectionsByEntry.flatMap(e => e.spreads);
		const pages = spreads.reduce(
			(sum, spread) => sum + spread.pages.length,
			0
		);
		const kind =
			pages <= 4 ? 'leaflet' : pages <= 12 ? 'pamphlet' : 'annual';
		const annual = {
			...edition(
				`annual/${year}`,
				kind === 'annual'
					? annualMatter(
							sectionsByEntry,
							titleLeaf(
								workshop.text('Annual record'),
								author,
								year + ' · ' + workshop.text('Compiled by')
							),
							workshop.text('Contents'),
							workshop.text('Index'),
							workshop.languages
						)
					: spreads,
				kind === 'annual' ? 'hardcover' : kind
			),
			kind,
			year,
			title: '',
			letter: false,
		};
		const articles = entries.flatMap(({ id, title, manuscript }) => {
			if (!manuscript) return [];
			const printed = paginate(measure, title, manuscript.paragraphs);
			if (!printed.length) return [];
			return [
				{
					...edition(
						id,
						manuscript.letter
							? printed
							: [titleLeaf(title, author), ...printed],
						'pamphlet'
					),
					kind: 'article',
					year,
					title,
					letter: manuscript.letter,
				},
			];
		});
		return [annual, ...articles];
	});
	books.unshift(furnitureCatalogue(workshop.furniture.subjects, measure, renderer, workshop.languages));
	// Oversize hardbacks lie spine-out in piles. Reserve the actual width of each
	// pile and fill it vertically before taking another length of shelf.
	const rows: { bookIndex: number; offset: number; lift: number; flat: boolean }[][] = [[]];
	// Keep folios together so a single low pile can hold several years.
	books.sort((a, b) => Number(b.height > campaignBay.height) - Number(a.height > campaignBay.height));
	let used = 0, pileHeight = 0, pileWidth = 0, offset = 0;
	for (const [bookIndex, ed] of books.entries()) {
		const flat = ed.height > campaignBay.height;
		const width = flat ? ed.height : ed.depth < minSpine ? ed.width : ed.depth;
		const stack = flat && pileHeight > 0 && width <= pileWidth && pileHeight + ed.depth <= campaignBay.height;
		if (!stack) {
			const footprint = width + (ed.depth < minSpine ? 0.014 : 0.007);
			if (used + footprint > campaignBay.width - 0.012) {
				rows.push([]);
				used = 0;
			}
			pileHeight = 0;
			pileWidth = width;
			offset = used;
			used += footprint;
		}
		const row = rows[rows.length - 1]!;
		row.push({ bookIndex, offset, lift: pileHeight, flat });
		pileHeight = flat ? pileHeight + ed.depth : 0;
	}
	const registers: CabinetVolume[] = ['Appointments', 'Key register'];
	const places = (reachableBays - rows.length) * cupboardCapacity(campaignBay.width);
	const journals = access.journal ? journalVolumes(access.journal, places - registers.length) : [];
	const cupboards = allocateCupboards([...registers, ...journals], campaignBay.width);
	const { bays, bookcaseBounds } = buildCampaignStacks(workshop, rows.length + cupboards.length);
	// Give the locked cupboards and piles of folios the easiest sightline.
	// Upright covers remain legible on the shelves above and below them.
	bays.sort((a, b) => Math.abs(a.bottom - 1.15) - Math.abs(b.bottom - 1.15));
	const reserved = bays.splice(0, cupboards.length);
	const cabinets = cupboards.map((volumes, i) => {
		const bay = reserved[i]!;
		return fitRegisterCabinet(workshop, targets, access, bay.x, bay.bottom,
			bay.front - 0.016, campaignBay.width, campaignBay.height, volumes);
	});
	finishBookcase();
	for (const [rowIndex, row] of rows.entries()) {
		const bay = bays[rowIndex]!;
		const base = bay.bottom;
		const left = bay.x - campaignBay.width / 2 + 0.006;
		for (const [index, { bookIndex, offset, lift, flat }] of row.entries()) {
			const ed = books[bookIndex]!;
			const faceOut = !flat && ed.depth < minSpine;
			const width = faceOut ? ed.width : ed.depth;
			const depth = faceOut ? ed.depth : ed.width;
			const x = left + offset + (flat ? ed.height : width) / 2;
			if (!faceOut && !flat) {
				const previous = row[index - 1],
					next = row[index + 1];
				if (!previous || books[previous.bookIndex]!.depth < minSpine)
					box(
						brass,
						x - width / 2 - 0.001,
						base + 0.08,
						bay.front - 0.09,
						0.002,
						0.16,
						0.14
					);
				if (!next || books[next.bookIndex]!.depth < minSpine)
					box(
						brass,
						x + width / 2 + 0.001,
						base + 0.08,
						bay.front - 0.09,
						0.002,
						0.16,
						0.14
					);
			}

			const tilt = faceOut ? -0.14 : 0;
			const frontZ = bay.front - 0.014;
			const z =
				frontZ -
				(depth * Math.cos(tilt)) / 2 +
				(ed.height * Math.sin(tilt)) / 2;
			const y = flat ? base + lift + width / 2 :
				base +
				(ed.height * Math.cos(tilt)) / 2 -
				(depth * Math.sin(tilt)) / 2;
			if (faceOut) {
				// A narrow inclined back and a retaining lip support just this issue.
				box(
					timber,
					x,
					y + 0.006 * Math.sin(tilt),
					z - (depth / 2 + 0.006) * Math.cos(tilt),
					width * 0.88,
					ed.height * 0.92,
					0.012,
					tilt
				);
				box(trim, x, base + 0.003, frontZ + 0.003, width, 0.006, 0.006);
			}
			const binding = mesh(
				cube,
				ed.kind === 'leaflet'
					? paper
					: cloth[bookIndex % cloth.length]!,
				x,
				y,
				z
			);
			binding.rotation.set(tilt, 0, flat ? Math.PI / 2 : 0);
			binding.scale.set(width, ed.height, depth);

			// Paint at a constant physical scale so a narrow spine never squeezes its type.
			const pixelsPerMetre = faceOut ? 1800 : 4096;
			const texture = surface(
				Math.ceil(width * pixelsPerMetre),
				Math.ceil(ed.height * pixelsPerMetre),
				(c, w, h) => {
					const lightPaper =
						ed.kind === 'leaflet' || ed.kind === 'pamphlet';
					c.fillStyle = lightPaper
						? ed.kind === 'leaflet'
							? '#e6dbbb'
							: '#879685'
						: bindings[bookIndex % bindings.length]!;
					c.fillRect(0, 0, w, h);
					c.fillStyle = lightPaper ? '#494638' : '#e4cea0';
					c.translate(w / 2, h / 2);
					c.textAlign = 'center';
					c.textBaseline = 'middle';
					if (faceOut && ed.title) {
						c.font = 'italic 34px Georgia';
						const lines = wrap(c, ed.title, w * 0.84);
						lines.forEach((line, j) =>
							c.fillText(
								line,
								0,
								(j - (lines.length - 1) / 2) * 40
							)
						);
						c.font = '19px Georgia';
						c.fillText(ed.year, 0, h * 0.32);
					} else if (faceOut) {
						c.font = 'small-caps 22px Georgia';
						c.fillText(
							workshop.text('Annual record'),
							0,
							-h * 0.19
						);
						c.font = 'bold 54px Georgia';
						c.fillText(ed.year, 0, -h * 0.06);
						c.font = '19px Georgia';
						c.fillText(
							ed.pages + workshop.text(' pp.'),
							0,
							h * 0.08
						);
					} else {
						c.rotate(Math.PI / 2);
						c.font =
							'bold ' +
							Math.min(0.012, width - 2 * spineMargin) *
								pixelsPerMetre +
							'px Georgia';
						c.fillText(
							ed.title ||
								workshop.text('Annual record') +
									'  ·  ' +
									ed.year,
							0,
							0,
							h * 0.8
						);
					}
				}
			).texture;
			const label = new T.Mesh(
				new T.PlaneGeometry(1, 1),
				soundsLike(
					mat(0xffffff, { map: texture }),
					contactMaterial(binding.material)
				)
			);
			label.position.z = 0.5 + 0.0001 / depth;
			binding.add(label);
			Object.assign(binding.userData, {
				shelved: true,
				year: ed.title ? undefined : ed.year,
				title: ed.title,
				letter: ed.letter,
				body: binding,
				spineOut: !faceOut,
				edition: ed,
			});
			if (!faceOut) binding.userData.coverMaterial = letterFrontBoard(workshop, binding,
				ed.title || workshop.text('Annual record') + ' · ' + ed.year);
			targets.push(binding);
		}
	}
	return { bookcaseBounds, advance(dt: number) { for (const cabinet of cabinets) cabinet(dt); } };
}
