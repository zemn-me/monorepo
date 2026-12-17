import * as T from 'three';
import { buildTassel } from './tassel.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function cabinetKey({ brass, black }: SceneWorkshop, name: string) {
	const lock = new T.Group();
	const plate = new T.Mesh(
		new T.CylinderGeometry(0.023, 0.023, 0.004, 28),
		brass
	);
	plate.rotation.x = Math.PI / 2;
	plate.scale.x = 0.77;
	lock.add(plate);
	const keyhole = new T.Mesh(
		new T.ShapeGeometry(
			new T.Shape()
				.moveTo(-0.004, -0.01)
				.lineTo(0.004, -0.01)
				.lineTo(0.002, 0.001)
				.absarc(0, 0.005, 0.005, -Math.PI / 3, (4 * Math.PI) / 3, false)
				.closePath()
		),
		black
	);
	keyhole.position.z = 0.0023;
	lock.add(keyhole);
	const key = new T.Group();
	key.name = name;
	lock.add(key);
	const shaft = new T.Mesh(
		new T.CylinderGeometry(0.003, 0.003, 0.039, 12),
		brass
	);
	shaft.rotation.x = Math.PI / 2;
	shaft.position.z = 0.0195;
	const bow = new T.Mesh(new T.TorusGeometry(0.013, 0.003, 10, 28), brass);
	bow.rotation.x = Math.PI / 2;
	bow.scale.y = 0.8;
	bow.position.z = 0.047;
	key.add(shaft, bow);
	// At the side of the bow the brass curves along the shaft axis. The
	// cord passes through the eye and settles on that same rail in either position.
	const suspension = new T.Group();
	suspension.position.set(-0.013, 0, bow.position.z);
	key.add(suspension);
	const tassel = buildTassel(6.2, {
		silk: 0x305c50, shadow: 0x193c37, braid: 0xb08642, twist: 0xd5b875, accent: 0x557965,
	});
	tassel.name = 'Passementerie key tassel';
	tassel.rotation.x = -Math.PI / 2;
	tassel.scale.setScalar(0.00054);
	suspension.add(tassel);
	function setTurned(turned: boolean) {
		key.rotation.z = turned ? Math.PI / 2 : 0;
		suspension.rotation.z = -key.rotation.z;
	}
	return { lock, key, setTurned, plate, keyhole, parts: [plate, keyhole, shaft, bow, tassel] };
}
