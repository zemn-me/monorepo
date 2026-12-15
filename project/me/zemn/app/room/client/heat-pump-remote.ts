import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function placeHeatPumpRemote(
	{ black, brass, mat }: SceneWorkshop,
	targets: T.Object3D[],
	togglePower: () => boolean
) {
	const remote = new T.Group();
	remote.name = 'Heat pump remote';
	const outline = new T.Shape();
	const width = 0.056, length = 0.137, radius = 0.008;
	const x = width / 2, y = length / 2;
	outline.moveTo(-x + radius, -y);
	outline.lineTo(x - radius, -y);
	outline.quadraticCurveTo(x, -y, x, -y + radius);
	outline.lineTo(x, y - radius);
	outline.quadraticCurveTo(x, y, x - radius, y);
	outline.lineTo(-x + radius, y);
	outline.quadraticCurveTo(-x, y, -x, y - radius);
	outline.lineTo(-x, -y + radius);
	outline.quadraticCurveTo(-x, -y, -x + radius, -y);
	const body = new T.Mesh(new T.ExtrudeGeometry(outline, {
		depth: 0.014, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 3,
	}), mat(0xd9cbaa));
	body.rotation.x = -Math.PI / 2;
	body.position.y = 0.002;
	remote.add(body);
	const rocker = new T.Mesh(new T.BoxGeometry(0.029, 0.008, 0.043), black);
	rocker.position.set(0, 0.022, -0.014);
	remote.add(rocker);
	const ring = new T.Mesh(new T.TorusGeometry(0.008, 0.0009, 8, 32, 1.64 * Math.PI), brass);
	ring.rotation.set(-Math.PI / 2, 0, 0.68 * Math.PI);
	ring.position.y = 0.005;
	const stroke = new T.Mesh(new T.BoxGeometry(0.0018, 0.0016, 0.009), brass);
	stroke.position.set(0, 0.005, -0.006);
	rocker.add(ring, stroke);
	rocker.rotation.x = 0.13;
	const toggle = () => { rocker.rotation.x = togglePower() ? 0.13 : -0.13; };
	for (const part of [body, rocker, ring, stroke]) {
		part.userData.togglePower = toggle;
		targets.push(part);
	}
	return remote;
}
