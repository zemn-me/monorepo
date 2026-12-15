import { dialFace } from './dial-face.js';
import { graduations } from '#root/ts/math/graduations/index.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// One revolution per civil day keeps midnight and noon distinct.
export function solarRegister(
	workshop: SceneWorkshop,
	plate: T.Group,
	x: number
) {
	const { brass, black, mat, sphere } = workshop;
	const radius = 0.081;
	const register = new T.Group();
	register.position.set(x, 0.008, 0.016);
	plate.add(register);
	const faceMaterial = dialFace(workshop, 384, 384, c => {
		c.translate(192, 192);
		c.fillStyle = '#efe6cb';
		c.fillRect(-192, -192, 384, 384);
		c.fillStyle = c.strokeStyle = '#242927';
		c.beginPath();
		c.arc(0, 0, 174, 0, 2 * Math.PI);
		c.lineWidth = 2;
		c.stroke();
		c.font = 'bold 38px Georgia';
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		for (const { value, major } of graduations({
			min: 0,
			max: 95,
			tick: 1,
			major: 4,
		})) {
			const angle = (value * Math.PI) / 48;
			c.save();
			c.rotate(angle);
			c.fillRect(major ? -2 : -1, -174, major ? 4 : 2, major ? 17 : 8);
			c.restore();
			if (value % 12 === 0)
				c.fillText(
					String(value / 4),
					Math.sin(angle) * 133,
					-Math.cos(angle) * 133
				);
		}
	});
	register.add(
		new T.Mesh(
			new T.CircleGeometry(radius, 64),
			faceMaterial
		)
	);
	register.add(new T.Mesh(new T.TorusGeometry(radius, 0.0032, 8, 64), brass));
	const blade = new T.Shape();
	blade.moveTo(0, 0.072);
	blade.lineTo(0.0028, 0.015);
	blade.lineTo(0.0017, -0.011);
	blade.lineTo(-0.0017, -0.011);
	blade.lineTo(-0.0028, 0.015);
	blade.closePath();
	const hand = new T.Mesh(new T.ShapeGeometry(blade), black);
	hand.position.z = 0.003;
	register.add(hand);
	const pin = new T.Mesh(sphere, brass);
	pin.scale.set(0.005, 0.005, 0.0025);
	pin.position.z = 0.005;
	register.add(pin);
	// A dark shutter masks the time scale when the sun never crosses the horizon.
	const blind = new T.Mesh(
		new T.CircleGeometry(radius - 0.002, 64),
		mat(0x343b38)
	);
	blind.position.z = 0.009;
	register.add(blind);
	return (minute: number | null) => {
		blind.visible = minute === null;
		if (minute !== null) hand.rotation.z = (-minute * 2 * Math.PI) / 1440;
	};
}
