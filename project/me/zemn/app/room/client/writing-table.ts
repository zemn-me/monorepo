import { bureauZ, shell } from './room-dimensions.js';
import { layBoxwoodRule } from './correspondence.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildWritingTable(workshop: SceneWorkshop, hide: T.Texture, targets: T.Object3D[]) {
	const {
		mat,
		timber,
		trim,
		paper,
		brass,
		black,
		cylinder,
		solid,
		box,
		ball,
		disc,
		mesh,
		surface,
		picture,
	} = workshop;

	const writingTop = 0.755;
	box(timber, shell.west - 0.48, writingTop - 0.036, bureauZ, 0.87, 0.072, 2.18);
	// The two flat-file pedestals support the writing surface.
	for (const x of [shell.west - 0.81, shell.west - 0.15]) box(trim, x, 0.66, bureauZ, 0.045, 0.06, 2.0);
	const blotter = soundsLike(mat(0x525647, { map: hide }), 'leather');
	box(blotter, shell.west - 0.56, writingTop + 0.003, bureauZ + 0.03, 0.54, 0.006, 0.72);
	// A working plot with a ruled graticule, observation crosses and one corrected sight.
	const note = surface(960, 730, (c, w, h) => {
		c.fillStyle = '#e7dbb8';
		c.fillRect(0, 0, w, h);
		c.fillStyle = '#222820';
		c.font = 'bold 34px Georgia';
		c.fillText(workshop.text('Meridian observations'), 55, 65);
		c.font = 'italic 19px Georgia';
		c.fillText(workshop.text('Reduction of the afternoon sight'), 56, 96);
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
		c.fillText(workshop.text('Repeat the fourth sight before transcribing.'), 77, 642);
		c.font = '18px Georgia';
		c.fillText(workshop.text('FIELD SHEET   /   IV'), 700, 684);
	});
	const under = picture(
		shell.west - 0.56,
		writingTop + 0.009,
		bureauZ - 0.01,
		0.44,
		0.31,
		paper.map || note.texture,
		-Math.PI / 2
	);
	under.rotateZ(-1.43);
	const draft = picture(
		shell.west - 0.57,
		writingTop + 0.012,
		bureauZ + 0.03,
		0.443,
		0.314,
		note.texture,
		-Math.PI / 2
	);
	draft.rotateZ(-1.52);
	soundsLike(draft.material, 'paper');
	soundsLike(under.material, 'paper');
	draft.material.roughness = 1;
	draft.name = 'Meridian field sheet';
	layBoxwoodRule(workshop, draft, targets);
	under.name = 'Lower field sheet';
	const hinge = new T.Vector3(shell.west - 0.53, writingTop + 0.026, bureauZ + 0.11);
	for (const tip of [
		[shell.west - 0.623, writingTop + 0.014, bureauZ + 0.051],
		[shell.west - 0.596, writingTop + 0.014, bureauZ + 0.005],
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
	box(ink, shell.west - 0.38, writingTop + 0.024, bureauZ + 0.327, 0.062, 0.048, 0.062);
	disc(brass, shell.west - 0.38, writingTop + 0.053, bureauZ + 0.327, 0.024, 0.014);
	disc(black, shell.west - 0.38, writingTop + 0.061, bureauZ + 0.327, 0.015, 0.003);
	solid(
		cylinder,
		black,
		shell.west - 0.59,
		writingTop + 0.012,
		bureauZ + 0.275,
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
		shell.west - 0.5,
		writingTop + 0.012,
		bureauZ + 0.275,
		0.005,
		0.025,
		0.005,
		0,
		0,
		Math.PI / 2
	);
}
