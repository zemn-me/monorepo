import * as T from 'three';
import * as assets from '../assets.js';
import { wastepaperBasket } from './stationery.js';
import { buildTerrestrialGlobe } from './globe.js';
import { buildChartBureau } from './bureau.js';
import { studyClimate } from './weather.js';
import { createWindowRain } from './window-rain.js';
import type { CatalogueEntry } from './entry.js';

// Standalone SVG images do not inherit the page stylesheet. Preserve the site's
// resolved ink and fill when rasterizing its logo into the clock dial.
async function clockLogo(source: SVGSVGElement) {
	const svg = source.cloneNode(true) as SVGSVGElement;
	const parts = svg.querySelectorAll('*');
	source.querySelectorAll('*').forEach((part, i) => {
		const paint = getComputedStyle(part);
		parts[i].setAttribute('fill', paint.fill);
		parts[i].setAttribute('stroke', paint.stroke);
	});
	const { width, height } = source.viewBox.baseVal;
	svg.setAttribute('width', '168');
	svg.setAttribute('height', String(168 * height / width));
	const image = new Image();
	image.src = 'data:image/svg+xml;charset=utf-8,' +
		encodeURIComponent(new XMLSerializer().serializeToString(svg));
	await image.decode();
	return image;
}

// All room dimensions are in metres, with the floor at y = 0.
export async function createReadingRoom(
	session,
	sound,
	archive: CatalogueEntry[],
	initialYear: string,
	controls
) {
	const { stage, profile } = controls;
	const years = [...new Set(archive.map(entry => entry.year))];
	const renderer = new T.WebGLRenderer({
		antialias: true,
		powerPreference: 'high-performance',
	});
	renderer.setPixelRatio(Math.min(devicePixelRatio, 2.5));
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = T.PCFShadowMap;
	renderer.toneMapping = T.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.15;
	const scene = new T.Scene(),
		camera = new T.PerspectiveCamera(60, 1, 0.035, 80);
	const rig = new T.Group();
	scene.add(rig);
	rig.add(camera);
	const loader = new T.TextureLoader();
	const [oak, floorMap, rugPhoto, plaster, hide, logo, land, landscape] =
		await Promise.all([
			loader.loadAsync(assets.walnut),
			loader.loadAsync(assets.floorboards),
			loader.loadAsync(assets.rug),
			loader.loadAsync(assets.plaster),
			loader.loadAsync(assets.leather),
			clockLogo(controls.clockMark),
			new T.FileLoader().setResponseType('json').loadAsync(assets.globeLand),
			new T.CubeTextureLoader().loadAsync([
				assets.posx,
				assets.negx,
				assets.posy,
				assets.negy,
				assets.posz,
				assets.negz,
			]),
		]);
	oak.colorSpace = landscape.colorSpace = T.SRGBColorSpace;
	scene.background = new T.Color();
	scene.environment = landscape;
	scene.environmentIntensity = 0.37;
	oak.wrapS = oak.wrapT = T.RepeatWrapping;
	oak.anisotropy = 8;
	floorMap.colorSpace = T.SRGBColorSpace;
	floorMap.wrapS = floorMap.wrapT = T.RepeatWrapping;
	floorMap.anisotropy = 8;
	floorMap.repeat.set(3, 2.6);
	oak.repeat.set(1, 1);
	const mat = (color, params = {}) =>
		new T.MeshStandardMaterial({ color, roughness: 0.72, ...params });
	const timber = mat(0xf3e2d0, { map: oak, roughness: 0.39 }),
		dark = mat(0xcfc1b3, { map: oak, roughness: 0.46 }),
		trim = mat(0xdfc7ac, { map: oak, roughness: 0.42 });
	for (const tex of [plaster, hide]) {
		tex.colorSpace = T.SRGBColorSpace;
		tex.wrapS = tex.wrapT = T.RepeatWrapping;
		tex.anisotropy = 8;
	}
	plaster.repeat.set(2, 1);
	const green = mat(0xffffff, { map: plaster, roughness: 0.95 }),
		panelGreen = mat(0x516859),
		cream = mat(0xe5dac3),
		paper = mat(0xf3e4c3);
	const brass = mat(0xc5a15f, { metalness: 0.78, roughness: 0.26 }),
		black = mat(0x302c25),
		leather = mat(0x853e28, { roughness: 0.49 });
	const cube = new T.BoxGeometry(),
		sphere = new T.SphereGeometry(1, 32, 24),
		cylinder = new T.CylinderGeometry(1, 1, 1, 40);
	const batches = new Map(),
		transform = new T.Object3D();
	function solid(geo, m, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
		transform.position.set(x, y, z);
		transform.scale.set(w, h, d);
		transform.rotation.set(rx, ry, rz);
		transform.updateMatrix();
		if (!batches.has(geo)) batches.set(geo, new Map());
		const group = batches.get(geo);
		if (!group.has(m)) group.set(m, []);
		group.get(m).push(transform.matrix.clone());
	}
	// Cut faces from different parts of the veneer and run the grain along the board.
	let boardIndex = 0;
	function boardGeometry(w, h, d) {
		const geometry = cube.clone(),
			uv = geometry.attributes.uv,
			pos = geometry.attributes.position;
		const sizes = [w, h, d],
			off = (++boardIndex * 0.381966) % 1,
			offsetY = (boardIndex * 0.618034) % 1;
		for (let i = 0; i < pos.count; i++) {
			const face = Math.floor(i / 8),
				axes = [0, 1, 2]
					.filter(a => a !== face)
					.sort((a, b) => sizes[b] - sizes[a]);
			const xyz = [pos.getX(i) * w, pos.getY(i) * h, pos.getZ(i) * d];
			uv.setXY(
				i,
				off + xyz[axes[0]] * 0.65,
				offsetY + xyz[axes[1]] * 0.7
			);
		}
		return geometry;
	}
	const box = (m, x, y, z, w, h, d, ...angles) =>
			solid(
				m.map === oak ? boardGeometry(w, h, d) : cube,
				m,
				x,
				y,
				z,
				w,
				h,
				d,
				...angles
			),
		ball = (m, x, y, z, w, h, d) => solid(sphere, m, x, y, z, w, h, d),
		disc = (m, x, y, z, r, h) => solid(cylinder, m, x, y, z, r, h, r);
	function mesh(geo, m, x, y, z) {
		const o = new T.Mesh(geo, m);
		o.position.set(x, y, z);
		scene.add(o);
		return o;
	}
	function torus(x, y, z, r, tube, rx, ry, rz, m = brass) {
		const o = mesh(new T.TorusGeometry(r, tube, 12, 144), m, x, y, z);
		o.rotation.set(rx, ry, rz);
		return o;
	}
	function surface(w, h, paint) {
		const c = document.createElement('canvas');
		c.width = w;
		c.height = h;
		const ctx = c.getContext('2d');
		paint(ctx, w, h);
		const texture = new T.CanvasTexture(c);
		texture.colorSpace = T.SRGBColorSpace;
		texture.anisotropy = 8;
		return { ctx, texture };
	}
	function picture(x, y, z, w, h, texture, angle = 0) {
		const o = mesh(
			new T.PlaneGeometry(w, h),
			mat(0xffffff, { map: texture }),
			x,
			y,
			z
		);
		o.rotation.x = angle;
		return o;
	}
	let seed = 211;
	function rand() {
		seed = (16807 * seed) % 2147483647;
		return seed / 2147483647;
	}
	// Plaster, painted wainscot, cornice and exposed casement in a complete shell.
	box(mat(0xbaa180, { map: floorMap }), 0, -0.06, 0, 7.8, 0.12, 6.8);
	box(cream, 0, 3.55, 0, 7.8, 0.12, 6.8);
	box(green, -3.9, 1.75, 0, 0.14, 3.5, 6.8);
	box(green, 3.9, 1.75, 0, 0.14, 3.5, 6.8);
	box(green, 0, 1.75, 3.4, 7.8, 3.5, 0.13);
	for (const [x, y, w, h] of [
		[-3.58, 1.75, 0.64, 3.5],
		[1.53, 1.75, 4.74, 3.5],
		[-2.05, 0.45, 2.42, 0.9],
		[-2.05, 3.32, 2.42, 0.36],
	])
		box(green, x, y, -3.4, w, h, 0.14);
	for (const z of [-3.29, 3.29]) {
		box(panelGreen, 0, 0.46, z, 7.75, 0.92, 0.08);
		for (let j = -4; j <= 4; j++)
			box(
				green,
				j * 0.88,
				0.46,
				z - Math.sign(z) * 0.05,
				0.055,
				0.78,
				0.04
			);
		for (const [y, h, depth, m] of [
			[0.1, 0.18, 0.13, trim],
			[0.92, 0.075, 0.16, trim],
			[3.39, 0.13, 0.2, cream],
			[3.29, 0.055, 0.15, cream],
		])
			box(m, 0, y, z, 7.8, h, depth);
	}
	for (const x of [-3.8, 3.8]) {
		box(panelGreen, x, 0.47, 0, 0.08, 0.94, 6.7);
		for (let i = -3; i <= 3; i++)
			box(
				green,
				x - Math.sign(x) * 0.05,
				0.47,
				i * 0.9,
				0.04,
				0.8,
				0.055
			);
		for (const [y, h, d, m] of [
			[0.1, 0.18, 0.13, trim],
			[0.92, 0.075, 0.16, trim],
			[3.39, 0.14, 0.19, cream],
			[3.29, 0.05, 0.15, cream],
		])
			box(m, x, y, 0, d, h, 6.72);
	}
	// The joinery projects 38 mm from the plaster. Rails butt against the stiles.
	const sashZ = -3.352,
		sillY = 0.91,
		sillHeight = 0.09;
	for (let i = 0; i <= 4; i++)
		box(
			cream,
			-3.27 + i * 0.61,
			0.91 + 1.5 * 0.745,
			sashZ,
			i === 0 || i === 4 ? 0.095 : 0.041,
			3 * 0.745 + 0.1,
			0.12
		);
	for (let col = 0; col < 4; col++) {
		const left = -3.27 + col * 0.61 + (col === 0 ? 0.095 : 0.041) / 2;
		const right =
			-3.27 + (col + 1) * 0.61 - (col === 3 ? 0.095 : 0.041) / 2;
		for (let row = 0; row <= 3; row++) {
			box(
				cream,
				(left + right) / 2,
				0.91 + row * 0.745,
				sashZ,
				right - left,
				row === 0 || row === 3 ? 0.1 : 0.044,
				0.12
			);
		}
	}
	box(timber, -2.05, sillY, -3.26, 2.68, sillHeight, 0.39);
	const door = new T.Group();
	door.position.set(-1.48, 0.015, 3.13);
	scene.add(door);
	for (const x of [-1.54, -0.51]) box(trim, x, 1.11, 3.16, 0.08, 2.22, 0.14);
	box(trim, -1.026, 2.24, 3.16, 1.12, 0.09, 0.14);
	function doorPanel(material, x, y, z, w, h, d) {
		const part = new T.Mesh(cube, material);
		part.position.set(x, y, z);
		part.scale.set(w, h, d);
		door.add(part);
		return part;
	}
	doorPanel(timber, 0.45, 1.08, 0, 0.92, 2.16, 0.07);
	for (const x of [0.245, 0.655])
		for (const y of [0.55, 1.58])
			doorPanel(dark, x, y, -0.041, 0.33, 0.83, 0.025);
	const doorknob = new T.Mesh(sphere, brass);
	doorknob.position.set(0.81, 1.05, -0.084);
	doorknob.scale.set(0.039, 0.039, 0.05);
	door.add(doorknob);
	// Framed celestial print, drawn as an engraved polar chart on paper.
	const chart = surface(800, 1050, (c, w, h) => {
		c.fillStyle = '#eee1c3';
		c.fillRect(0, 0, w, h);
		c.strokeStyle = '#726746';
		c.lineWidth = 2;
		c.strokeRect(24, 24, w - 48, h - 48);
		c.textAlign = 'center';
		c.fillStyle = '#332f26';
		c.font = '46px Georgia';
		c.fillText('Astrological Chart', 400, 120);
		c.font = '18px monospace';
		c.fillText('Z E M N . M E   /   N O V E M B E R   2 0 2 6', 400, 170);
		c.save();
		c.translate(400, 545);
		for (let j = 1; j <= 10; j++) {
			c.beginPath();
			c.arc(0, 0, j * 31, 0, Math.PI * 2);
			c.stroke();
		}
		for (let j = 0; j < 180; j++) {
			c.rotate(Math.PI / 90);
			c.beginPath();
			c.moveTo(j % 15 === 0 ? 25 : 299, 0);
			c.lineTo(315, 0);
			c.stroke();
		}
		for (let j = 0; j < 480; j++) {
			const a = rand() * Math.PI * 2,
				r = Math.sqrt(rand()) * 290;
			c.fillRect(
				r * Math.cos(a),
				r * Math.sin(a),
				2 + rand() * 2,
				2 + rand() * 2
			);
		}
		c.restore();
		c.font = 'italic 25px Georgia';
		c.fillText('Celestial bodies and orbital debris', 400, 937);
	}).texture;
	function frame(x, y, w, h, texture) {
		box(dark, x, y, -3.24, w + 0.095, h + 0.095, 0.085);
		box(brass, x, y, -3.19, w + 0.028, h + 0.028, 0.028);
		picture(x, y, -3.17, w, h, texture);
	}
	frame(0.73, 2.12, 0.6, 0.79, chart);
	const arms = await loader.loadAsync(assets.shield);
	arms.colorSpace = T.SRGBColorSpace;
	arms.anisotropy = 8;
	const shield = mesh(
		new T.PlaneGeometry(1.04, 1.02),
		mat(0xffffff, {
			map: arms,
			alphaTest: 0.5,
			roughness: 0.54,
			metalness: 0.18,
		}),
		-0.23,
		2.17,
		-3.204
	);
	const plaque = new T.Shape();
	plaque.moveTo(-0.51, 0.49);
	plaque.lineTo(0.51, 0.49);
	plaque.bezierCurveTo(0.51, 0.02, 0.39, -0.28, 0, -0.5);
	plaque.bezierCurveTo(-0.39, -0.28, -0.51, 0.02, -0.51, 0.49);
	mesh(
		new T.ExtrudeGeometry(plaque, {
			depth: 0.038,
			bevelEnabled: true,
			bevelSegments: 3,
			bevelSize: 0.012,
			bevelThickness: 0.009,
			curveSegments: 32,
		}),
		dark,
		-0.23,
		2.17,
		-3.266
	);
	// Bay of library shelves. Each labelled folio chooses a real archive year.
	const targets = [],
		shelfX = 2.37,
		shelfZ = -3.04;
	const terrestrial = buildTerrestrialGlobe({ scene, timber, brass, surface, land, climate: studyClimate.state(new Date()) });
	terrestrial.earth.userData.action = 'globe';
	targets.push(terrestrial.earth);
	box(dark, shelfX, 1.43, -3.27, 2.42, 2.82, 0.08);
	for (const dx of [-1.18, 1.18])
		box(timber, shelfX + dx, 1.44, shelfZ, 0.105, 2.86, 0.5);
	for (const y of [0.17, 0.8, 1.32, 1.86, 2.4, 2.85])
		box(timber, shelfX, y, shelfZ, 2.44, 0.09, 0.54);
	box(trim, shelfX, 2.92, shelfZ, 2.62, 0.12, 0.64);
	const bindings = [
		'#584239',
		'#3e5043',
		'#334451',
		'#79523d',
		'#654049',
		'#8c7551',
	];
	for (const part of door.children) part.userData.action = 'leave';
	targets.push(...door.children);
	const cloth = bindings.map(s => mat(s));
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
	// Two printed pages per leaf, with 0.11 mm paper and a separate allowance for the cover.
	const leafCaliper = 0.00011;
	const thickness = (pages, cover) =>
		cover + Math.ceil(pages / 2) * leafCaliper;
	function paginate(label, paragraphs) {
		const c = measure;
		c.font = '35px Georgia';
		const lines = paragraphs.flatMap(p => [...wrap(c, p, 643), '']);
		const pages = [];
		for (let i = 0; i < lines.length; i += 14)
			pages.push(lines.slice(i, i + 14));
		const result = [];
		for (let i = 0; i < pages.length; i += 2)
			result.push({ label, pages: pages.slice(i, i + 2) });
		return result;
	}
	function edition(spreads, cover) {
		const pages = spreads.reduce(
			(sum, spread) => sum + spread.pages.length,
			0
		);
		return { spreads, pages, cover, depth: thickness(pages, cover) };
	}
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
	function volume(x, y, z, w, h, m) {
		box(m, x, y + h / 2, z, w, h, 0.27);
		for (const t of [0.12, 0.84, 0.9])
			box(brass, x, y + h * t, z + 0.137, w * 0.84, 0.006, 0.006);
	}
	const shelfBases = [1.905, 1.365, 0.845, 2.445, 0.215];
	const rowsUsed = Math.min(shelfBases.length, Math.ceil(years.length / 9));
	const perRow = Math.max(9, Math.ceil(years.length / rowsUsed));
	for (let row = 0; row < 5; row++) {
		if (
			shelfBases
				.slice(0, rowsUsed)
				.includes([0.215, 0.845, 1.365, 1.905, 2.445][row])
		)
			continue;
		const y = [0.215, 0.845, 1.365, 1.905, 2.445][row];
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
				cloth[Math.floor(rand() * cloth.length)]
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
		const ed = annuals.get(year);
		const faceOut = ed.depth < minSpine;
		const width = faceOut ? ed.width : ed.depth;
		const depth = faceOut ? ed.depth : ed.width;
		const base = shelfBases[Math.floor(i / perRow)];
		if (i % perRow === 0) nextBookX = shelfX - 1.12;
		// Bookends brace each run of upright spines between the display stands.
		if (
			!faceOut &&
			i % perRow > 0 &&
			annuals.get(years[i - 1]).depth < minSpine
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
				annuals.get(years[i + 1]).depth < minSpine)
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
			ed.kind === 'leaflet' ? paper : cloth[i % cloth.length],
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
					: bindings[i % bindings.length];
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
	// Preserve the knotted pile and borders at full resolution, including contact under the furniture.
	const carpet = surface(2048, 1320, (c, w, h) => {
		c.drawImage(rugPhoto.image, 0, 0, w, h);
		function occlusion(x, z, rx, rz, opacity) {
			c.save();
			c.translate((x / 5.25 + 0.5) * w, ((z - 0.05) / 3.38 + 0.5) * h);
			c.scale((rx * w) / 5.25, (rz * h) / 3.38);
			const shadow = c.createRadialGradient(0, 0, 0, 0, 0, 1);
			shadow.addColorStop(0, 'rgba(24,15,12,' + opacity + ')');
			shadow.addColorStop(1, 'rgba(24,15,12,0)');
			c.fillStyle = shadow;
			c.fillRect(-1, -1, 2, 2);
			c.restore();
		}
		occlusion(0, -0.75, 1.75, 1.12, 0.56);
		for (const x of [-1.12, 1.12])
			for (const z of [-1.13, -0.37]) occlusion(x, z, 0.18, 0.15, 0.82);
	}).texture;
	picture(0, 0.009, 0.05, 5.25, 3.38, carpet, -Math.PI / 2);
	// Writing desk with moulded edge, tapered turned legs and brass drawer pulls.
	const dz = -0.75,
		top = 0.82;
	// Mill the bullnose edge and recessed lower bead as a continuous oval profile.
	function routedTop(w, d, height) {
		const sections = [
			[-0.047, 0.015],
			[-0.044, 0.007],
			[-0.038, 0.003],
			[-0.032, 0.007],
			[-0.027, 0.013],
			[-0.018, 0.015],
			[0.012, 0],
			[0.028, 0],
			[0.039, 0.004],
			[0.046, 0.014],
		];
		const outline = inset => {
			const pts = [],
				rad = 0.028;
			for (const [cx, cz, start] of [
				[w / 2 - inset - rad, d / 2 - inset - rad, 0],
				[-w / 2 + inset + rad, d / 2 - inset - rad, Math.PI / 2],
				[-w / 2 + inset + rad, -d / 2 + inset + rad, Math.PI],
				[w / 2 - inset - rad, -d / 2 + inset + rad, 1.5 * Math.PI],
			])
				for (let j = 0; j <= 5; j++) {
					const a = start + (j * Math.PI) / 10;
					pts.push([cx + rad * Math.cos(a), cz + rad * Math.sin(a)]);
				}
			return pts;
		};
		const vertices = [],
			uv = [],
			indices = [];
		for (const [y, inset] of sections) {
			const loop = outline(inset);
			for (let i = 0; i <= loop.length; i++) {
				const [x, z] = loop[i % loop.length];
				vertices.push(x, y, z);
				uv.push((x + z) * 0.66 + 0.21, y * 2 + 0.2);
			}
		}
		const count = outline(0).length + 1;
		for (let k = 1; k < sections.length; k++)
			for (let j = 0; j < count - 1; j++) {
				const a = (k - 1) * count + j,
					b = a + count;
				indices.push(a, b, a + 1, a + 1, b, b + 1);
			}
		const geo = new T.BufferGeometry();
		geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
		geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		const molding = mesh(geo, timber, 0, height, dz);
		molding.material.side = T.DoubleSide;
	}
	routedTop(2.58, 1.04, top);
	box(timber, 0, top + 0.033, dz, 2.551, 0.029, 1.011);
	box(trim, 0, 0.757, dz, 2.49, 0.045, 0.97);
	box(dark, 0, 0.66, dz, 2.32, 0.17, 0.86);
	// A gilt-tooled leather writing insert is let into the walnut top.
	const tooling = surface(1024, 540, (c, w, h) => {
		c.drawImage(hide.image, 0, 0, w, h);
		for (const inset of [10, 13, 23]) {
			c.strokeStyle = '#948157';
			c.lineWidth = inset === 13 ? 1 : 2;
			c.strokeRect(inset, inset, w - 2 * inset, h - 2 * inset);
		}
		for (const x of [28, w - 28])
			for (const y of [28, h - 28]) {
				c.strokeStyle = '#a08b5e';
				c.beginPath();
				c.arc(x, y, 5, 0, Math.PI * 2);
				c.stroke();
			}
	}).texture;
	picture(0, 0.8685, dz, 2.32, 0.82, tooling, -Math.PI / 2);
	// Incoming letters stand behind the open ledger, within reach of the chair.
	const rackX = 0.46,
		rackZ = -1.12,
		rackY = top + 0.049;
	box(dark, rackX, rackY + 0.006, rackZ, 0.24, 0.012, 0.11);
	for (const [z, h] of [
		[-0.048, 0.126],
		[0.004, 0.081],
		[0.048, 0.039],
	]) {
		box(timber, rackX, rackY + 0.012 + h / 2, rackZ + z, 0.236, h, 0.008);
	}
	const letterStock = [paper, mat(0xc5ba9a), mat(0xc4cbc1)];
	for (const [i, z] of [-0.034, -0.024, 0.019, 0.028].entries()) {
		const h = [0.142, 0.134, 0.125, 0.104][i];
		box(
			letterStock[i % 3],
			rackX + 0.014 * Math.sin(i * 2),
			rackY + 0.012 + h / 2,
			rackZ + z,
			0.185 - 0.009 * i,
			h,
			0.0018,
			-0.1,
			0.025 * Math.sin(i),
			0
		);
	}
	const basket = wastepaperBasket();
	basket.position.set(-0.71, 0.012, 0.29);
	scene.add(basket);
	const drawers = [];
	const cards = [
		[profile.author.toUpperCase(), profile.host, profile.email],
		['CURRICULUM VITAE', profile.role, profile.skills],
		[
			'LIBRARY CATALOGUE',
			`Annual volumes, ${years[years.length - 1]}–${years[0]}`,
			'Essays and correspondence at the side table.',
		],
	];
	for (const [i, x] of [-0.78, 0, 0.78].entries()) {
		const drawer = new T.Group();
		scene.add(drawer);
		drawer.position.set(x, 0.66, dz + 0.44);
		const front = new T.Mesh(boardGeometry(0.73, 0.14, 0.035), timber);
		front.scale.set(0.73, 0.14, 0.035);
		drawer.add(front);
		const backplate = new T.Mesh(sphere, brass);
		backplate.position.z = 0.02;
		backplate.scale.set(0.039, 0.038, 0.006);
		drawer.add(backplate);
		const handle = new T.Mesh(sphere, brass);
		handle.position.z = 0.037;
		handle.scale.set(0.029, 0.023, 0.025);
		drawer.add(handle);
		function board(x, y, z, w, h, d) {
			const piece = new T.Mesh(cube, dark);
			piece.position.set(x, y, z);
			piece.scale.set(w, h, d);
			drawer.add(piece);
			return piece;
		}
		const bottom = board(0, -0.053, -0.2, 0.7, 0.018, 0.41);
		board(-0.34, 0, -0.2, 0.017, 0.1, 0.41);
		board(0.34, 0, -0.2, 0.017, 0.1, 0.41);
		board(0, 0, -0.405, 0.7, 0.1, 0.018);
		const card = surface(900, 445, (c, w, h) => {
			c.fillStyle = '#eee1c2';
			c.fillRect(0, 0, w, h);
			c.strokeStyle = '#837256';
			c.strokeRect(17, 17, w - 34, h - 34);
			c.textAlign = 'center';
			cards[i].forEach((line, k) => {
				c.fillStyle = '#343a31';
				c.font = (k === 0 ? '36px' : 'italic 34px') + ' Georgia';
				c.fillText(line, w / 2, 120 + k * 88, w - 65);
			});
		});
		const slip = new T.Mesh(
			new T.PlaneGeometry(0.48, 0.24),
			mat(0xffffff, { map: card.texture })
		);
		slip.position.set(0, -0.04, -0.2);
		slip.rotation.x = -Math.PI / 2;
		drawer.add(slip);
		for (const piece of [front, handle]) {
			piece.userData.drawer = i;
			targets.push(piece);
		}
		drawers.push({ drawer, bottom, open: false, travel: 0, moving: false });
	}
	for (const x of [-1.12, 1.12])
		for (const z of [dz - 0.38, dz + 0.38]) {
			box(timber, x, 0.55, z, 0.12, 0.21, 0.12);
			const profile = [
				[0.05, 0.009],
				[0.06, 0.015],
				[0.063, 0.031],
				[0.057, 0.053],
				[0.039, 0.071],
				[0.035, 0.088],
				[0.043, 0.182],
				[0.049, 0.295],
				[0.056, 0.367],
				[0.067, 0.391],
				[0.072, 0.402],
				[0.063, 0.418],
				[0.055, 0.424],
				[0.063, 0.446],
				[0.064, 0.47],
			];
			solid(
				new T.LatheGeometry(
					profile.map(([r, y]) => new T.Vector2(r, y)),
					40
				),
				dark,
				x,
				0,
				z,
				1,
				1,
				1
			);
			for (const [y, r, h] of [
				[0.055, 0.07, 0.065],
				[0.43, 0.066, 0.058],
				[0.5, 0.082, 0.08],
			])
				disc(timber, x, y, z, r, h);
		}
	// Two seats face their own work surfaces, with a clear approach from the door.
	const seats = [];
	function chair(x, z, angle, desk) {
		const chair = new T.Group();
		chair.position.set(x, 0, z);
		chair.rotation.y = angle;
		scene.add(chair);
		function part(g, m, px, py, pz, w, h, d, tilt = 0) {
			const o = new T.Mesh(g, m);
			o.position.set(px, py, pz);
			o.scale.set(w, h, d);
			o.rotation.x = tilt;
			chair.add(o);
			return o;
		}
		const wood = (px, py, pz, w, h, d, tilt = 0) =>
			part(boardGeometry(w, h, d), timber, px, py, pz, w, h, d, tilt);
		const bottom = 0.445;
		wood(0, bottom, 0, 0.47, 0.055, 0.44);
		const pad = part(sphere, leather, 0, 0.481, 0, 0.234, 0.035, 0.21);
		pad.userData.action = 'sit';
		pad.userData.seat = { x, z, angle, desk };
		targets.push(pad);
		seats.push({ x, z });
		for (const dx of [-0.197, 0.197]) {
			wood(dx, 0.215, -0.173, 0.034, 0.426, 0.038);
			wood(dx, 0.478, 0.177, 0.038, 0.948, 0.039, -0.045);
			wood(dx, 0.239, 0.005, 0.022, 0.035, 0.35);
		}
		for (const y of [0.72, 0.84, 0.92])
			wood(0, y, 0.202, 0.403, 0.048, 0.033);
		wood(0, 0.25, 0.177, 0.4, 0.03, 0.025);
	}
	chair(0.03, 0.26, 0, true);
	chair(2.51, 0.19, -Math.PI / 2, false);
	// Turned plinth, nested brass hoops and planetary arms of the desk orrery.
	const gears = [];
	let winding = 0;
	const toothAngle = (2 * Math.PI) / 12;
	const ox = -0.82,
		oz = -0.83;
	disc(dark, ox, 0.905, oz, 0.27, 0.071);
	disc(brass, ox, 0.949, oz, 0.24, 0.023);
	disc(timber, ox, 0.98, oz, 0.2, 0.058);
	disc(brass, ox, 1.13, oz, 0.034, 0.3);
	ball(brass, ox, 1.35, oz, 0.092, 0.092, 0.092);
	for (let i = 0; i < 5; i++) {
		const r = 0.13 + 0.037 * i,
			a = 0.65 + 2.2 * i,
			y = 1.22 + i * 0.025;
		torus(ox, y, oz, r, 0.0055, Math.PI / 2, 0, 0);
		const assembly = new T.Group();
		assembly.position.set(ox, y, oz);
		scene.add(assembly);
		function mounted(geo, material, x, height, z, w, h, d) {
			const m = new T.Mesh(geo, material);
			m.position.set(x, height, z);
			m.scale.set(w, h, d);
			assembly.add(m);
			return m;
		}
		mounted(cube, brass, r / 2, 0, 0, r, 0.009, 0.009);
		mounted(cylinder, brass, r, 0.025, 0, 0.006, 0.052, 0.006);
		mounted(sphere, cloth[(i + 1) % 6], r, 0.063, 0, 0.029, 0.029, 0.029);
		assembly.rotation.y = -a;
		gears.push(assembly);
	}
	const crank = mesh(
		new T.TorusGeometry(0.079, 0.008, 8, 40),
		brass,
		ox,
		1.015,
		oz + 0.227
	);
	const knob = new T.Mesh(sphere, dark);
	knob.scale.set(0.021, 0.021, 0.036);
	knob.position.set(0.072, 0, 0.032);
	crank.add(knob);
	crank.userData.action = 'wind';
	knob.userData.action = 'wind';
	targets.push(crank, knob);
	torus(ox, 1.28, oz, 0.32, 0.009, 0.05, -0.35, -0.29);
	box(timber, 0.72, 0.89, -0.47, 0.29, 0.037, 0.1);
	for (const x of [0.624, 0.812])
		box(dark, x, 0.915, -0.47, 0.022, 0.03, 0.068);
	solid(
		cylinder,
		black,
		0.72,
		0.945,
		-0.47,
		0.009,
		0.25,
		0.009,
		0,
		0,
		Math.PI / 2
	);
	solid(
		cylinder,
		brass,
		0.8,
		0.945,
		-0.47,
		0.01,
		0.022,
		0.01,
		0,
		0,
		Math.PI / 2
	);
	// Banker's lamp with green glass shade, polished stem and warm pool of light.
	// Render exposure is shared. Model one 16-candlepower carbon lamp in each fitting.
	// Shade transmission is an estimate: green shade .65, opal globe .52, open reflector .80.
	const electric = 16 * 0.085;
	const lx = 0.91,
		lz = -0.99;
	disc(dark, lx, 0.905, lz, 0.16, 0.065);
	disc(brass, lx, 0.948, lz, 0.13, 0.04);
	disc(brass, lx, 1.15, lz, 0.023, 0.4);
	torus(lx, 1.34, lz, 0.105, 0.013, 0, 0, 0);
	const shade = mesh(
		new T.CylinderGeometry(0.116, 0.116, 0.43, 32, 1, true, 0, Math.PI),
		mat(0x236144, { metalness: 0.24, roughness: 0.22, side: T.DoubleSide }),
		lx,
		1.4,
		lz
	);
	shade.rotation.z = Math.PI / 2;
	const bulb = mat(0xffdfae, { emissive: 0xffc581, emissiveIntensity: 0.48 });
	ball(bulb, lx, 1.375, lz, 0.15, 0.043, 0.055);
	const lamp = new T.PointLight(0xffcf9d, electric * 0.65, 0);
	lamp.name = 'Desk light';
	lamp.position.set(lx, 1.32, lz + 0.03);
	scene.add(lamp);
	const chain = new T.Group();
	scene.add(chain);
	chain.position.set(lx + 0.16, 1.38, lz + 0.025);
	for (let j = 0; j < 12; j++) {
		const bead = new T.Mesh(sphere, brass);
		bead.scale.setScalar(0.007);
		bead.position.y = -0.014 * j;
		chain.add(bead);
	}
	const pull = new T.Mesh(sphere, brass);
	pull.scale.set(0.021, 0.034, 0.021);
	pull.position.y = -0.184;
	chain.add(pull);
	for (const piece of chain.children) {
		piece.userData.action = 'lamp';
		targets.push(piece);
	}
	// Braided flex enters a brass cable grommet behind the lamp.
	const flex = new T.CatmullRomCurve3(
		[
			[lx + 0.1, 0.889, lz - 0.07],
			[lx + 0.15, 0.873, lz - 0.14],
			[lx + 0.11, 0.873, lz - 0.18],
			[lx + 0.13, 0.869, lz - 0.225],
		].map(p => new T.Vector3(...p))
	);
	mesh(new T.TubeGeometry(flex, 18, 0.0034, 6, false), black, 0, 0, 0);
	disc(brass, lx + 0.13, 0.869, lz - 0.225, 0.016, 0.004);
	disc(black, lx + 0.13, 0.872, lz - 0.225, 0.01, 0.002);
	// A brass-stemmed opal pendant provides warm room light above the desk.
	const px = -0.82,
		pz = -1.95;
	disc(brass, px, 3.45, pz, 0.1, 0.06);
	disc(brass, px, 3.22, pz, 0.011, 0.44);
	disc(brass, px, 3.0, pz, 0.066, 0.055);
	ball(
		mat(0xffebc6, { emissive: 0xffdb9c, emissiveIntensity: 1.6 }),
		px,
		2.86,
		pz,
		0.17,
		0.15,
		0.17
	);
	disc(brass, px, 2.86, pz, 0.172, 0.012);
	const pendant = new T.PointLight(0xffcf9d, electric * 0.52, 0);
	pendant.position.set(px, 2.69, pz);
	scene.add(pendant);
	let pullTime = 0;
	let switchPending = false;
	// Daylight falls through the multi-pane casement and casts its shadow across the study.
	scene.add(new T.HemisphereLight(0xffecce, 0xa38f78, 0.75));
	const sun = new T.DirectionalLight(0xffe5c3, 3.7);
	sun.position.set(-3.9, 4.5, -6.8);
	sun.target.position.set(0.2, 0.3, 0.2);
	scene.add(sun, sun.target);
	sun.castShadow = true;
	sun.shadow.radius = 3;
	sun.shadow.mapSize.set(2048, 2048);
	Object.assign(sun.shadow.camera, {
		left: -5,
		right: 5,
		top: 4.3,
		bottom: -4.3,
		far: 18,
	});
	sun.shadow.camera.updateProjectionMatrix();
	sun.shadow.normalBias = 0.012;
	sun.shadow.bias = -0.00012;
	// Heavy figured cloth, drawn to the reveals as in Kipling's study at Bateman's.
	// The pole stands far enough off the wall for the full drop to pass the sill.
	const poleY = 3.214,
		poleZ = -2.972,
		heading = poleY - 0.044;
	const fabric = surface(384, 896, (c, w, h) => {
		c.fillStyle = '#ae7957';
		c.fillRect(0, 0, w, h);
		// Small sprigs woven into the ground rather than printed as a contrasting border.
		c.strokeStyle = 'rgba(92,48,35,0.24)';
		c.fillStyle = 'rgba(224,179,121,0.19)';
		c.lineWidth = 1.1;
		for (let row = -1; row < 25; row++) {
			for (let col = -1; col < 11; col++) {
				const x = 40 * col + (row % 2) * 20,
					y = row * 38;
				c.beginPath();
				c.moveTo(x - 4, y + 9);
				c.quadraticCurveTo(x + 5, y + 1, x + 1, y - 10);
				c.stroke();
				for (const [dx, dy, angle] of [
					[-2, 2, 0.48],
					[4, -3, -0.58],
					[-1, -8, 0.68],
				]) {
					c.beginPath();
					c.ellipse(x + dx, y + dy, 4, 1.6, angle, 0, Math.PI * 2);
					c.fill();
				}
			}
		}
		for (let x = 0; x < w; x += 2) {
			c.fillStyle =
				x % 6 ? 'rgba(255,236,203,.045)' : 'rgba(62,35,24,.07)';
			c.fillRect(x, 0, 1, h);
		}
		for (let y = 0; y < h; y += 3) {
			c.fillStyle = 'rgba(68,34,23,.055)';
			c.fillRect(0, y, w, 1);
		}
		c.fillStyle = 'rgba(83,48,34,.25)';
		for (const y of [17, 19, h - 23]) c.fillRect(0, y, w, 1);
		for (const x of [4, w - 5]) c.fillRect(x, 0, 1, h);
	}).texture;
	const curtain = mat(0xffffff, {
		map: fabric,
		vertexColors: true,
		side: T.DoubleSide,
		roughness: 0.98,
	});
	for (const [outer, side, width, hem] of [
		[-3.54, 1, 0.47, 0.022],
		[-0.55, -1, 0.45, 0.027],
	]) {
		const pleats = 6;
		const geometry = new T.PlaneGeometry(1, 1, 104, 44);
		const positions = geometry.attributes.position,
			uv = geometry.attributes.uv;
		const colours = new Float32Array(positions.count * 3);
		for (let i = 0; i < positions.count; i++) {
			const u = side > 0 ? uv.getX(i) : 1 - uv.getX(i),
				drop = 1 - uv.getY(i);
			// At the heading each pinch hangs from a ring. Further down, neighbouring
			// pleats fall into broad rolls; the doubled hem spreads and weighs them down.
			const release = Math.sin((drop * Math.PI) / 2);
			const wave = Math.PI * 2 * pleats * u;
			const phase =
				wave +
				release *
					(1.2 * Math.sin(5 * u + side + 2 * drop) +
						0.55 * Math.sin(13 * u - 3 * drop));
			const pinch = (1 - Math.cos(phase)) / 2;
			const roll =
				(1 -
					Math.cos(
						Math.PI *
							2 *
							(2.65 * u +
								0.17 * Math.sin(4 * u + side + 1.7 * drop) +
								0.07 * side)
					)) /
				2;
			const prominence = 0.5 + 0.5 * Math.sin(12 * u + side);
			const narrow = (1 - 0.84 * release) * pinch;
			const broad = release * (0.52 + 0.48 * prominence) * roll;
			const fold = narrow + broad;
			const hemTurn = Math.exp(-(((1 - drop) / 0.026) ** 2));
			const z =
				poleZ -
				0.016 +
				0.097 * narrow +
				0.066 * broad +
				0.004 * hemTurn +
				0.005 * release * Math.sin(9 * u + side);
			const bias = Math.sin(Math.PI * drop);
			const lead = side > 0 ? 0.067 : 0.041;
			const x =
				outer +
				side *
					(u * (width + (side > 0 ? 0.135 : 0.102) * drop) -
						lead * bias * (0.3 + 0.7 * u) +
						0.022 * release * Math.sin(7 * u + 2.5 * drop + side));
			const sag = (0.011 * (1 - Math.cos(wave))) / 2;
			const y =
				heading +
				drop * (hem - heading) -
				sag * (1 - drop) ** 5 +
				drop ** 3 * (0.006 * Math.sin(8 * u + side) + 0.004 * roll);
			positions.setXYZ(i, x, y, z);
			// Ambient occlusion between the compressed folds; direct light still
			// follows the cloth normals as the weather and room lighting change.
			const shade = 0.69 + 0.31 * Math.min(1, fold);
			colours.set([shade, shade, shade], i * 3);
		}
		geometry.setAttribute('color', new T.BufferAttribute(colours, 3));
		geometry.computeVertexNormals();
		mesh(geometry, curtain, 0, 0, 0).name = 'Drawn window curtain';
		for (let i = 0; i <= pleats; i++) {
			const x = outer + (side * width * i) / pleats;
			torus(x, poleY, poleZ, 0.029, 0.0035, 0, Math.PI / 2, 0, brass);
			// A wire hook links the bottom of each ring to a pinch in the heading.
			box(
				brass,
				x,
				poleY - 0.036,
				poleZ - 0.009,
				0.004,
				0.023,
				0.004,
				Math.PI / 4
			);
		}
	}
	solid(
		cylinder,
		dark,
		-2.05,
		poleY,
		poleZ,
		0.021,
		3.22,
		0.021,
		0,
		0,
		Math.PI / 2
	);
	for (const [x, side] of [
		[-3.66, -1],
		[-0.44, 1],
	]) {
		solid(
			cylinder,
			brass,
			x,
			poleY,
			poleZ,
			0.024,
			0.021,
			0.024,
			0,
			0,
			Math.PI / 2
		);
		ball(dark, x + side * 0.032, poleY, poleZ, 0.032, 0.038, 0.038);
		const bracketX = x - side * 0.048;
		solid(
			cylinder,
			brass,
			bracketX,
			poleY - 0.022,
			-3.317,
			0.035,
			0.018,
			0.035,
			Math.PI / 2
		);
		solid(
			cylinder,
			brass,
			bracketX,
			poleY - 0.022,
			(poleZ - 3.32) / 2,
			0.009,
			poleZ + 3.32,
			0.009,
			Math.PI / 2
		);
	}
	// The writing table holds two clothbound chapbooks and one sealed envelope.
	const writingTop = 0.755;
	box(timber, 3.35, writingTop - 0.036, 0.16, 0.87, 0.072, 2.18);
	for (const x of [3.02, 3.68])
		for (const z of [-0.82, 1.13])
			box(dark, x, 0.343, z, 0.055, 0.682, 0.055);
	for (const x of [3.02, 3.68]) box(trim, x, 0.66, 0.16, 0.045, 0.06, 2.0);
	const blotter = mat(0x525647, { map: hide });
	box(blotter, 3.27, writingTop + 0.003, 0.19, 0.54, 0.006, 0.72);
	// A working plot with a ruled graticule, observation crosses and one corrected sight.
	const note = surface(960, 730, (c, w, h) => {
		c.fillStyle = '#e7dbb8';
		c.fillRect(0, 0, w, h);
		c.fillStyle = '#222820';
		c.font = 'bold 34px Georgia';
		c.fillText('Meridian observations', 55, 65);
		c.font = 'italic 19px Georgia';
		c.fillText('Reduction of the afternoon sight', 56, 96);
		c.strokeStyle = '#80765f';
		c.lineWidth = 2;
		for (let x = 65; x < 915; x += 42) {
			c.beginPath();
			c.moveTo(x, 121);
			c.lineTo(x, 584);
			c.stroke();
		}
		for (let y = 122; y < 592; y += 33) {
			c.beginPath();
			c.moveTo(64, y);
			c.lineTo(905, y);
			c.stroke();
		}
		c.strokeStyle = '#334238';
		c.lineWidth = 4;
		c.beginPath();
		c.moveTo(68, 521);
		c.bezierCurveTo(247, 352, 476, 144, 756, 216);
		c.stroke();
		c.strokeStyle = '#957451';
		c.setLineDash([7, 9]);
		c.beginPath();
		c.moveTo(500, 230);
		c.quadraticCurveTo(650, 164, 820, 240);
		c.stroke();
		c.setLineDash([]);
		c.font = 'italic 28px Georgia';
		c.fillStyle = '#363b32';
		for (const [x, y, t] of [
			[167, 429, 'I'],
			[344, 294, 'II'],
			[539, 213, 'III'],
			[747, 215, 'IV'],
		] as const) {
			c.beginPath();
			c.moveTo(x - 7, y);
			c.lineTo(x + 7, y);
			c.moveTo(x, y - 7);
			c.lineTo(x, y + 7);
			c.stroke();
			c.fillText(t, x + 12, y - 10);
		}
		c.font = 'italic bold 29px Georgia';
		c.fillText('Repeat the fourth sight before transcribing.', 77, 642);
		c.font = '18px Georgia';
		c.fillText('FIELD SHEET   /   IV', 700, 684);
	}).texture;
	const under = picture(
		3.27,
		writingTop + 0.009,
		0.15,
		0.44,
		0.31,
		paper.map || note,
		-Math.PI / 2
	);
	under.rotateZ(-1.43);
	const draft = picture(
		3.26,
		writingTop + 0.012,
		0.19,
		0.443,
		0.314,
		note,
		-Math.PI / 2
	);
	draft.rotateZ(-1.52);
	draft.material.roughness = 1;
	draft.name = 'Meridian field sheet';
	under.name = 'Lower field sheet';
	const hinge = new T.Vector3(3.3, writingTop + 0.026, 0.27);
	for (const tip of [
		[3.207, writingTop + 0.014, 0.211],
		[3.234, writingTop + 0.014, 0.165],
	]) {
		const end = new T.Vector3(...tip),
			direction = end.clone().sub(hinge);
		const arm = mesh(
			new T.CylinderGeometry(0.004, 0.0014, direction.length(), 12),
			brass,
			0,
			0,
			0
		);
		arm.position.copy(hinge).add(end).multiplyScalar(0.5);
		arm.quaternion.setFromUnitVectors(
			new T.Vector3(0, 1, 0),
			direction.normalize()
		);
	}
	ball(brass, hinge.x, hinge.y, hinge.z, 0.012, 0.005, 0.012);
	const ink = mat(0x283c39, { roughness: 0.23 });
	box(ink, 3.45, writingTop + 0.024, 0.487, 0.062, 0.048, 0.062);
	disc(brass, 3.45, writingTop + 0.053, 0.487, 0.024, 0.014);
	disc(black, 3.45, writingTop + 0.061, 0.487, 0.015, 0.003);
	solid(
		cylinder,
		black,
		3.24,
		writingTop + 0.012,
		0.435,
		0.005,
		0.155,
		0.005,
		0,
		0,
		Math.PI / 2
	);
	solid(
		cylinder,
		brass,
		3.33,
		writingTop + 0.012,
		0.435,
		0.005,
		0.025,
		0.005,
		0,
		0,
		Math.PI / 2
	);
	function coverArtwork(title, i, letter) {
		return surface(512, 700, (c, w, h) => {
			c.fillStyle = letter ? '#e7d5ad' : bindings[i % bindings.length];
			c.fillRect(0, 0, w, h);
			c.strokeStyle = letter ? '#927c61' : '#b9a16e';
			c.lineWidth = 4;
			if (letter) {
				c.beginPath();
				c.moveTo(0, 40);
				c.lineTo(256, 326);
				c.lineTo(512, 40);
				c.stroke();
				c.fillStyle = '#883c30';
				c.beginPath();
				c.arc(256, 314, 29, 0, 7);
				c.fill();
			} else {
				c.strokeRect(24, 24, w - 48, h - 48);
				c.strokeRect(33, 33, w - 66, h - 66);
			}
			c.fillStyle = letter ? '#4d4537' : '#eadab0';
			c.textAlign = 'center';
			c.font = 'italic 48px Georgia';
			const lines = wrap(c, title, w - 100);
			lines.forEach((l, j) =>
				c.fillText(l, w / 2, (letter ? 475 : 270) + j * 55)
			);
			if (!letter) {
				c.font = '22px Georgia';
				c.fillText(profile.author.toUpperCase(), w / 2, 582);
			}
		}).texture;
	}
	const stacks = [0, 0, 0];
	const manuscripts = archive.flatMap(entry =>
		entry.manuscript ? [{ title: entry.title, ...entry.manuscript }] : []
	);
	manuscripts.forEach(({ title, paragraphs, letter }, i) => {
		const slot = i % 3,
			ed = edition(
				paginate(title, paragraphs),
				letter ? 0.00055 : 0.0012
			);
		const z = [-0.67, -0.32, 0.93][slot],
			h = ed.depth,
			top = writingTop + stacks[slot];
		const body = mesh(
			cube,
			letter ? paper : cloth[i % cloth.length],
			3.4,
			top + h / 2,
			z
		);
		stacks[slot] += h + 0.0005;
		body.scale.set(0.47, h, 0.34);
		const cover = picture(
			3.4,
			top + 0.0001 + h,
			z,
			0.34,
			0.47,
			coverArtwork(title, i, letter),
			-Math.PI / 2
		);
		cover.rotateZ(-Math.PI / 2);
		cover.userData.edition = ed;
		cover.userData.title = title;
		cover.userData.letter = letter;
		cover.userData.body = body;
		targets.push(cover);
	});
	// A local-time clock with the site's Time Eye engraved below its hands.
	const clockFace = surface(640, 640, c => {
		c.fillStyle = '#e9dfbc';
		c.fillRect(0, 0, 640, 640);
		c.translate(320, 320);
		for (let i = 0; i < 60; i++) {
			c.save();
			c.rotate((i * Math.PI) / 30);
			c.fillStyle = '#38382c';
			c.fillRect(-2, -287, 4, i % 5 === 0 ? 25 : 9);
			c.restore();
		}
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		c.font = '36px Georgia';
		for (let i = 1; i <= 12; i++)
			c.fillText(
				String(i),
				235 * Math.sin((i * Math.PI) / 6),
				-235 * Math.cos((i * Math.PI) / 6)
			);
		c.drawImage(logo, -logo.width / 2, 57);
	}).texture;
	const clock = new T.Group();
	scene.add(clock);
	clock.position.set(3.72, 1.99, 0.15);
	clock.rotation.y = -Math.PI / 2;
	const dial = new T.Mesh(
		new T.CircleGeometry(0.335, 72),
		mat(0xffffff, { map: clockFace })
	);
	clock.add(dial);
	const bezel = new T.Mesh(new T.TorusGeometry(0.34, 0.024, 12, 72), brass);
	clock.add(bezel);
	function hand(length, width, instrument = clock) {
		const pivot = new T.Group(),
			needle = new T.Mesh(cube, black);
		needle.position.y = length * 0.42;
		needle.scale.set(width, length, 0.007);
		pivot.add(needle);
		pivot.position.z = 0.013 + width;
		instrument.add(pivot);
		return pivot;
	}
	const hourHand = hand(0.17, 0.022),
		minuteHand = hand(0.239, 0.013);
	// Two panel meters flank the clock above the writing table.
	function panelMeter(z, title, marks, divisions) {
		const group = new T.Group();
		scene.add(group);
		group.name = title;
		group.position.set(3.71, 2.62, z);
		group.rotation.y = -Math.PI / 2;
		const face = surface(512, 512, c => {
			c.fillStyle = '#e9dfbc';
			c.fillRect(0, 0, 512, 512);
			c.translate(256, 256);
			c.strokeStyle = c.fillStyle = '#38382c';
			c.lineWidth = 2;
			c.beginPath();
			c.arc(0, 0, 184, -Math.PI * 0.75, -Math.PI * 0.25);
			c.stroke();
			const sweep = Math.PI / 2;
			for (let i = 0; i <= divisions; i++) {
				c.save();
				c.rotate(-sweep / 2 + (sweep * i) / divisions);
				c.fillRect(-1.5, -184, 3, i % 5 === 0 ? 14 : 7);
				c.restore();
			}
			c.textAlign = 'center';
			c.textBaseline = 'middle';
			c.font = '23px Georgia';
			for (const [fraction, text] of marks) {
				const a = (fraction - 0.5) * sweep;
				c.fillText(text, 215 * Math.sin(a), -215 * Math.cos(a));
			}
			c.font = 'small-caps 42px Georgia';
			c.fillText(title, 0, 83);
			if (title === 'Accumulator') {
				c.font = '19px Georgia';
				c.fillText('PER CENT', 0, 124);
				c.textAlign = 'left';
				c.fillText('N/R', -217, 0);
			}
		}).texture;
		const housing = new T.Mesh(
			new T.CylinderGeometry(0.19, 0.19, 0.09, 64),
			dark
		);
		housing.rotation.x = Math.PI / 2;
		housing.position.z = -0.046;
		group.add(housing);
		group.add(
			new T.Mesh(
				new T.CircleGeometry(0.182, 64),
				mat(0xffffff, { map: face })
			)
		);
		group.add(new T.Mesh(new T.TorusGeometry(0.183, 0.007, 12, 64), brass));
		const pointer = hand(0.135, 0.004, group);
		const cap = new T.Mesh(sphere, brass);
		cap.scale.setScalar(0.017);
		cap.position.z = 0.024;
		group.add(cap);
		return (fraction: number | null) => {
			pointer.rotation.z =
				fraction === null
					? Math.PI / 2
					: ((0.5 - fraction) * Math.PI) / 2;
		};
	}
	const charge = panelMeter(
		-0.7,
		'Accumulator',
		[
			[0, '0'],
			[0.5, '50'],
			[1, '100'],
		],
		20
	);
	const line = panelMeter(
		1.02,
		'Telegraph',
		[
			[0, 'Offline'],
			[1, 'Online'],
		],
		1
	);
	const meterEvents = new AbortController();
	const meterOptions = { signal: meterEvents.signal };
	const readLine = () => line(navigator.onLine ? 1 : 0);
	readLine();
	window.addEventListener('online', readLine, meterOptions);
	window.addEventListener('offline', readLine, meterOptions);
	charge(null);
	type Battery = EventTarget & { readonly level: number };
	const device = navigator as Navigator & {
		getBattery?: () => Promise<Battery>;
	};
	device
		.getBattery?.()
		.then(battery => {
			if (meterEvents.signal.aborted) return;
			const readCharge = () =>
				charge(
					Number.isFinite(battery.level) &&
						battery.level >= 0 &&
						battery.level <= 1
						? battery.level
						: null
				);
			readCharge();
			battery.addEventListener('levelchange', readCharge, meterOptions);
		})
		.catch(() => {
			/* The browser can withhold the battery reading. */
		});
	const page = surface(1536, 864, () => {}),
		angle = -1.17;
	const folioX = 0.04,
		folioY = 1.018,
		folioZ = -0.64;
	box(leather, folioX, folioY - 0.027, folioZ, 0.99, 0.588, 0.048, angle);
	// The sloping folio rests on a lectern with solid triangular cheeks.
	for (const x of [-0.32, 0.4]) {
		const cheek = new T.Shape();
		cheek.moveTo(-0.22, 0);
		cheek.lineTo(0.22, 0);
		cheek.lineTo(-0.22, 0.185);
		cheek.closePath();
		const rest = mesh(
			new T.ExtrudeGeometry(cheek, { depth: 0.026, bevelEnabled: false }),
			dark,
			x,
			0.872,
			-0.64
		);
		rest.rotation.y = -Math.PI / 2;
	}
	measure.font = '39px Georgia';
	const folioOffsets = [0];
	for (const entry of archive) {
		const parts = Math.max(
			1,
			Math.ceil(
				wrap(measure, entry.description || entry.title, 648).length / 10
			)
		);
		folioOffsets.push(folioOffsets[folioOffsets.length - 1] + parts);
	}
	const folioLeaves = folioOffsets[archive.length],
		folioDepth = folioLeaves * leafCaliper;
	// Each gathering bows away from the sewn spine and tapers toward its fore-edge.
	function paperSurface(layer) {
		const geo = new T.PlaneGeometry(0.955, 0.55, 64, 8),
			pos = geo.attributes.position;
		for (let i = 0; i < pos.count; i++) {
			const x = pos.getX(i),
				y = pos.getY(i),
				u = Math.abs(x) / 0.4775;
			const arch = 0.066 * (1 - Math.exp(-u * 11)) * (1 - u * 0.86);
			pos.setXYZ(
				i,
				x * (0.989 + 0.011 * layer),
				y * (0.992 + 0.008 * layer),
				layer * (arch + folioDepth) +
					0.003 * Math.sin(y * 7 + x * 3) * u * layer
			);
		}
		geo.computeVertexNormals();
		return geo;
	}
	const visibleGatherings = Math.min(22, folioLeaves);
	for (let i = 0; i < visibleGatherings; i++) {
		const leaf = mesh(
			paperSurface(i / visibleGatherings),
			mat(i % 4 === 0 ? 0xd3c7a9 : 0xe0d3ae),
			folioX,
			folioY + 0.013,
			folioZ + 0.012
		);
		leaf.rotation.x = angle;
	}
	const book = mesh(
		paperSurface(1),
		mat(0xffffff, { map: page.texture, roughness: 0.94 }),
		folioX,
		folioY + 0.013,
		folioZ + 0.012
	);
	book.rotation.x = angle;
	targets.push(book);
	let index = Math.max(
			0,
			archive.findIndex(e => e.year === initialYear)
		),
		part = 0,
		pageCount = 1;
	function wrap(c, text, max) {
		const lines = [];
		let line = '';
		for (const word of text.split(/\s+/)) {
			const next = line ? line + ' ' + word : word;
			if (line && c.measureText(next).width > max) {
				lines.push(line);
				line = word;
			} else line = next;
		}
		lines.push(line);
		return lines;
	}
	function printBook() {
		const c = page.ctx,
			e = archive[index];
		c.fillStyle = '#f2e6c9';
		c.fillRect(0, 0, 1536, 864);
		const fold = c.createLinearGradient(650, 0, 809, 0);
		fold.addColorStop(0, '#f2e6c9');
		fold.addColorStop(0.67, '#deceac');
		fold.addColorStop(0.74, '#ad9979');
		fold.addColorStop(0.78, '#e2d2af');
		fold.addColorStop(1, '#f2e6c9');
		c.fillStyle = fold;
		c.fillRect(650, 0, 159, 864);
		c.fillStyle = '#675438';
		c.font = '27px monospace';
		c.fillText(profile.author.toUpperCase(), 62, 82);
		c.fillText(profile.host.toUpperCase() + '  /  ARCHIVE', 818, 82);
		c.strokeStyle = '#a78b62';
		for (const x of [62, 818]) {
			c.beginPath();
			c.moveTo(x, 110);
			c.lineTo(x + 650, 110);
			c.stroke();
		}
		c.fillStyle = '#54372c';
		c.font = 'italic 38px Georgia';
		c.fillText(e.month + ' ' + e.year, 62, 205);
		c.fillStyle = '#282a24';
		let size = 66,
			titleLines;
		do {
			c.font = size + 'px Georgia';
			titleLines = wrap(c, e.title, 648);
			if (titleLines.length * size * 1.13 < 415) break;
			size -= 4;
		} while (size > 28);
		titleLines.forEach((l, i) => c.fillText(l, 62, 318 + i * size * 1.13));
		c.font = '39px Georgia';
		const lines = wrap(c, e.description || e.title, 648),
			per = 10;
		pageCount = Math.max(1, Math.ceil(lines.length / per));
		part = Math.max(0, Math.min(part, pageCount - 1));
		lines
			.slice(part * per, (part + 1) * per)
			.forEach((l, i) => c.fillText(l, 818, 201 + i * 49));
		c.fillStyle = '#745d42';
		c.font = '25px monospace';
		c.fillText('ENTRY ' + (index + 1) + ' / ' + archive.length, 62, 717);
		if (pageCount > 1)
			c.fillText('PAGE ' + (part + 1) + ' / ' + pageCount, 818, 717);
		c.font = 'italic 24px Georgia';
		c.textAlign = 'right';
		c.fillText(String(2 * (folioOffsets[index] + part) + 2), 1468, 799);
		c.textAlign = 'left';
		c.fillText(String(2 * (folioOffsets[index] + part) + 1), 62, 799);
		page.texture.needsUpdate = true;
	}
	printBook();
	// Static repeated meshes share draw calls, including book bindings and mouldings.
	for (const [geo, materials] of batches)
		for (const [m, matrices] of materials) {
			const inst = new T.InstancedMesh(geo, m, matrices.length);
			matrices.forEach((matrix, i) => inst.setMatrixAt(i, matrix));
			scene.add(inst);
		}
	scene.traverse(o => {
		if (o.isMesh) {
			o.castShadow = true;
			o.receiveShadow = true;
		}
	});
	book.castShadow = false;
	book.receiveShadow = false;
	let rigHeight = 0;
	let yaw = 0,
		pitch = 0;
	function enterDoorway() {
		const eye = [-1.6, 1.65, 2.08],
			at = [0.1, 1.35, -1.49];
		if (session) {
			rig.position.set(eye[0], rigHeight, eye[2]);
			rig.rotation.y = Math.atan2(eye[0] - at[0], eye[2] - at[2]);
		} else {
			camera.position.fromArray(eye);
			camera.rotation.order = 'YXZ';
			camera.lookAt(...at);
			yaw = camera.rotation.y;
			pitch = camera.rotation.x;
		}
	}
	const held = new T.Group();
	scene.add(held);
	held.visible = false;
	const sheet = surface(1536, 864, () => {}),
		heldPaper = mat(0xffffff, { map: sheet.texture });
	const spread = new T.Mesh(new T.PlaneGeometry(0.62, 0.35), heldPaper);
	const boards = new T.Mesh(new T.BoxGeometry(0.64, 0.37, 0.021), leather);
	boards.position.z = -0.014;
	const leftBlock = new T.Mesh(cube, paper),
		rightBlock = new T.Mesh(cube, paper);
	const openFormat = new T.Group();
	held.add(openFormat);
	openFormat.add(boards, leftBlock, rightBlock, spread);
	targets.push(spread);
	let source = null,
		spreads = [],
		spreadIndex = 0,
		leaf = null,
		leafTime = 0,
		leafDir = 1,
		transfer = null;
	function printHeld() {
		const ed = source.userData.edition;
		const leaves = Math.ceil(ed.pages / 2);
		for (const [block, side, count] of [
			[leftBlock, -1, spreadIndex],
			[rightBlock, 1, leaves - spreadIndex],
		]) {
			const depth = count * leafCaliper;
			block.visible = count > 0;
			block.scale.set(0.307, 0.346, Math.max(0.00001, depth));
			block.position.set(
				side * 0.155,
				0,
				-leaves * leafCaliper + depth / 2
			);
		}
		boards.scale.z = ed.cover / 0.021;
		boards.position.z = -leaves * leafCaliper - ed.cover / 2;
		const c = sheet.ctx,
			entry = spreads[spreadIndex];
		c.fillStyle = source.userData.letter ? '#f7edda' : '#f1e4c6';
		c.fillRect(0, 0, 1536, 864);
		const gradient = c.createLinearGradient(695, 0, 804, 0);
		gradient.addColorStop(0, '#0000');
		gradient.addColorStop(0.64, '#7f623950');
		gradient.addColorStop(1, '#0000');
		c.fillStyle = gradient;
		c.fillRect(695, 0, 109, 864);
		for (let j = 0; j < entry.pages.length; j++) {
			const x = 58 + j * 768;
			c.fillStyle = '#756348';
			c.font = '24px Georgia';
			c.fillText(entry.label, x, 62, 648);
			c.strokeStyle = '#b29e79';
			c.beginPath();
			c.moveTo(x, 83);
			c.lineTo(x + 645, 83);
			c.stroke();
			c.fillStyle = '#292b25';
			c.font = '35px Georgia';
			entry.pages[j].forEach((line, i) =>
				c.fillText(line, x, 152 + i * 45)
			);
			c.font = '23px Georgia';
			c.fillText(String(2 * spreadIndex + j + 1), x, 821);
		}
		sheet.texture.needsUpdate = true;
	}
	function finishLeaf() {
		if (!leaf) return;
		leaf.parent.remove(leaf);
		leaf.geometry.dispose();
		leaf.material.map.dispose();
		leaf.material.dispose();
		leaf = null;
	}
	function turnPaper(parent, canvas, width, height, direction) {
		sound?.paper(parent.getWorldPosition(contact));
		finishLeaf();
		const image = surface(768, 864, c =>
			c.drawImage(
				canvas,
				direction > 0 ? 768 : 0,
				0,
				768,
				864,
				0,
				0,
				768,
				864
			)
		);
		const geo = new T.PlaneGeometry(width / 2, height);
		geo.translate((direction * width) / 4, 0, 0);
		leaf = new T.Mesh(
			geo,
			mat(0xfffffa, { map: image.texture, side: T.DoubleSide })
		);
		leaf.name = 'Turning leaf';
		parent.add(leaf);
		leaf.position.z = 0.003;
		leafTime = performance.now();
		leafDir = direction;
	}
	function returnItem() {
		if (!source) return;
		transfer = null;
		finishLeaf();
		source.visible = source.userData.body.visible = true;
		source = null;
		held.visible = false;
		scene.attach(held);
	}
	// The empty bays between shelves are storage space too.
	const bookcaseBounds = new T.Box3(
		new T.Vector3(shelfX - 1.22, 0, shelfZ - 0.29),
		new T.Vector3(shelfX + 1.22, 3.02, shelfZ + 0.29)
	);
	// Check the whole spread, including the sightline to its edges. A centre ray
	// alone misses a shelf lip or lamp crossing the corner of a readable page.
	function readingClearance(eye, center, orientation, width, height) {
		const probe = new T.Raycaster(),
			origin = new T.Vector3(),
			offset = new T.Vector3();
		eye.getWorldPosition(origin);
		let fraction = 1;
		for (const u of [-0.5, 0, 0.5]) {
			for (const v of [-0.5, 0, 0.5]) {
				offset
					.set(u * width, v * height, 0)
					.applyQuaternion(orientation)
					.add(center)
					.sub(origin);
				const reach = offset.length();
				probe.set(origin, offset.normalize());
				probe.far = reach + 0.04;
				const shelf = probe.ray.intersectBox(bookcaseBounds, offset);
				const available = Math.min(
					firstSolidHit(probe)?.distance ?? Infinity,
					shelf ? origin.distanceTo(shelf) : Infinity
				);
				fraction = Math.min(fraction, (available - 0.04) / reach);
			}
		}
		return T.MathUtils.clamp(fraction, 0.1, 1);
	}
	function openItem(obj, controller) {
		returnItem();
		source = obj;
		handling(obj, false);
		const { title, year, body } = obj.userData;
		obj.visible = body.visible = false;
		spreads = obj.userData.edition.spreads;
		boards.material = obj.userData.letter ? paper : body.material;
		const ed = obj.userData.edition;
		openFormat.scale.set(
			year ? (2 * ed.width) / 0.64 : 1,
			year ? ed.height / 0.37 : 1,
			1
		);
		spreadIndex = 0;
		held.visible = true;
		printHeld();
		held.scale.setScalar(1);
		const eye = session ? renderer.xr.getCamera() : camera;
		const width = 0.64 * openFormat.scale.x,
			height = 0.37 * openFormat.scale.y;
		let inHand = false;
		if (controller && renderer.xr.getSession().inputSources.length > 1) {
			controller.add(held);
			held.position.set(0, 0.075, -0.21);
			held.rotation.set(-0.6, 0, 0);
			held.scale.setScalar(0.77);
			inHand =
				readingClearance(
					eye,
					held.getWorldPosition(new T.Vector3()),
					held.getWorldQuaternion(new T.Quaternion()),
					width * 0.77,
					height * 0.77
				) === 1;
		}
		if (!inHand) {
			scene.add(held);
			eye.getWorldQuaternion(held.quaternion);
			const origin = eye.getWorldPosition(new T.Vector3());
			const distance = session
				? 0.62
				: Math.max(
						0.58,
						(width * 0.56) /
							(Math.tan(T.MathUtils.degToRad(camera.fov / 2)) *
								camera.aspect)
					);
			held.position
				.set(0, -0.055, -distance)
				.applyQuaternion(held.quaternion)
				.add(origin);
			const clearance = readingClearance(
				eye,
				held.position,
				held.quaternion,
				width,
				height
			);
			held.position.lerp(origin, 1 - clearance);
			held.scale.setScalar(clearance);
		}
		const end = held.position.clone();
		const origin = held.parent.worldToLocal(
			obj.getWorldPosition(new T.Vector3())
		);
		transfer = {
			from: origin,
			to: end,
			size: held.scale.x,
			start: performance.now(),
			returning: false,
		};
		held.position.copy(origin);
		held.scale.multiplyScalar(0.65);
	}
	function shelve() {
		if (!source) return;
		const home = held.parent.worldToLocal(
			source.getWorldPosition(new T.Vector3())
		);
		transfer = {
			from: held.position.clone(),
			to: home,
			size: held.scale.x,
			start: performance.now(),
			returning: true,
		};
	}
	const ray = new T.Raycaster();
	const floorTarget = new T.Mesh(
		new T.PlaneGeometry(7.6, 6.6),
		new T.MeshBasicMaterial({ visible: false })
	);
	floorTarget.rotation.x = -Math.PI / 2;
	floorTarget.position.y = 0.012;
	scene.add(floorTarget);
	targets.push(floorTarget);
	function walk(point) {
		const x = T.MathUtils.clamp(point.x, -3.55, 3.55);
		// Leave an arm's length of reading space along the front and ends of the bookcase.
		const nearBookcase = Math.abs(x - shelfX) < 1.22 + 0.45;
		const z = T.MathUtils.clamp(
			point.z,
			nearBookcase ? bookcaseBounds.max.z + 0.75 : -2.65,
			3.1
		);
		if (
			Math.hypot(x - basket.position.x, z - basket.position.z) < 0.31 ||
			(Math.abs(x) < 1.45 && z > -1.38 && z < -0.12) ||
			(x > 2.85 && z > -0.99 && z < 1.36) ||
			Math.hypot(x - terrestrial.stand.position.x, z - terrestrial.stand.position.z) < 0.49 ||
			seats.some(
				seat =>
					Math.abs(x - seat.x) < 0.29 && Math.abs(z - seat.z) < 0.28
			)
		)
			return;
		if (session) {
			rig.position.set(x, rigHeight, z);
		} else camera.position.set(x, 1.61, z);
	}
	function mechanismAtRay() {
		if (source) return null;
		const hit = ray.intersectObjects(
			targets.filter(o => o.visible && o !== spread),
			false
		)[0];
		if (!hit) return null;
		const data = hit.object.userData;
		return data.chartDrawer ||
			data.drawer !== undefined ||
			data.action === 'globe' ||
			data.action === 'wind' ||
			data.action === 'lamp'
			? hit
			: null;
	}
	function paperAtRay() {
		return ray.intersectObject(source ? spread : book, false)[0];
	}
	function dragLeaf(from, controller = null) {
		if (!from) return false;
		const to = paperAtRay();
		if (
			!to ||
			to.object !== from.object ||
			Math.abs(to.uv.x - from.uv.x) < 0.16
		)
			return false;
		if (
			(from.uv.x > 0.55 && to.uv.x < from.uv.x) ||
			(from.uv.x < 0.45 && to.uv.x > from.uv.x)
		) {
			pick(controller, from);
			return true;
		}
		return false;
	}
	function firstSolidHit(ray) {
		return ray.intersectObjects(scene.children, true).find(h => {
			if (!h.object.isMesh || h.object === floorTarget) return false;
			for (let p = h.object; p; p = p.parent)
				if (!p.visible || p === rig || p === held) return false;
			return true;
		});
	}
	function pick(controller = null, selectedHit = null) {
		const hit =
			selectedHit ||
			ray.intersectObjects(
				source
					? [spread]
					: targets.filter(o => o.visible && o !== spread),
				false
			)[0];
		if (!hit) return;
		if (!source) {
			// Prevent reaching through a desk or a shelf to an object on the far side.
			const solidHit = firstSolidHit(ray);
			if (solidHit && solidHit.distance + 0.018 < hit.distance) return;
		}
		if (source) {
			const u = hit.uv.x;
			if (Math.abs(u - 0.5) < 0.095) {
				shelve();
				return;
			}
			const direction = u > 0.5 ? 1 : -1,
				next = spreadIndex + direction;
			if (next < 0 || next >= spreads.length) {
				shelve();
				return;
			}
			turnPaper(openFormat, sheet.ctx.canvas, 0.62, 0.35, direction);
			spreadIndex = next;
			printHeld();
			return;
		}
		const obj = hit.object,
			data = obj.userData;
		if (data.chartDrawer) {
			data.chartDrawer.open = !data.chartDrawer.open;
			return;
		}
		if (obj === floorTarget) {
			walk(hit.point);
			return;
		}
		if (data.drawer !== undefined) {
			const drawer = drawers[data.drawer];
			drawer.open = !drawer.open;
			return;
		}
		if (data.year || data.title) {
			openItem(obj, controller);
			return;
		}
		if (data.action === 'sit') {
			const { x, z, angle, desk } = data.seat;
			if (session) {
				rig.position.set(x, rigHeight - 0.43, z);
				rig.rotation.y = angle;
			} else {
				camera.position.set(x, 1.21, z);
				camera.lookAt(
					desk ? 0.04 : 3.35,
					desk ? 1.03 : 0.76,
					desk ? -0.64 : 0.19
				);
				yaw = camera.rotation.y;
				pitch = camera.rotation.x;
			}
			return;
		}
		if (data.action === 'leave') {
			if (session) session.end();
			else controls.leave();
			return;
		}
		if (data.action === 'globe') {
			terrestrial.spin(Math.PI / 9);
			return;
		}
		if (data.action === 'wind') {
			winding = Math.min(9, winding + 2.6);
			return;
		}
		if (data.action === 'bureau-light') {
			sound?.switchSound(obj.getWorldPosition(contact), false);
			switchBureau();
			return;
		}
		if (data.action === 'lamp') {
			if (pullTime) return;
			sound?.switchSound(obj.getWorldPosition(contact), true);
			switchPending = true;
			pullTime = performance.now();
			return;
		}
		if (obj === book) {
			const direction = hit.uv.x > 0.5 ? 1 : -1;
			const next = index + direction;
			if (direction > 0 && part + 1 < pageCount) part++;
			else if (direction < 0 && part > 0) part--;
			else if (next >= 0 && next < archive.length) {
				index = next;
				part = direction > 0 ? 0 : Infinity;
			} else return;
			turnPaper(book, page.ctx.canvas, 0.955, 0.55, direction);
			printBook();
		}
	}
	// Rain and snow fall just outside the casement.
	const outdoors = surface(768, 384, () => {});
	outdoors.texture.name = 'Lake weather';
	function snowflakes() {
		const vertices = [],
			indices = [];
		let seed = 131;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		for (let i = 0; i < 125; i++) {
			const x = (random() - 0.5) * 3.8,
				y = random() * 3.2,
				z = -random() * 0.78;
			const radius = 0.004 + random() * 0.006,
				length = radius * 1.7;
			const k = vertices.length / 3;
			vertices.push(
				x - radius,
				y,
				z,
				x + radius,
				y,
				z,
				x + radius,
				y + length,
				z,
				x - radius,
				y + length,
				z
			);
			indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
		}
		const geo = new T.BufferGeometry();
		geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		const material = new T.MeshBasicMaterial({
			color: 0xc6d5dd,
			side: T.DoubleSide,
		});
		return [0, 1].map(() => {
			const o = mesh(geo, material, -2.04, 0, -3.82);
			o.visible = false;
			o.castShadow = o.receiveShadow = false;
			return o;
		});
	}
	const snow = snowflakes();
	const bureau = buildChartBureau({
		T,
		scene,
		clock,
		oak,
		brass,
		black,
		paper,
		mat,
		surface,
		boardGeometry,
		targets,
	});
	// Wired swing-arm bracket on the left upright, above the seated writer's hand.
	const joint = (x, y, z, r) => {
		const part = mesh(sphere, brass, x, y, z);
		part.scale.setScalar(r);
		return part;
	};
	function tubeBetween(a, b, r, material) {
		const delta = b.clone().sub(a),
			mid = a.clone().lerp(b, 0.5);
		const part = mesh(
			new T.CylinderGeometry(r, r, delta.length(), 20),
			material,
			mid.x,
			mid.y,
			mid.z
		);
		part.quaternion.setFromUnitVectors(
			new T.Vector3(0, 1, 0),
			delta.normalize()
		);
		return part;
	}
	const A = (x, y, z) => new T.Vector3(x, y, z);
	const bracket = A(3.535, 1.18, -0.31),
		elbow = A(3.31, 1.18, -0.38),
		socket = A(3.21, 1.22, -0.1);
	tubeBetween(A(3.58, 1.18, -0.31), bracket, 0.048, brass);
	tubeBetween(bracket, elbow, 0.011, brass);
	tubeBetween(elbow, socket, 0.01, brass);
	joint(...(elbow.toArray() as [number, number, number]), 0.024);
	joint(...(socket.toArray() as [number, number, number]), 0.023);
	const axis = A(0.045, -0.35, 0.17).normalize(),
		down = A(0, -1, 0);
	const hoodTop = socket.clone().addScaledVector(axis, 0.034);
	tubeBetween(socket, hoodTop, 0.024, brass);
	const reflector = mat(0x586054, {
		metalness: 0.42,
		roughness: 0.32,
		side: T.DoubleSide,
	});
	const lining = mat(0xf0ddb5, { roughness: 0.43, side: T.DoubleSide });
	function bell(material, inset) {
		const contour = [
			[0.025, 0],
			[0.041, 0.013],
			[0.057, 0.041],
			[0.091, 0.073],
			[0.104, 0.083],
			[0.104, 0.089],
		];
		const geo = new T.LatheGeometry(
			contour.map(
				([radius, depth]) => new T.Vector2(radius - inset, -depth)
			),
			48
		);
		const part = mesh(
			geo,
			material,
			...(hoodTop.toArray() as [number, number, number])
		);
		part.quaternion.setFromUnitVectors(down, axis);
	}
	bell(reflector, 0);
	bell(lining, 0.002);
	const lip = hoodTop.clone().addScaledVector(axis, 0.088),
		rim = torus(
			...(lip.toArray() as [number, number, number]),
			0.104,
			0.003,
			0,
			0,
			0
		);
	rim.quaternion.setFromUnitVectors(A(0, 0, 1), axis);
	const glass = mat(0xf4d5a1, {
		emissive: 0xffcf9d,
		emissiveIntensity: 0.48,
	});
	const globe = mesh(
		sphere,
		glass,
		...(hoodTop.clone().addScaledVector(axis, 0.052).toArray() as [
			number,
			number,
			number,
		])
	);
	globe.scale.set(0.037, 0.03, 0.037);
	globe.castShadow = false;
	const bureauLamp = new T.SpotLight(
		0xffcf9d,
		electric * 0.8,
		0,
		Math.PI * 0.37,
		0.6,
		2
	);
	bureauLamp.name = 'Bureau light';
	bureauLamp.position.copy(lip).addScaledVector(axis, 0.006);
	bureauLamp.castShadow = true;
	bureauLamp.shadow.mapSize.set(512, 512);
	bureauLamp.shadow.camera.near = 0.025;
	bureauLamp.shadow.camera.far = 8;
	bureauLamp.shadow.bias = -0.0002;
	bureauLamp.target.position.copy(lip).add(axis);
	scene.add(bureauLamp, bureauLamp.target);
	const bureauKnob = tubeBetween(
		A(3.44, 1.105, -0.31),
		A(3.397, 1.105, -0.31),
		0.025,
		black
	);
	const lever = tubeBetween(
		A(3.391, 1.105, -0.33),
		A(3.391, 1.105, -0.29),
		0.008,
		brass
	);
	for (const o of [bureauKnob, lever]) {
		o.userData.action = 'bureau-light';
		targets.push(o);
	}
	function switchBureau() {
		bureauLamp.intensity = bureauLamp.intensity ? 0 : electric * 0.8;
		glass.emissiveIntensity = bureauLamp.intensity ? 0.48 : 0;
		lever.rotateX(Math.PI / 2);
	}
	// Capture the room from the glass before adding the glass itself.
	const reflection = new T.WebGLRenderTarget(512, 384);
	const reflectionCamera = new T.PerspectiveCamera(100, 4 / 3, 0.04, 30);
	reflectionCamera.position.set(-2.05, 1.8, -3.26);
	reflectionCamera.lookAt(-2.05, 1.8, 0);
	renderer.setRenderTarget(reflection);
	renderer.render(scene, reflectionCamera);
	renderer.setRenderTarget(null);
	const rain = createWindowRain(
		T,
		scene,
		outdoors.texture,
		reflection.texture,
		[lamp, pendant, bureauLamp]
	);
	const hemi = scene.children.find(o => o.isHemisphereLight);
	let climate,
		lastQuarter = -1;
	function updateClimate(date) {
		climate = studyClimate.state(date);
		const w = climate;
		scene.userData.climate = w;
		bureau.setDaylight(w.latitude, w.dec);
		// The hemisphere light represents diffuse sky through the window.
		hemi.intensity = 0.14 + w.daylight * (0.52 + 0.34 * w.cloud);
		scene.background.setRGB(
			0.001 + 0.22 * w.daylight,
			0.0015 + 0.27 * w.daylight,
			0.003 + 0.34 * w.daylight
		);
		scene.environmentIntensity = 0.12 + 0.26 * w.daylight;
		sun.intensity = 4 * w.direct;
		sun.color.setRGB(1, 0.91 - 0.29 * w.twilight, 0.79 - 0.34 * w.twilight);
		const east = Math.cos(w.dec) * Math.sin(w.ha),
			up = Math.sin(w.elevation);
		sun.position.set(-2.05 + 5 * east, 2.0 + 5 * Math.max(0, up), -6.8);
		sun.target.position.set(0.15, 0.43, 0);

		const quarter = Math.floor(date.getTime() / 900000);
		if (quarter !== lastQuarter) {
			studyClimate.paint(outdoors.ctx.canvas, landscape.images[0], w);
			outdoors.texture.needsUpdate = true;
			lastQuarter = quarter;
		}
	}
	function falling(now, elapsed) {
		rain.update(elapsed, climate);
		snow.forEach((o, i) => {
			o.visible = climate.kind === 'snow';
			o.position.y = 0.9 - ((now * 0.00041) % 3.2) + i * 3.2;
			o.position.x = -2.04 + 0.075 * Math.sin(now * 0.0008 + i);
		});
	}
	const ear = new T.Vector3(),
		forward = new T.Vector3(),
		up = new T.Vector3(),
		orientation = new T.Quaternion();
	const contact = new T.Vector3();
	function handling(obj, settingDown) {
		if (!sound) return;
		const { body, edition: ed, year, title } = obj.userData;
		const area = year ? ed.width * ed.height : body.scale.x * body.scale.z;
		// 85 g/m² book paper. Cover mass is volume times an estimated board density.
		const grams =
			area *
			(Math.ceil(ed.pages / 2) * 85 +
				ed.cover * (obj.userData.letter ? 800000 : 700000));
		obj.getWorldPosition(contact);
		if (ed.kind === 'leaflet' || obj.userData.letter) sound.paper(contact);
		else sound.book(contact, grams, settingDown);
	}
	function drawerMotion({ drawer, bottom }, moving, closing) {
		if (sound)
			sound.drawer(
				drawer,
				drawer.getWorldPosition(contact),
				bottom.scale.x * bottom.scale.z,
				moving,
				closing
			);
	}
	let lastTick = 0,
		minute = -1;
	function animate(now) {
		const elapsed = (now - lastTick) / 1000,
			dt = Math.min(0.06, elapsed);
		lastTick = now;
		bureau.animate(dt, drawerMotion);
		if (transfer) {
			const t = Math.min(1, (now - transfer.start) / 360),
				ease = t * t * (3 - 2 * t);
			held.position.lerpVectors(transfer.from, transfer.to, ease);
			held.position.y += 0.07 * Math.sin(t * Math.PI);
			const size =
				transfer.size *
				(transfer.returning ? 1 - 0.35 * ease : 0.65 + 0.35 * ease);
			held.scale.setScalar(size);
			if (t === 1) {
				if (transfer.returning) {
					handling(source, true);
					returnItem();
				}
				transfer = null;
			}
		}
		for (const d of drawers) {
			const to = d.open ? 0.43 : 0;
			d.travel +=
				Math.sign(to - d.travel) *
				Math.min(Math.abs(to - d.travel), dt * 0.85);
			d.drawer.position.z = dz + 0.44 + d.travel;
			if (d.moving || d.travel !== to)
				drawerMotion(d, d.travel !== to, !d.open);
			d.moving = d.travel !== to;
		}
		if (winding > 0) {
			const step = Math.min(winding, dt * 2.8);
			winding -= step;
			const previousTooth = Math.floor(crank.rotation.z / toothAngle);
			crank.rotation.z += step * 3;
			if (Math.floor(crank.rotation.z / toothAngle) !== previousTooth)
				sound?.gear(crank.position);
			gears.forEach((g, i) => (g.rotation.y += step / (1 + i * 0.7)));
		}
		if (pullTime) {
			const t = Math.min(1, (now - pullTime) / 330);
			chain.scale.y = 1 + 0.23 * Math.sin(Math.PI * t);
			if (switchPending && t >= 1 / 3) {
				lamp.intensity = lamp.intensity ? 0 : electric * 0.65;
				bulb.emissiveIntensity = lamp.intensity ? 0.48 : 0;
				switchPending = false;
			}
			if (t === 1) pullTime = 0;
		}
		if (leaf) {
			const t = Math.min(1, (now - leafTime) / 360);
			leaf.rotation.y = -leafDir * Math.PI * t;
			if (t === 1) finishLeaf();
		}
		const date = new Date(),
			tick = Math.floor(date.getTime() / 60000);
		if (tick !== minute) {
			minute = tick;
			updateClimate(date);
			minuteHand.rotation.z = (-date.getMinutes() * Math.PI) / 30;
			hourHand.rotation.z =
				(-((date.getHours() % 12) + date.getMinutes() / 60) * Math.PI) /
				6;
		}
		if (sound) {
			const listener = session ? renderer.xr.getCamera() : camera;
			listener.getWorldPosition(ear);
			listener.getWorldQuaternion(orientation);
			forward.set(0, 0, -1).applyQuaternion(orientation);
			up.set(0, 1, 0).applyQuaternion(orientation);
			sound.update(
				ear,
				forward,
				up,
				clock.position,
				climate,
				date.getTime()
			);
		}
		falling(now, elapsed);
		renderer.render(scene, camera);
	}
	let observer;
	let closed = false;
	function close() {
		if (closed) return;
		closed = true;
		meterEvents.abort();
		sound?.close();
		finishLeaf();
		returnItem();
		renderer.setAnimationLoop(null);
		observer?.disconnect();
		const resources = new Set([
			outdoors.texture,
			oak,
			floorMap,
			rugPhoto,
			reflection,
			landscape,
		]);
		scene.traverse(o => {
			if (o.geometry) resources.add(o.geometry);
			if (o.material) {
				resources.add(o.material);
				if (o.material.map) resources.add(o.material.map);
			}
		});
		resources.forEach(r => r.dispose());
		renderer.dispose();
		renderer.domElement.remove();
	}
	if (session) {
		renderer.xr.enabled = true;
		let space = 'local-floor';
		try {
			await session.requestReferenceSpace(space);
		} catch {
			space = 'local';
		}
		rigHeight = space === 'local' ? 1.6 : 0;
		renderer.xr.setReferenceSpaceType(space);
		enterDoorway();
		for (let i = 0; i < 2; i++) {
			const hand = renderer.xr.getController(i);
			rig.add(hand);
			const pointer = new T.Line(
				new T.BufferGeometry().setFromPoints([
					new T.Vector3(),
					new T.Vector3(0, 0, -4),
				]),
				new T.LineBasicMaterial({
					color: 0xf4dba4,
					transparent: true,
					opacity: 0.65,
				})
			);
			hand.add(pointer);
			let touch, mechanism;
			hand.addEventListener('selectstart', () => {
				sound?.unlock();
				ray.setFromXRController(hand);
				touch = paperAtRay();
				mechanism = mechanismAtRay();
			});
			hand.addEventListener('select', () => {
				ray.setFromXRController(hand);
				if (!dragLeaf(touch, hand)) pick(hand, mechanism);
				touch = mechanism = null;
			});
			hand.addEventListener('squeeze', () => {
				if (source) shelve();
				else {
					ray.setFromXRController(hand);
					pick(hand);
				}
			});
		}
		session.addEventListener('end', close, { once: true });
		await renderer.xr.setSession(session);
	} else {
		stage.append(renderer.domElement);
		enterDoorway();
		const resize = () => {
			const w = stage.clientWidth,
				h = stage.clientHeight;
			renderer.setSize(w, h, false);
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
		};
		observer = new ResizeObserver(resize);
		observer.observe(stage);
		resize();
		const el = renderer.domElement;
		let start = null;
		function aim(e) {
			const r = el.getBoundingClientRect();
			ray.setFromCamera(
				new T.Vector2(
					((e.clientX - r.left) / r.width) * 2 - 1,
					1 - ((e.clientY - r.top) / r.height) * 2
				),
				camera
			);
		}
		el.onpointerdown = e => {
			aim(e);
			start = {
				x: e.clientX,
				y: e.clientY,
				yaw,
				pitch,
				leaf: paperAtRay(),
				mechanism: mechanismAtRay(),
			};
			el.setPointerCapture(e.pointerId);
		};
		el.onpointermove = e => {
			if (start?.mechanism?.object.userData.action === 'globe') {
				const dx = e.clientX - (start.lastX ?? start.x);
				terrestrial.spin(dx * 0.012);
				start.lastX = e.clientX;
				return;
			}
			if (!start || source || start.leaf || start.mechanism) return;
			yaw = start.yaw - (e.clientX - start.x) * 0.004;
			pitch = T.MathUtils.clamp(
				start.pitch - (e.clientY - start.y) * 0.004,
				-1.49,
				1.49
			);
			camera.rotation.set(pitch, yaw, 0, 'YXZ');
		};
		el.onpointercancel = () => {
			start = null;
		};
		el.onpointerup = e => {
			if (!start) return;
			const drag = Math.hypot(e.clientX - start.x, e.clientY - start.y);
			const { leaf: touch, mechanism } = start,
				dy = e.clientY - start.y;
			start = null;
			aim(e);
			if (drag > 6) {
				if (mechanism) {
					const data = mechanism.object.userData;
					if (data.chartDrawer) data.chartDrawer.open = dy > 0;
					else if (data.drawer !== undefined)
						drawers[data.drawer].open = dy > 0;
					else if (data.action === 'wind')
						winding = Math.min(9, winding + drag * 0.028);
					else if (data.action === 'lamp' && dy > 0)
						pick(null, mechanism);
				} else dragLeaf(touch);
				return;
			}
			const r = el.getBoundingClientRect();
			ray.setFromCamera(
				new T.Vector2(
					((e.clientX - r.left) / r.width) * 2 - 1,
					1 - ((e.clientY - r.top) / r.height) * 2
				),
				camera
			);
			pick();
		};
	}
	renderer.setAnimationLoop(animate);
	return { close };
}
