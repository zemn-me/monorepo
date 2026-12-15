import type { RoomProfile } from './entry.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { CatalogueEntry } from './entry.js';
import { edition, paginate, wrap } from './book-layout.js';

export function buildWritingTable(
	workshop: SceneWorkshop,
	archive: CatalogueEntry[],
	hide: T.Texture,
	profile: RoomProfile,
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
		black,
		cube,
		cylinder,
		solid,
		box,
		ball,
		disc,
		mesh,
		surface,
		picture,
	} = workshop;
	const measure = document.createElement('canvas').getContext('2d');
	if (!measure) throw new Error('Canvas 2D is unavailable');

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
	] as const) {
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
	function coverArtwork(title: string, i: number, letter: boolean) {
		return surface(512, 700, (c, w, h) => {
			c.fillStyle = letter ? '#e7d5ad' : bindings[i % bindings.length]!;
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
				paginate(measure, title, paragraphs),
				letter ? 0.00055 : 0.0012
			);
		const z = [-0.67, -0.32, 0.93][slot]!,
			h = ed.depth,
			top = writingTop + stacks[slot]!;
		const body = mesh(
			cube,
			letter ? paper : cloth[i % cloth.length]!,
			3.4,
			top + h / 2,
			z
		);
		stacks[slot] = stacks[slot]! + h + 0.0005;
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
}
