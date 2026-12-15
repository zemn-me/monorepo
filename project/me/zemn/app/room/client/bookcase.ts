import { contactMaterial, soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { CatalogueEntry } from './entry.js';
import { wrap, edition, paginate } from './book-layout.js';

export function buildBookcase(
	workshop: SceneWorkshop,
	archive: CatalogueEntry[],
	targets: T.Object3D[]
) {
	const {
		cloth,
		bindingColours: bindings,
		mat,
		timber,
		dark,
		trim,
		paper,
		brass,
		cube,
		box,
		mesh,
		surface,
	} = workshop;
	const shelfX = 2.37,
		shelfZ = -2.97;
	const years = [...new Set(archive.map(entry => entry.year))];
	const measure = document.createElement('canvas').getContext('2d');
	if (!measure) throw new Error('Canvas 2D is unavailable');
	const annualWidth = 0.21,
		annualHeight = 0.297;
	const books = years.flatMap(year => {
		const entries = archive.filter(entry => entry.year === year);
		measure.font = '35px Georgia';
		const spreads = entries.flatMap(e => {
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
			return sections;
		});
		const pages = spreads.reduce(
			(sum, spread) => sum + spread.pages.length,
			0
		);
		const format =
			pages <= 4
				? {
						kind: 'leaflet',
						cover: 0.00016,
					}
				: pages <= 12
					? {
							kind: 'pamphlet',
							cover: 0.00055,
						}
					: {
							kind: 'annual',
							cover: 0.0024,
						};
		const annual = {
			...edition(spreads, format.cover),
			...format,
			year,
			title: '',
			letter: false,
			width: annualWidth,
			height: annualHeight,
		};
		const articles = entries.flatMap(({ title, manuscript }) => {
			if (!manuscript) return [];
			const printed = paginate(measure, title, manuscript.paragraphs);
			if (!printed.length) return [];
			return [
				{
					...edition(printed, 0.0012),
					kind: 'article',
					year,
					title,
					letter: manuscript.letter,
					width: annualWidth,
					height: annualHeight,
				},
			];
		});
		return [annual, ...articles];
	});
	// A lengthwise date needs a 2.5 mm type body and 0.25 mm of clearance on either side.
	const spineType = 0.0025;
	const spineMargin = 0.00025;
	const minSpine = spineType + 2 * spineMargin;
	// Pack the displayed widths, including leaflet stands and the end of each spine run.
	const rows: { bookIndex: number; offset: number }[][] = [];
	const footprints = books.map(ed => {
		return ed.depth < minSpine ? ed.width + 0.014 : ed.depth + 0.007;
	});
	const totalWidth = footprints.reduce((sum, width) => sum + width, 0);
	const rowCount = Math.max(1, Math.ceil(totalWidth / 1.95));
	// Allow one issue beyond the average so a face-out leaflet need never be split.
	const rowCapacity = totalWidth / rowCount + Math.max(0, ...footprints);
	let rowWidth = 0;
	let widestRow = 0;
	for (const [bookIndex, width] of footprints.entries()) {
		if (!rows.length || rowWidth + width > rowCapacity) {
			rows.push([]);
			rowWidth = 0;
		}
		rows[rows.length - 1]!.push({ bookIndex, offset: rowWidth });
		rowWidth += width;
		widestRow = Math.max(widestRow, rowWidth);
	}
	const bookcaseBounds = new T.Box3();
	if (!rows.length) return { years, bookcaseBounds };

	const insideWidth = widestRow + 0.04;
	const caseWidth = insideWidth + 0.07;
	const firstShelf = 0.5;
	const pitch = annualHeight + 0.09;
	const top = firstShelf + pitch * rows.length;
	const left = shelfX - insideWidth / 2 + 0.02;
	// The side boards continue below the bottom shelf as feet.
	for (const side of [-1, 1])
		box(
			timber,
			shelfX + (side * (insideWidth + 0.035)) / 2,
			top / 2,
			shelfZ,
			0.035,
			top,
			0.42
		);
	box(
		dark,
		shelfX,
		(firstShelf + top) / 2,
		shelfZ - 0.202,
		insideWidth,
		top - firstShelf,
		0.016
	);
	box(trim, shelfX, top + 0.022, shelfZ, caseWidth + 0.045, 0.044, 0.455);
	for (const [rowIndex, row] of rows.entries()) {
		const base = firstShelf + (rows.length - 1 - rowIndex) * pitch;
		box(timber, shelfX, base - 0.015, shelfZ, insideWidth, 0.03, 0.42);
		box(
			trim,
			shelfX,
			base - 0.02,
			shelfZ + 0.216,
			insideWidth,
			0.02,
			0.012
		);
		for (const [index, { bookIndex, offset }] of row.entries()) {
			const ed = books[bookIndex]!;
			const faceOut = ed.depth < minSpine;
			const width = faceOut ? ed.width : ed.depth;
			const depth = faceOut ? ed.depth : ed.width;
			const x = left + offset + width / 2;
			if (!faceOut) {
				const previous = row[index - 1],
					next = row[index + 1];
				if (!previous || books[previous.bookIndex]!.depth < minSpine)
					box(
						brass,
						x - width / 2 - 0.001,
						base + 0.08,
						shelfZ + 0.11,
						0.002,
						0.16,
						0.14
					);
				if (!next || books[next.bookIndex]!.depth < minSpine)
					box(
						brass,
						x + width / 2 + 0.001,
						base + 0.08,
						shelfZ + 0.11,
						0.002,
						0.16,
						0.14
					);
			}

			const tilt = faceOut ? -0.14 : 0;
			const frontZ = shelfZ + 0.195;
			const z =
				frontZ -
				(depth * Math.cos(tilt)) / 2 +
				(ed.height * Math.sin(tilt)) / 2;
			const y =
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
			binding.rotation.x = tilt;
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
				year: ed.title ? undefined : ed.year,
				title: ed.title,
				letter: ed.letter,
				body: binding,
				spineOut: !faceOut,
				edition: ed,
			});
			targets.push(binding);
		}
	}
	bookcaseBounds.set(
		new T.Vector3(shelfX - (caseWidth + 0.045) / 2, 0, shelfZ - 0.2275),
		new T.Vector3(
			shelfX + (caseWidth + 0.045) / 2,
			top + 0.044,
			shelfZ + 0.2275
		)
	);
	return { years, bookcaseBounds };
}
