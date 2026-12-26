import * as T from 'three';

export const eyepieceField = 2.5;
export const objectiveRadius = .121;
const observing = new WeakSet<T.Camera>();
const target = new T.Vector3();

// The objective collects unresolved starlight over its clear area. The
// throughput includes glass and eyepiece losses relative to a dark-adapted eye.
const stellarGain = .7 * (2 * objectiveRadius / .007) ** 2;
export function pointSourceGain(camera: T.Camera) {
	return observing.has(camera) ? stellarGain : 1;
}

export function sightThrough(tube: T.Object3D, camera: T.PerspectiveCamera) {
	observing.add(camera);
	camera.position.copy(tube.localToWorld(target.set(-1.27,0,0)));
	camera.parent?.worldToLocal(camera.position);
	camera.lookAt(tube.localToWorld(target.set(-2,0,0)));
}

export function leaveEyepiece(camera: T.Camera) {
	observing.delete(camera);
}
