import { nextCount } from './step.js';

export class Counter {
	private readonly offset = 0;
	constructor(private readonly previous: number) {}
	increment() {
		return nextCount(this.previous) + this['offset'];
	}
}
