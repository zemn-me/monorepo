// The route uses this value across a module boundary. Closure can fold the
// private field access without changing the public React state contract.
export class Counter {
	constructor(private readonly previous: number) {}
	increment() {
		return this.previous + 1;
	}
}
