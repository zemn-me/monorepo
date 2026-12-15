import { dialFace } from './dial-face.js';
import { shell } from './room-dimensions.js';
import * as T from 'three';
import { graduations } from '#root/ts/math/graduations/index.js';
import { hangFromRail } from './picture-rail.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function wallThermometer(workshop: SceneWorkshop) {
	const { scene, dark, mat, cube, sphere } = workshop;
	const instrument = new T.Group();
	instrument.name = 'Outdoor thermometer';
	instrument.position.set(shell.west - 0.03, 1.53, shell.north - 1.97);
	instrument.rotation.y = -Math.PI / 2;
	scene.add(instrument);
	hangFromRail(workshop, instrument, 'west', [new T.Vector3(0, 0.25, 0)]);
	const mount = new T.Mesh(cube, dark);
	mount.scale.set(0.19, 0.5, 0.036);
	instrument.add(mount);
	const scale = dialFace(workshop, 360, 960, c => {
		c.fillStyle = '#e8dfc5';
		c.fillRect(0, 0, 360, 960);
		c.textAlign = 'center';
		c.fillStyle = '#352c20';
		c.font = 'bold 54px Georgia';
		c.fillText(workshop.text('Outdoor'), 180, 78, 325);
		c.font = '48px Georgia';
		c.fillText('°C', 180, 145);
		for (const { value, major } of graduations({
			min: 0,
			max: 120,
			tick: 2,
			major: 10,
		})) {
			const y = 846 - value * 5.5;
			c.fillRect(198, y - 2, major ? 34 : 16, 4);
			if (major) c.fillText(String(value - 60), 282, y + 15);
		}
		c.fillStyle = '#ab9b88';
		c.fillRect(169, 186, 22, 660);
	});
	const face = new T.Mesh(
		new T.PlaneGeometry(0.18, 0.48),
		scale
	);
	face.position.z = 0.019;
	instrument.add(face);
	const spirit = mat(0x9e3326);
	const bulb = new T.Mesh(sphere, spirit);
	const base = (0.5 - 846 / 960) * 0.48;
	bulb.position.set(0, base - 0.009, 0.022);
	bulb.scale.set(0.012, 0.015, 0.005);
	instrument.add(bulb);
	const column = new T.Mesh(cube, spirit);
	instrument.add(column);
	return (celsius: number) => {
		const height =
			((T.MathUtils.clamp(celsius, -60, 60) + 60) * 5.5 * 0.48) / 960;
		column.scale.set(0.006, height, 0.003);
		column.position.set(0, base + height / 2, 0.022);
	};
}
