import * as T from 'three';
import { soundsLike } from './contact-material.js';
import { passingHours, passingMinute } from './railway-timetable.js';
import type { SceneWorkshop } from './scene-workshop.js';

// A pocket timetable folded once, with the morning service inside the cover
// and the afternoon service on the fixed half. The crease runs down the spine.
export function placeTimetable(workshop: SceneWorkshop, drawer: T.Group, targets: T.Object3D[]) {
	const { surface, mat, text } = workshop;
	const width = 0.138, height = 0.201;
	const sheet = new T.Group(), flap = new T.Group();
	sheet.position.set(0.03, -0.05, -0.153);
	sheet.rotation.x = -Math.PI / 2;
	drawer.add(sheet);
	sheet.add(flap);
	let unfolded = false, angle = Math.PI;
	const geometry = new T.PlaneGeometry(width, height);
	function panel(parent: T.Group, left: boolean, cover: boolean) {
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
			if (cover) {
				line(text('Steam service'), 'italic 37px', 244);
				line(text('Time Table'), 'bold 64px', 336);
				line(text('Daily passing times'), '31px', 488);
			} else {
				line(left ? text('Morning') : text('Afternoon'), 'italic 37px', 187);
				const hours = passingHours.filter(hour => (hour < 12) === left);
				hours.forEach((hour, i) => {
					line(String(hour).padStart(2, '0') + '.' + String(passingMinute).padStart(2, '0'),
						'52px', 211 + (i + 0.72) * 310 / hours.length);
				});
				line(text('Local time'), 'italic 29px', 581);
			}
		});
		const face = new T.Mesh(geometry, soundsLike(mat(0xffffff, { map: print.texture }), 'paper'));
		face.position.x = (left ? -1 : 1) * width / 2;
		if (cover) {
			face.rotation.y = Math.PI;
			face.position.z = -0.0003;
		}
		face.name = cover ? 'Pocket railway timetable' : 'Daily train passing times';
		face.userData.useFitting = () => { unfolded = !unfolded; };
		parent.add(face);
		targets.push(face);
	}
	panel(sheet, false, false);
	panel(flap, true, false);
	panel(flap, true, true);
	flap.position.z = 0.0006;
	flap.rotation.y = angle;
	return (dt: number, drawerOpen: boolean) => {
		if (!drawerOpen) unfolded = false;
		const to = unfolded ? 0 : Math.PI;
		angle += Math.sign(to - angle) * Math.min(Math.abs(to - angle), dt * 9);
		flap.rotation.y = angle;
		return angle === Math.PI;
	};
}
