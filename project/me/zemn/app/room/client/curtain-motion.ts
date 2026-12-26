import { Spring } from './spring.js';

export interface CurtainStroke {
	remaining: number; // signed metres to the new equilibrium
	velocity: number; // metres per second at the moment of the pull
	frequency: number;
}
export type CurtainSound = (pole: {x:number; y:number; z:number}, stroke: CurtainStroke) => (() => void) | undefined;

export class CurtainMotion extends Spring {
	readonly frequency: number;
	private stopSound?: () => void;
	constructor(private readonly distance: number, drop: number) {
		super();
		// A critically damped pull covers 90% of its travel in 3.89/omega.
		// Allow time to take up the cloth, then to draw it across the pole.
		this.frequency = 3.89 / (.35 + distance / .85 + .12 * Math.sqrt(drop * distance));
	}
	pull(closed: boolean, reduced: boolean, pole: {x:number; y:number; z:number}, sound?: CurtainSound) {
		this.stopSound?.();
		this.stopSound = sound?.(pole, {
			remaining: (Number(closed) - this.value) * this.distance,
			velocity: this.speed * this.distance,
			frequency: this.frequency,
		});
		this.aim(Number(closed), reduced);
	}
	step(dt: number) {
		const moving = this.advance(dt, this.frequency);
		if (!moving) this.stopSound = undefined;
		return moving;
	}
}
