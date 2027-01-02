import { Counter } from './count.js';

// ADVANCED must keep both the method receiver and its enabled field.
const counter = {
	enabled: true,
	increment(value: number) {
		return this.enabled ? new Counter(value).increment() : value;
	},
};

self.onmessage = (event: MessageEvent<number>) => {
	self.postMessage(counter.increment(event.data));
};
