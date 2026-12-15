import { dialFace } from './dial-face.js';
import * as T from 'three';
import { graduations } from '#root/ts/math/graduations/index.js';
import type { SceneWorkshop } from './scene-workshop.js';

// A centre-zero moving-coil movement indicates direction. The browser
// supplies no current magnitude, so only the three index marks are numbered.
export function chargeIndicator(workshop: SceneWorkshop, battery: T.Group) {
	const { brass, black, cube, sphere } = workshop;
	const dial = new T.Group();
	dial.name = 'Charge direction';
	dial.position.set(0, -0.132, 0.003);
	battery.add(dial);
	const radius = 0.069;
	const sweep = Math.PI / 3;
	const pivotY = 165;
	const reach = 85;
	const face = dialFace(workshop, 256, 256, c => {
		c.fillStyle = '#efe5ca';
		c.fillRect(0, 0, 256, 256);
		c.translate(128, pivotY);
		c.fillStyle = c.strokeStyle = '#322920';
		c.lineWidth = 2;
		c.beginPath();
		c.arc(0, 0, reach, -Math.PI / 2 - sweep, -Math.PI / 2 + sweep);
		c.stroke();
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		c.font = 'bold 29px Georgia';
		for (const { value } of graduations({
			min: 0,
			max: 2,
			tick: 1,
			major: 1,
		})) {
			const angle = (value - 1) * sweep;
			c.save();
			c.rotate(angle);
			c.fillRect(-2, -reach, 4, 11);
			c.restore();
			c.fillText(
				['−', '0', '+'][value]!,
				Math.sin(angle) * 108,
				-Math.cos(angle) * 108
			);
		}
	});
	dial.add(
		new T.Mesh(
			new T.CircleGeometry(radius, 48),
			face
		)
	);
	dial.add(new T.Mesh(new T.TorusGeometry(radius, 0.0026, 8, 48), brass));
	const pivot = new T.Group();
	pivot.position.set(0, ((128 - pivotY) * radius) / 128, 0.003);
	const length = (reach * radius) / 128;
	const blade = new T.Mesh(cube, black);
	blade.scale.set(0.0019, length, 0.0015);
	blade.position.y = length / 2;
	pivot.add(blade);
	dial.add(pivot);
	const cap = new T.Mesh(sphere, brass);
	cap.scale.set(0.005, 0.005, 0.002);
	cap.position.copy(pivot.position);
	cap.position.z += 0.002;
	dial.add(cap);
	// Park below the scale when the browser withholds a reading.
	let target = 2.1;
	pivot.rotation.z = target;
	return {
		set(charging: boolean, level: number | null) {
			target = charging ? (level === 1 ? 0 : -sweep) : sweep;
		},
		advance(dt: number) {
			pivot.rotation.z = T.MathUtils.damp(
				pivot.rotation.z,
				target,
				10,
				dt
			);
		},
	};
}
