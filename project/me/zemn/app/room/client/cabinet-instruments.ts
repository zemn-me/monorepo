import type { Inscription } from './language.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

import { frameTime } from './desktop-walk.js';
import { passDuration, whistleAt } from './train-motion.js';
import { seasonNames } from './weather.js';

const daylight = ['Local', 'Noon', 'Midnight'] as const;
const weather = ['Local', 'Clear', 'Overcast', 'Rain', 'Snow', 'Mist'] as const;
const passage = ['Study', 'Grounds'] as const;

export function cabinetInstruments(
	{ brass, black, mat, surface, text }: SceneWorkshop,
	targets: T.Object3D[],
	permitted: (time?: number) => boolean
) {
	const passageChanges = new EventTarget();
	const panel = new T.Group();
	panel.name = 'Cabinet of conditions';
	panel.position.set(0.084, -0.046, -0.108);
	const plate = new T.Mesh(new T.BoxGeometry(0.54, 0.009, 0.158), brass);
	plate.position.x = -0.054;
	panel.add(plate);
	let dispatchedAt: number | undefined;
	const inscription = surface(420,440,(c,w,h) => {
		c.fillStyle = '#eadfc0';
		c.fillRect(0,0,w,h);
		c.textAlign = 'center';
		c.fillStyle = '#302e25';
		c.font = 'bold 49px Georgia';
		c.fillText(text('Dispatch train'),w/2,75,w-20);
	});
	const label = new T.Mesh(new T.PlaneGeometry(0.101,0.119),mat(0xffffff,{map:inscription.texture}));
	label.rotation.x = -Math.PI/2;
	label.position.set(-0.266,0.005,0);
	const button = new T.Mesh(new T.CylinderGeometry(0.024,0.027,0.018,24),black);
	button.position.set(-0.266,0.015,0.017);
	for (const part of [label,button]) {
		part.name = 'Dispatch train';
		part.userData.pressSwitch = (time = performance.now()) => {
			const pressedAt = frameTime(time);
			if (permitted(pressedAt)) dispatchedAt = pressedAt;
		};
		panel.add(part);
		targets.push(part);
	}
	function selector<TValue extends Inscription>(
		x: number,
		title: 'Time' | 'Weather' | 'Season' | 'Passage',
		values: readonly TValue[]
	) {
		let index = 0;
		const sweep = values.length > 3 ? 1.48 : 1.18;
		const angle = (i: number) => -sweep + (i * 2 * sweep) / (values.length - 1);
		const face = surface(420, 440, (c, w, h) => {
			c.fillStyle = '#eadfc0';
			c.fillRect(0, 0, w, h);
			c.fillStyle = '#302e25';
			c.textAlign = 'center';
			c.font = 'bold 49px Georgia';
			c.fillText(text(title), w / 2, 61);
			values.forEach((val, i) => {
				const a = angle(i);
				c.save();
				c.translate(w / 2 + Math.sin(a) * 156, 322 - Math.cos(a) * 174);
				c.rotate(a);
				c.font = 'bold 34px Georgia';
				c.fillText(text(val), 0, 0, values.length > 3 ? 78 : 113);
				c.fillRect(-2, 8, 4, 16);
				c.restore();
			});
		});
		const dial = new T.Mesh(
			new T.PlaneGeometry(0.101, 0.119),
			mat(0xffffff, { map: face.texture })
		);
		dial.rotation.x = -Math.PI / 2;
		dial.position.set(x, 0.005, 0);
		panel.add(dial);
		const knob = new T.Group();
		knob.position.set(x, 0.005, 0.027);
		panel.add(knob);
		const boss = new T.Mesh(
			new T.CylinderGeometry(0.022, 0.024, 0.015, 28),
			black
		);
		boss.position.y = 0.008;
		knob.add(boss);
		const hand = new T.Mesh(new T.BoxGeometry(0.005, 0.004, 0.036), brass);
		hand.position.set(0, 0.016, -0.012);
		knob.add(hand);
		function select(i: number, time = performance.now()) {
			const changed = index !== i;
			index = i;
			knob.rotation.y = -angle(i);
			if (changed && title === 'Passage') passageChanges.dispatchEvent(new CustomEvent('change', {detail: time}));
		}
		select(0);
		for (const mesh of [boss, hand, dial]) {
			mesh.name = title + ' selector';
			mesh.userData.pressSwitch = (time?: number) => {
				if (permitted(time)) select((index + 1) % values.length, time);
			};
			targets.push(mesh);
		}
		return {
			get value() {
				return values[index]!;
			},
			reset: (timestamp?: number) => select(0, timestamp),
		};
	}
	const time = selector(-0.159, 'Time', daylight),
		sky = selector(-0.053, 'Weather', weather),
		season = selector(0.053, 'Season', ['Local', ...seasonNames] as const),
		travel = selector(0.159, 'Passage', passage);
	return {
		panel,
		time,
		sky,
		season,
		travel, passageChanges,
		dispatchedSeconds(frameTime: number, stillArriving?: (seconds: number) => boolean) {
			if (dispatchedAt === undefined) return;
			// An input delivered during a frame can be newer than its RAF timestamp.
			const elapsed = whistleAt - 3.5 + Math.max(0,(frameTime-dispatchedAt)/1000);
			if (elapsed < passDuration || stillArriving?.(elapsed)) return elapsed;
			dispatchedAt = undefined;
		},
		reset(timestamp?: number) {
			time.reset(timestamp);
			sky.reset(timestamp);
			season.reset(timestamp);
			travel.reset(timestamp);
		},
	};
}
