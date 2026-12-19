import * as T from 'three';
import { soundsLike } from './contact-material.js';
import { passingHours, passingMinute } from './railway-timetable.js';
import type { SceneWorkshop } from './scene-workshop.js';
import { foldedSheet } from './book-layout.js';

export function placeTimetable(
	workshop: SceneWorkshop, drawer: T.Group, targets: T.Object3D[], canRead: () => boolean
) {
	const { surface, mat, text } = workshop;
	const print = surface(440, 640, (c, w, h) => {
		c.fillStyle = '#efe2be';
		c.fillRect(0, 0, w, h);
		c.strokeStyle = '#536356';
		c.strokeRect(17, 17, w - 34, h - 34);
		c.textAlign = 'center';
		c.fillStyle = '#31463d';
		const line = (label: string, font: string, y: number) => {
			c.font = font + ' Georgia, serif';
			c.fillText(label, w / 2, y, w - 60);
		};
		line(text('West Valley Line'), 'bold 43px', 102);
		c.fillRect(50, 128, w - 100, 2);
		line(text('Steam service'), 'italic 37px', 244);
		line(text('Time Table'), 'bold 64px', 336);
		line(text('Daily passing times'), '31px', 488);
	});
	const times = (morning: boolean) => passingHours
		.filter(hour => (hour < 12) === morning)
		.map(hour => String(hour).padStart(2, '0') + '.' + String(passingMinute).padStart(2, '0'));
	const ed = foldedSheet('railway-timetable', {
		label: text('Morning') + ' · ' + text('Local time'),
		rightLabel: text('Afternoon') + ' · ' + text('Local time'),
		typeSize: 64,
		pages: [times(true), times(false)],
	}, 0.138, 0.201);
	const body = new T.Mesh(workshop.cube, soundsLike(mat(0xefe2be), 'paper'));
	body.name = 'Pocket railway timetable';
	body.scale.set(ed.width, ed.height, ed.depth);
	body.position.set(0.03 + ed.width / 2, -0.05, -0.153);
	body.rotation.x = -Math.PI / 2;
	const cover = new T.Mesh(new T.PlaneGeometry(1, 1), mat(0xffffff, { map: print.texture }));
	cover.position.z = 0.5 + 0.0001 / ed.depth;
	body.add(cover);
	drawer.add(body);
	Object.assign(body.userData, { title: text('Time Table'), body, edition: ed, canRead });
	targets.push(body);
}
