import { fitDrawerLock, type DrawerAccess } from './drawer-lock.js';
import type { HeatPump } from './heat-pump.js';
import { placeHeatPumpRemote } from './heat-pump-remote.js';
import { writingDeskCentre } from './room-dimensions.js';
import { soundsLike } from './contact-material.js';
import type { RoomProfile } from './entry.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { placeTimetable } from './timetable-leaflet.js';
import { gardenSurvey } from './stationery.js';

export function buildWritingDesk(
	workshop: SceneWorkshop,
	hide: T.Texture<HTMLImageElement>,
	profile: Pick<RoomProfile, 'author' | 'host' | 'email' | 'role' | 'skills'>,
	years: string[],
	targets: T.Object3D[],
	heatPump: HeatPump,
	access: DrawerAccess,
	veneer = workshop.timber.map
) {
	const {
		scene,
		mat,
		timber,
		dark,
		paper,
		brass,
		black,
		cylinder,
		cube,
		sphere,
		solid,
		boardGeometry,
		box,
		mesh,
		surface,
		picture,
	} = workshop;
	// Writing desk with moulded edge, tapered turned legs and brass drawer pulls.
	const dz = writingDeskCentre.z,
		top = 0.82;
	const walnut = timber.clone();
	walnut.map = veneer;
	walnut.color.setHex(0xc6b399);
	walnut.roughness = 0.43;
	const beads = walnut.clone();
	beads.color.setHex(0xd0ae86);
	beads.roughness = 0.35;
	const framed = walnut.clone();
	framed.vertexColors = true;
	const carcase = walnut.clone();
	carcase.color.setHex(0x9f917e);
	carcase.roughness = 0.56;
	function board(m: T.MeshStandardMaterial, x: number, y: number, z: number, w: number, h: number, d: number) {
		solid(boardGeometry(w, h, d), m, x, y, z, w, h, d);
	}
	// Mill the bullnose edge and recessed lower bead as a continuous oval profile.
	function routedTop(w: number, d: number, height: number) {
		const sections: [number, number][] = [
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
		const outline = (inset: number) => {
			const pts: [number, number][] = [],
				rad = 0.028;
			for (const [cx, cz, start] of [
				[w / 2 - inset - rad, d / 2 - inset - rad, 0],
				[-w / 2 + inset + rad, d / 2 - inset - rad, Math.PI / 2],
				[-w / 2 + inset + rad, -d / 2 + inset + rad, Math.PI],
				[w / 2 - inset - rad, -d / 2 + inset + rad, 1.5 * Math.PI],
			] as const)
				for (let j = 0; j <= 5; j++) {
					const a = start + (j * Math.PI) / 10;
					pts.push([cx + rad * Math.cos(a), cz + rad * Math.sin(a)]);
				}
			return pts.flatMap(([x, z], i) => {
				const [nextX, nextZ] = pts[(i + 1) % pts.length]!;
				const cuts = i % 6 === 5 ? 24 : 1;
				return Array.from({length: cuts}, (_, k) => [
					T.MathUtils.lerp(x, nextX, k / cuts), T.MathUtils.lerp(z, nextZ, k / cuts),
				] as const);
			});
		};
		const vertices = [], colour = [],
			uv = [],
			indices = [];
		for (const [y, inset] of sections) {
			const loop = outline(inset);
			for (let i = 0; i <= loop.length; i++) {
				const [x, z] = loop[i % loop.length]!;
				vertices.push(x, y, z);
				uv.push((x + z) * 0.66 + 0.21, y * 0.70 + 0.2);
				// Forearms rub through the finish along the upper writing edge.
				// The sheltered bead below retains its stain and a darker wax line.
				const exposed = T.MathUtils.smoothstep(y, 0.012, 0.038);
				const rub = exposed * (0.20 + 0.65 * Math.exp(-((x - 0.09) ** 2) / 0.33)
					* T.MathUtils.smoothstep(z, 0.40, 0.49));
				const tone = 0.76 + 0.20 * exposed - 0.20 * Math.exp(-(((y + 0.026) / 0.007) ** 2));
				colour.push(tone + rub * 0.55, tone + rub * 0.64, tone + rub * 0.55);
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
		geo.setAttribute('color', new T.Float32BufferAttribute(colour, 3));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		const molding = mesh(geo, framed, 0, height, dz);
		molding.material.side = T.DoubleSide;
	}
	routedTop(2.58, 1.04, top);
	board(walnut, 0, top + 0.033, dz, 2.551, 0.029, 1.011);
	board(carcase, 0, 0.757, dz, 2.49, 0.045, 0.97);
	// Leave three open bays between the cheeks and the drawer dividers.
	board(carcase, 0, 0.66, dz - 0.415, 2.36, 0.15, 0.03);
	for (const x of [-1.17, -0.39, 0.39, 1.17])
		board(carcase, x, 0.66, dz + 0.015, 0.025, 0.15, 0.83);
	// A gilt-tooled leather writing insert is let into the walnut top.
	const insertWidth = 2.32, insertDepth = 0.82, insertHeight = 0.8685;
	const rest = { x: 0.72, z: -0.47, width: 0.29, depth: 0.10 };
	const rack = { x: 0.46, z: -1.12, width: 0.24, depth: 0.11 };
	const tooling = surface(1024, 540, (c, w, h) => {
		// A writing skin is closely grained. Sample the generated hide at
		// its physical scale instead of stretching one swatch over two metres.
		c.fillStyle = '#3e483c';
		c.fillRect(0, 0, w, h);
		c.save();
		c.globalAlpha = 0.26;
		const tileWidth = w * 0.09 / insertWidth, tileHeight = h * 0.09 / insertDepth;
		c.scale(tileWidth / hide.image.width, tileHeight / hide.image.height);
		const pattern = c.createPattern(hide.image, 'repeat');
		if (pattern) {
			c.fillStyle = pattern;
			c.fillRect(0, 0, w * hide.image.width / tileWidth, h * hide.image.height / tileHeight);
		}
		c.restore();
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
	const insert = picture(
		writingDeskCentre.x,
		insertHeight,
		dz,
		insertWidth,
		insertDepth,
		tooling,
		-Math.PI / 2
	);
	soundsLike(insert.material, 'leather');
	if (workshop.upholstery) {
		// The scanned hide covers 40 cm square. Its relief and gloss keep
		// their real scale even when the gilt-tooled artwork is enlarged.
		const swatch = (source: T.Texture) => {
			const map = source.clone();
			map.wrapS = map.wrapT = T.RepeatWrapping;
			map.repeat.set(insertWidth / 0.40, insertDepth / 0.40);
			map.anisotropy = 8;
			return map;
		};
		insert.material.normalMap = swatch(workshop.upholstery.normal);
		insert.material.normalScale.setScalar(0.32);
		insert.material.roughnessMap = swatch(workshop.upholstery.roughness);
		insert.material.roughness = 0.98;
	}

	gardenSurvey(workshop);
	// Pen and rest on the right side of the blotter.
	box(timber, rest.x, insertHeight + 0.0185, rest.z, rest.width, 0.037, rest.depth);
	for (const x of [0.624, 0.812])
		box(dark, x, 0.915, -0.47, 0.022, 0.03, 0.068);
	const barrel = mesh(cylinder, black, rest.x, 0.939, rest.z);
	barrel.scale.set(0.009, 0.25, 0.009);
	barrel.rotation.z = Math.PI / 2;
	const band = mesh(cylinder, brass, 0.8, 0.939, rest.z);
	band.scale.set(0.01, 0.022, 0.01);
	band.rotation.z = Math.PI / 2;
	const sheet = mesh(cube, paper, 0.39, insertHeight + 0.0005, -0.69);
	sheet.scale.set(0.21, 0.001, 0.297);
	sheet.rotation.y = -0.045;
	barrel.name = band.name = workshop.text('Writing pen');
	sheet.name = workshop.text('Blank writing paper');
	if (profile.email) {
		for (const part of [barrel, band, sheet]) {
			part.userData.writeLetter = true;
			targets.push(part);
		}
	}

	// Incoming letters at the back of the blotter.
	const { x: rackX, z: rackZ } = rack;
	const rackY = insertHeight;
	box(dark, rackX, rackY + 0.006, rackZ, rack.width, 0.012, rack.depth);
	for (const [z, h] of [
		[-0.048, 0.126],
		[0.004, 0.081],
		[0.048, 0.039],
	] as const) {
		box(timber, rackX, rackY + 0.012 + h / 2, rackZ + z, 0.236, h, 0.008);
	}
	const letterStock = [
		paper,
		soundsLike(mat(0xc5ba9a), 'paper'),
		soundsLike(mat(0xc4cbc1), 'paper'),
	];
	for (const [i, z] of [-0.034, -0.024, 0.019, 0.028].entries()) {
		const h = [0.142, 0.134, 0.125, 0.104][i]!;
		box(
			letterStock[i % 3]!,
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
	const drawers: {
		drawer: T.Group;
		bottom: T.Mesh;
		open: boolean;
		moving: boolean;
		travel: number;
	}[] = [];
	const catalogueYears = [...new Set(years)].sort();
	const catalogueRange = catalogueYears.length > 1
		? catalogueYears[0] + '–' + catalogueYears.at(-1) : catalogueYears[0];
	const cards = [
		[profile.author.toUpperCase(), profile.host, profile.email],
		[workshop.text('CURRICULUM VITAE'), profile.role, profile.skills],
		[
			workshop.text('LIBRARY CATALOGUE'),
			[workshop.text('Annual record'), catalogueRange].filter(Boolean).join(' · '),
			workshop.text('See the dates on each spine.'),
		],
	];
	const remote = placeHeatPumpRemote(workshop, targets, heatPump);
	for (const [i, x] of [-0.78, 0, 0.78].entries()) {
		const drawer = new T.Group();
		scene.add(drawer);
		drawer.position.set(x, 0.66, dz + 0.44);
		// The front is walnut cut along the drawer. Dust and wax darken
		// the overhung top and the backplate leaves a darker protected footprint.
		const face = new T.BoxGeometry(0.73, 0.14, 0.035, 40, 10, 1);
		const pts = face.getAttribute('position'), uv = face.getAttribute('uv'), tones: number[] = [];
		for (let v = 0; v < pts.count; v++) {
			const px = pts.getX(v), py = pts.getY(v), pz = pts.getZ(v);
			uv.setXY(v, (px + x) * 0.65 + 0.44, (py + pz) * 0.7 + 0.37);
			const r = Math.hypot(px, py);
			const touch = Math.exp(-(((r - 0.045) / 0.047) ** 2)) * (0.72 - 3 * py);
			// The overhanging top and projecting cockbeads shade the recessed face.
			const reveal = Math.min(0.365 - Math.abs(px), 0.07 - Math.abs(py));
			const shade = 1 - 0.34 * Math.exp(-((0.07 - py) / 0.031))
				- 0.21 * Math.exp(-Math.abs(reveal - 0.009) / 0.011)
				- 0.37 * Math.exp(-((r / 0.041) ** 2));
			tones.push(shade + 0.39 * touch, shade + 0.45 * touch, shade + 0.31 * touch);
		}
		face.setAttribute('color', new T.Float32BufferAttribute(tones, 3));
		const front = new T.Mesh(face, framed);
		drawer.add(front);
		// Cockbeading protects all four edges of the veneered drawer front.
		for (const side of [-1, 1]) {
			for (const [cx, cy, w, h] of [[0, side * 0.0655, 0.726, 0.006],
				[side * 0.360, 0, 0.006, 0.125]] as const) {
				const bead = new T.Mesh(boardGeometry(w, h, 0.006), beads);
				bead.scale.set(w, h, 0.006);
				bead.position.set(cx, cy, 0.017);
				bead.userData.drawer = i;
				drawer.add(bead);
				targets.push(bead);
			}
		}
		const backplate = new T.Mesh(sphere, brass);
		backplate.position.z = 0.02;
		backplate.scale.set(0.039, 0.038, 0.006);
		drawer.add(backplate);
		const handle = new T.Mesh(sphere, brass);
		handle.position.z = 0.037;
		handle.scale.set(0.029, 0.023, 0.025);
		drawer.add(handle);
		function board(
			x: number,
			y: number,
			z: number,
			w: number,
			h: number,
			d: number
		) {
			const piece = new T.Mesh(cube, dark);
			piece.position.set(x, y, z);
			piece.scale.set(w, h, d);
			drawer.add(piece);
			return piece;
		}
		const bottom = board(0, -0.06, -0.2125, 0.7, 0.018, 0.39);
		board(-0.34, 0, -0.2035, 0.017, 0.1, 0.372);
		board(0.34, 0, -0.2035, 0.017, 0.1, 0.372);
		board(0, 0, -0.3985, 0.7, 0.1, 0.018);
		const card = surface(900, 445, (c, w, h) => {
			c.fillStyle = '#eee1c2';
			c.fillRect(0, 0, w, h);
			c.strokeStyle = '#837256';
			c.strokeRect(17, 17, w - 34, h - 34);
			c.textAlign = 'center';
			cards[i]!.forEach((line, k) => {
				c.fillStyle = '#343a31';
				c.font = (k === 0 ? '36px' : 'italic 34px') + ' Georgia';
				c.fillText(line, w / 2, 120 + k * 88, w - 65);
			});
		});
		const slip = new T.Mesh(
			new T.PlaneGeometry(0.48, 0.24),
			mat(0xffffff, { map: card.texture })
		);
		slip.position.set(0, -0.0505, -0.2);
		slip.rotation.x = -Math.PI / 2;
		if (i === 0) {
			slip.scale.setScalar(0.37);
			slip.position.x = -0.21;
		} else if (i === 1) {
			slip.scale.setScalar(0.68);
			slip.position.z = -0.288;
			slip.position.x = 0.085;
		}
		drawer.add(slip);
		if (i === 2) {
			remote.position.set(0.285, -0.051, -0.139);
			drawer.add(remote);
		}
		for (const piece of [front, handle]) {
			piece.userData.drawer = i;
			targets.push(piece);
		}
		drawers.push({ drawer, bottom, open: false, travel: 0, moving: false });
	}
	for (const x of [-1.12, 1.12])
		for (const z of [dz - 0.38, dz + 0.38]) {
			board(walnut, x, 0.573, z, 0.116, 0.034, 0.116);
			const section = [
				[0.041, 0.001], [0.051, 0.004], [0.060, 0.014], [0.063, 0.027],
				[0.060, 0.042], [0.050, 0.057], [0.037, 0.071], [0.032, 0.082],
				[0.033, 0.089], [0.042, 0.094], [0.043, 0.101], [0.035, 0.108],
				[0.034, 0.13], [0.039, 0.20], [0.047, 0.277], [0.053, 0.335],
				[0.054, 0.349], [0.060, 0.355], [0.061, 0.364], [0.055, 0.371],
				[0.050, 0.382], [0.055, 0.395], [0.073, 0.413], [0.081, 0.43],
				[0.082, 0.448], [0.078, 0.462], [0.065, 0.478], [0.054, 0.49],
				[0.051, 0.503], [0.054, 0.517], [0.065, 0.525], [0.067, 0.534],
				[0.063, 0.54], [0.058, 0.548], [0.059, 0.568],
			];
			const turning = new T.LatheGeometry(section.map(([r,y]) => new T.Vector2(r, y)), 56);
			const points = turning.getAttribute('position'), uv = turning.getAttribute('uv');
			const tones: number[] = [];
			for (let v = 0; v < points.count; v++) {
				const px = points.getX(v), py = points.getY(v), pz = points.getZ(v);
				uv.setXY(v, 0.65 * py + x * 0.27, 0.7 * (px + 0.62 * pz) + 0.58 * z);
				const cove = [0.08, 0.108, 0.375, 0.502, 0.548].reduce((shadow, h) =>
					shadow + 0.21 * Math.exp(-(((py - h) / 0.009) ** 2)), 0);
				const polish = 0.23 * Math.exp(-(((py - 0.44) / 0.034) ** 2))
					+ 0.20 * Math.exp(-(((py - 0.034) / 0.031) ** 2));
				tones.push(0.92 - cove + polish, 0.88 - cove + polish, 0.84 - cove + polish);
			}
			turning.setAttribute('color', new T.Float32BufferAttribute(tones, 3));
			solid(turning, framed, x, 0, z, 1, 1, 1);
		}
	const stationeryDrawer = drawers[0]!;
	const foldTimetable = placeTimetable(workshop, stationeryDrawer.drawer, targets);
	const privateDrawer = drawers[1]!;
	const lock = fitDrawerLock(workshop, privateDrawer, targets, access);
	function setDrawerOpen(index: number, open: boolean, time?: number) {
		if (index === 1 && open && !lock.unlocked(time)) return 'locked';
		const drawer = drawers[index];
		if (drawer) drawer.open = open;
		return 'free';
	}
	function animateDrawers(dt: number, drawerMotion: DrawerMotion, time?: number) {
		lock.sync(time);
		const folded = foldTimetable(dt, stationeryDrawer.open && stationeryDrawer.travel >= 0.34);
		for (const d of drawers) {
			if (d === stationeryDrawer && !d.open && !folded) continue;
			const to = d.open ? 0.34 : 0;
			d.travel +=
				Math.sign(to - d.travel) *
				Math.min(Math.abs(to - d.travel), dt * 0.85);
			d.drawer.position.z = dz + 0.44 + d.travel;
			if (d.moving || d.travel !== to)
				drawerMotion(d, d.travel !== to, !d.open);
			d.moving = d.travel !== to;
		}
	}
	return {
		drawers,
		remote,
		blotter: {
			material: insert.material,
			width: insertWidth, depth: insertDepth, height: insertHeight,
			x: insert.position.x, z: insert.position.z,
		},
		instruments: lock.instruments,
		setDrawerOpen,
		animateDrawers,
	};
}

export type DrawerMotion = (
	parts: { drawer: T.Object3D; bottom: T.Object3D },
	moving: boolean,
	closing: boolean
) => void;
