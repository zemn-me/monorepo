import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { wallSwitch } from './light-switch.js';

export function buildSetteeLight(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	electric: number
) {
	const { scene, brass, mat, mesh } = workshop;
	const x = -3.8,
		z = 0.13,
		y = 1.69;
	const plate = mesh(
		new T.CylinderGeometry(0.066, 0.063, 0.032, 40),
		brass,
		x,
		y,
		z
	);
	plate.rotation.z = Math.PI / 2;
	const neck = new T.CatmullRomCurve3([
		new T.Vector3(x, y, z),
		new T.Vector3(x + 0.14, y + 0.035, z),
		new T.Vector3(x + 0.24, y + 0.16, z),
		new T.Vector3(x + 0.31, y + 0.14, z),
		new T.Vector3(x + 0.33, y + 0.075, z),
	]);
	mesh(new T.TubeGeometry(neck, 24, 0.012, 12, false), brass, 0, 0, 0);
	const cx = x + 0.33,
		cy = y + 0.045;
	mesh(new T.CylinderGeometry(0.035, 0.042, 0.06, 32), brass, cx, cy, z);
	const opal = mat(0xf2dfba, {
		roughness: 0.4,
		side: T.DoubleSide,
		emissive: 0xffc881,
		emissiveIntensity: 0.48,
	});
	const contour = [
		[0.035, -0.025],
		[0.05, -0.044],
		[0.07, -0.062],
		[0.084, -0.1],
		[0.112, -0.147],
		[0.119, -0.151],
		[0.119, -0.157],
		[0.111, -0.158],
	];
	const shade = mesh(
		new T.LatheGeometry(
			contour.map(([r, h]) => new T.Vector2(r, h)),
			48
		),
		opal,
		cx,
		cy,
		z
	);
	shade.name = 'Settee reading bracket';
	const light = new T.SpotLight(0xffcf9d, electric * 0.74, 4, 1.03, 0.88, 2);
	light.position.set(cx, cy - 0.16, z);
	light.target.position.set(-3.2, 0.58, -0.43);
	scene.add(light, light.target);
	// Light transmitted by the opal lights the adjacent plaster as well as the lap.
	const spill = new T.PointLight(0xffd7a6, electric * 0.17, 3, 2);
	spill.position.set(cx, cy - 0.12, z);
	scene.add(spill);
	wallSwitch(
		workshop,
		targets,
		scene,
		[x, 1.08, z + 0.16],
		Math.PI / 2,
		'Settee reading light switch',
		on => {
			light.intensity = on ? electric * 0.74 : 0;
			spill.intensity = on ? electric * 0.17 : 0;
			opal.emissiveIntensity = on ? 0.48 : 0;
		}
	);
	return light;
}
