import * as T from 'three';

export function createFloorTarget(scene, targets) {
	const floorTarget = new T.Mesh(
		new T.PlaneGeometry(7.6, 6.6),
		new T.MeshBasicMaterial({ visible: false })
	);
	floorTarget.rotation.x = -Math.PI / 2;
	floorTarget.position.y = 0.012;
	scene.add(floorTarget);
	targets.push(floorTarget);
	return floorTarget;
}

export function firstSolidHit(ray, scene, rig, held, floorTarget) {
	return ray.intersectObjects(scene.children, true).find(h => {
		if (!h.object.isMesh || h.object === floorTarget) return false;
		for (let p = h.object; p; p = p.parent)
			if (!p.visible || p === rig || p === held) return false;
		return true;
	});
}
