import { Counter, label } from './counter.js';

const counter = new Counter();
const options = { step: 3 } satisfies Record<string, number>;
export function increase(input: { publicStep?: number }) {
	return { publicTotal: counter.increment(input.publicStep ?? options.step) };
}
export { increase as alias };
export function factory<T>(items: T[]) {
	return () => items[0];
}

export class Meter {
	constructor(public reading: number) {}
	get doubled() {
		return this.reading * 2;
	}
	set resetTo(value: number) {
		this.reading = value;
	}
}

// The public and internal objects deliberately share a structural type.
export function greet(input: { displayName: string }) {
	return label({ displayName: input.displayName });
}

const distances = { north: 12347, south: 29143 } as const;
export function totalDistance() {
	return distances.north + distances.south;
}

type Point = [[number], [number], [number]];
type Edge = readonly [Point, Point];

export function edges(start: Point, end: Point): readonly Edge[] {
	return [[start, end]];
}

type Tree = <R>(visit: (value: number, next: Tree | null) => R) => R;
export function branch(value: number, next: Tree | null): Tree {
	return visit => visit(value, next);
}
