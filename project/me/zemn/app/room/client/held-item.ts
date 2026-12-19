import * as T from 'three';

export const carrySeconds = 0.56;

function ease(t: number) {
	const u = T.MathUtils.clamp(t, 0, 1);
	return u * u * (3 - 2 * u);
}

// Work in the storage parent's coordinates so the return follows a moving drawer.
export function carryItem(item: T.Object3D, held: T.Object3D, cleared: T.Vector3, turn?: T.Quaternion) {
	const parent = item.parent!;
	const home = item.position.clone(), rotation = item.quaternion.clone(), size = item.scale.clone();
	const destination = new T.Vector3(), orientation = new T.Quaternion(), parentRotation = new T.Quaternion();
	return (progress: number, curve = ease) => {
		parent.worldToLocal(held.getWorldPosition(destination));
		parent.getWorldQuaternion(parentRotation).invert();
		held.getWorldQuaternion(orientation).premultiply(parentRotation);
		if (turn) orientation.multiply(turn);
		// Lift the object clear before rotating and bringing it toward the reader.
		const reach = curve((progress - 0.25) / 0.75);
		item.position.lerpVectors(home, cleared, curve(progress / 0.25)).lerp(destination, reach);
		item.quaternion.slerpQuaternions(rotation, orientation, reach);
		item.scale.copy(size).multiplyScalar(T.MathUtils.lerp(1, held.scale.x, reach));
	};
}
