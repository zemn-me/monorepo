import { trainExhaust, trainWhistle } from './synthesis.js';

// Render once per study visit, on demand. The worker relinquishes both
// arrays to the audio context's thread without serializing their samples.
const exhaust = trainExhaust(), whistle = trainWhistle();
self.postMessage({exhaust,whistle},{transfer:[exhaust.buffer,whistle.buffer]});
