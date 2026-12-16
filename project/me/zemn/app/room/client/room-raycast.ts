import { shell } from './room-dimensions.js';
import * as T from 'three';

export function createFloorTarget(scene: T.Scene, targets: T.Object3D[]) {
	const floorTarget = new T.Mesh(
		new T.PlaneGeometry(shell.west - shell.east, shell.north - shell.south),
		new T.MeshBasicMaterial({ visible: false })
	);
	floorTarget.rotation.x = -Math.PI / 2;
	floorTarget.position.set((shell.west + shell.east) / 2, 0.012, (shell.north + shell.south) / 2);
	scene.add(floorTarget);
	targets.push(floorTarget);
	return floorTarget;
}

export function firstSolidHit(
	ray: T.Raycaster,
	scene: T.Scene,
	rig: T.Object3D,
	held: T.Object3D,
	floorTarget: T.Object3D
) {
	return ray.intersectObjects(scene.children, true).find(h => {
		if (!(h.object instanceof T.Mesh) || h.object === floorTarget || h.object.userData.action === 'window-passage')
			return false;
		for (let p: T.Object3D | null = h.object; p; p = p.parent)
			if (!p.visible || p === rig || p === held) return false;
		return true;
	});
}
