import type { Object3D } from 'three';
import { Spring } from './spring.js';

export type DrawerMotion = (runners: DrawerRunners, moving: boolean, closing: boolean) => void;

// Dimensions are in metres, including for drawers imported from cabinet CAD.
// A runner owns both its travel and the start/stop of its slide sound.
export class DrawerRunners {
	private readonly spring = new Spring();
	private moving = false;
	private open = false;

	constructor(readonly drawer: Object3D, readonly width: number, readonly depth: number, readonly contact: Object3D = drawer) {}

	get fraction() { return this.spring.value; }

	advance(open: boolean, dt: number, motion?: DrawerMotion) {
		if (open === this.open && !this.moving) return false;
		this.open = open;
		motion?.(this, true, !open);
		const target = open ? 1 : 0;
		this.spring.aim(target);
		// A hand pull takes about 0.35 s to cover 90% of the travel.
		this.spring.advance(dt, 11);
		// Seat the runner and play its stop together within the last millimetre.
		this.moving = Math.abs(target - this.fraction) * this.depth > 0.001;
		if (!this.moving) this.spring.aim(target, true);
		if (!this.moving) motion?.(this, false, !open);
		return this.moving;
	}
}
