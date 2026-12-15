import { expect, test } from '@jest/globals';
import { heatPumpMode } from './heat-pump.js';

test('a warming day moves from heating through standby into cooling without cycling near a threshold', () => {
	let mode: ReturnType<typeof heatPumpMode> = 'idle';
	const modes = [20, 21.5, 22, 22.5, 24, 22.5, 22].map(temp => {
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
