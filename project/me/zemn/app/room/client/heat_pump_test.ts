import { expect, test } from '@jest/globals';
import { heatPumpMode } from './heat-pump.js';

test('a warming day moves from heating through standby into cooling without cycling near a threshold', () => {
	let mode: ReturnType<typeof heatPumpMode> = 'idle';
	const modes = [16, 18, 19, 25, 27, 25, 24].map(temp => {
		mode = heatPumpMode(temp, mode);
		return mode;
	});
	expect(modes).toEqual([
		'heating',
		'heating',
		'idle',
		'idle',
		'cooling',
		'cooling',
		'idle',
	]);
});
