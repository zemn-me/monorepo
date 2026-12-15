import { fitDrawerLock, type DrawerAccess } from './drawer-lock.js';
import type { HeatPump } from './heat-pump.js';
import { placeHeatPumpRemote } from './heat-pump-remote.js';
import { writingDeskCentre } from './room-dimensions.js';
import { soundsLike } from './contact-material.js';
import type { RoomProfile } from './entry.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { gardenSurvey, wastepaperBasket } from './stationery.js';

export function buildWritingDesk(
	workshop: SceneWorkshop,
	hide: T.Texture<HTMLImageElement>,
	profile: Pick<RoomProfile, 'author' | 'host' | 'email' | 'role' | 'skills'>,
	years: string[],
	targets: T.Object3D[],
	heatPump: HeatPump,
	access: DrawerAccess
) {
	const {
		scene,
		mat,
		timber,
		dark,
		trim,
		paper,
		brass,
		black,
		cylinder,
		cube,
		sphere,
		solid,
		boardGeometry,
		box,
		disc,
		mesh,
		surface,
		picture,
	} = workshop;
	// Writing desk with moulded edge, tapered turned legs and brass drawer pulls.
	const dz = writingDeskCentre.z,
		top = 0.82;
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
			return pts;
		};
		const vertices = [],
			uv = [],
			indices = [];
		for (const [y, inset] of sections) {
			const loop = outline(inset);
			for (let i = 0; i <= loop.length; i++) {
				const [x, z] = loop[i % loop.length]!;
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
	// Leave three open bays between the cheeks and the drawer dividers.
	box(dark, 0, 0.66, dz - 0.415, 2.36, 0.15, 0.03);
	for (const x of [-1.17, -0.39, 0.39, 1.17])
		box(dark, x, 0.66, dz + 0.015, 0.025, 0.15, 0.83);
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
	const insert = picture(
		writingDeskCentre.x,
		0.8685,
		dz,
		2.32,
		0.82,
		tooling,
		-Math.PI / 2
	);
	soundsLike(insert.material, 'leather');
	gardenSurvey(workshop);
	// Pen and rest on the right side of the blotter.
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

	// Incoming letters at the back of the blotter.
	const rackX = 0.46,
		rackZ = -1.12,
		rackY = top + 0.049;
	box(dark, rackX, rackY + 0.006, rackZ, 0.24, 0.012, 0.11);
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
	const basket = wastepaperBasket();
	basket.position.set(-0.71, 0.012, 0.29);
	scene.add(basket);
	const drawers: {
		drawer: T.Group;
		bottom: T.Mesh;
		open: boolean;
		moving: boolean;
		travel: number;
	}[] = [];
	const cards = [
		[profile.author.toUpperCase(), profile.host, profile.email],
		[workshop.text('CURRICULUM VITAE'), profile.role, profile.skills],
		[
			workshop.text('LIBRARY CATALOGUE'),
			`${workshop.text('Annual volumes,')} ${years[years.length - 1]}–${years[0]}`,
			workshop.text('Essays and correspondence shelved by year.'),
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
		if (i === 1) {
			slip.scale.setScalar(0.68);
			slip.position.z = -0.288;
			slip.position.x = 0.085;
		}
		drawer.add(slip);
		if (i === 2) {
			const remote = placeHeatPumpRemote(workshop, targets, heatPump);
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
			box(timber, x, 0.52, z, 0.12, 0.14, 0.12);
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
			] as const)
				disc(timber, x, y, z, r, h);
		}
	const privateDrawer = drawers[1]!;
	const lock = fitDrawerLock(workshop, privateDrawer, targets, access);
	function setDrawerOpen(index: number, open: boolean) {
		if (index === 1 && open && !lock.unlocked()) return;
		const drawer = drawers[index];
		if (drawer) drawer.open = open;
	}
	function animateDrawers(dt: number, drawerMotion: DrawerMotion) {
		lock.sync();
		for (const d of drawers) {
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
		basket,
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
