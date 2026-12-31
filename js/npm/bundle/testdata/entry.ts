import { Counter } from './counter.js';

const counter = new Counter();
const options = { step: 3 } satisfies Record<string, number>;
export function increase(input: { publicStep?: number }) {
	return { publicTotal: counter.increment(input.publicStep ?? options.step) };
}
export { increase as alias };
export function factory<T>(items: T[]) {
	return () => items[0];
}
