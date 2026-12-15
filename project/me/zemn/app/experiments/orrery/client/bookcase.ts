import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { CatalogueEntry } from './entry.js';
import { thickness, wrap, edition } from './book-layout.js';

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
		rand,
	} = workshop;
	const shelfX = 2.37,
		shelfZ = -3.04;
	const years = [...new Set(archive.map(entry => entry.year))];
	box(dark, shelfX, 1.43, -3.27, 2.42, 2.82, 0.08);
	for (const dx of [-1.18, 1.18])
		box(timber, shelfX + dx, 1.44, shelfZ, 0.105, 2.86, 0.5);
	for (const y of [0.17, 0.8, 1.32, 1.86, 2.4, 2.85])
		box(timber, shelfX, y, shelfZ, 2.44, 0.09, 0.54);
	box(trim, shelfX, 2.92, shelfZ, 2.62, 0.12, 0.64);

	// A shelf lip, a short ogee cornice, and raised spine bands catch the window light.
	for (const y of [0.17, 0.8, 1.32, 1.86, 2.4, 2.85])
		box(trim, shelfX, y + 0.019, -2.752, 2.445, 0.026, 0.031);
	box(trim, shelfX, 2.995, -3.04, 2.67, 0.035, 0.67);
	for (const dx of [-1.18, 1.18]) {
		box(trim, shelfX + dx, 1.45, -2.767, 0.112, 2.85, 0.03);
		for (const side of [-0.039, 0.039])
			box(dark, shelfX + dx + side, 1.45, -2.746, 0.011, 2.76, 0.012);
	}
	const measure = document.createElement('canvas').getContext('2d');
	if (!measure) throw new Error('Canvas 2D is unavailable');
	const annualWidth = 0.21,
		annualHeight = 0.297;
	const annuals = new Map(
		years.map(year => {
			measure.font = '35px Georgia';
			const spreads = archive
				.filter(e => e.year === year)
				.flatMap(e => {
					const lines = wrap(measure, e.description || e.title, 643),
						sections = [];
					for (let j = 0; j < lines.length; j += 14)
						sections.push({
							label: e.month + ' ' + e.year,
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
			return [
				year,
				{
					...edition(spreads, format.cover),
					...format,
					width: annualWidth,
					height: annualHeight,
				},
			];
		})
	);
	function volume(
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		m: T.MeshStandardMaterial
	) {
		box(m, x, y + h / 2, z, w, h, 0.27);
		for (const t of [0.12, 0.84, 0.9])
			box(brass, x, y + h * t, z + 0.137, w * 0.84, 0.006, 0.006);
	}
	const shelfBases = [1.905, 1.365, 0.845, 2.445, 0.215];
	const rowsUsed = Math.min(shelfBases.length, Math.ceil(years.length / 9));
	const perRow = Math.max(9, Math.ceil(years.length / rowsUsed));
	for (const y of [0.215, 0.845, 1.365, 1.905, 2.445]) {
		if (shelfBases.slice(0, rowsUsed).includes(y)) continue;
		let x = 1.28;
		while (x < 3.4) {
			const referencePages = 2 * Math.round(160 + rand() * 480),
				w = thickness(referencePages, 0.004);
			volume(
				x + w / 2,
				y,
				-2.97,
				w,
				annualHeight,
				cloth[Math.floor(rand() * cloth.length)]!
			);
			x += w + 0.008;
		}
	}
	// A lengthwise date needs a 2.5 mm type body and 0.25 mm of clearance on either side.
	const spineType = 0.0025;
	const spineMargin = 0.00025;
	const minSpine = spineType + 2 * spineMargin;
	let nextBookX = 0;
	years.forEach((year, i) => {
		const ed = annuals.get(year)!;
		const faceOut = ed.depth < minSpine;
		const width = faceOut ? ed.width : ed.depth;
		const depth = faceOut ? ed.depth : ed.width;
		const base = shelfBases[Math.floor(i / perRow)]!;
		if (i % perRow === 0) nextBookX = shelfX - 1.12;
		// Bookends brace each run of upright spines between the display stands.
		if (
			!faceOut &&
			i % perRow > 0 &&
			annuals.get(years[i - 1]!)!.depth < minSpine
		) {
			box(
				brass,
				nextBookX + 0.001,
				base + 0.08,
				-2.925,
				0.002,
				0.16,
				0.14
			);
			nextBookX += 0.002;
		}
		const x = nextBookX + width / 2;
		nextBookX += width + (faceOut ? 0.014 : 0.001);

		if (
			!faceOut &&
			((i + 1) % perRow === 0 ||
				i === years.length - 1 ||
				annuals.get(years[i + 1]!)!.depth < minSpine)
		) {
			box(
				brass,
				nextBookX + 0.001,
				base + 0.08,
				-2.925,
				0.002,
				0.16,
				0.14
			);
			nextBookX += 0.006;
		}

		const tilt = faceOut ? -0.14 : 0;
		const frontZ = -2.82;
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
			ed.kind === 'leaflet' ? paper : cloth[i % cloth.length]!,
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
				const lightPaper = ed.kind !== 'annual';
				c.fillStyle = lightPaper
					? ed.kind === 'leaflet'
						? '#e6dbbb'
						: '#879685'
					: bindings[i % bindings.length]!;
				c.fillRect(0, 0, w, h);
				c.fillStyle = lightPaper ? '#494638' : '#e4cea0';
				c.translate(w / 2, h / 2);
				c.textAlign = 'center';
				c.textBaseline = 'middle';
				if (faceOut) {
					c.font = 'small-caps 22px Georgia';
					c.fillText('Annual record', 0, -h * 0.19);
					c.font = 'bold 54px Georgia';
					c.fillText(year, 0, -h * 0.06);
					c.font = '19px Georgia';
					c.fillText(ed.pages + ' pp.', 0, h * 0.08);
				} else {
					c.rotate(Math.PI / 2);
					c.font =
						'bold ' +
						Math.min(0.012, width - 2 * spineMargin) *
							pixelsPerMetre +
						'px Georgia';
					c.fillText('Annual record  ·  ' + year, 0, 0, h * 0.8);
				}
			}
		).texture;
		const label = new T.Mesh(
			new T.PlaneGeometry(1, 1),
			mat(0xffffff, { map: texture })
		);
		label.position.z = 0.5 + 0.0001 / depth;
		binding.add(label);
		Object.assign(binding.userData, { year, body: binding, edition: ed });
		targets.push(binding);
	});
	// The empty bays between shelves are storage space too.
	const bookcaseBounds = new T.Box3(
		new T.Vector3(shelfX - 1.22, 0, shelfZ - 0.29),
		new T.Vector3(shelfX + 1.22, 3.02, shelfZ + 0.29)
	);
	return { years, shelfX, bookcaseBounds };
}
