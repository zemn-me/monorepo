import { Counter } from './count.js';

self.onmessage = (event: MessageEvent<number>) => {
	self.postMessage(new Counter(event.data).increment());
};
