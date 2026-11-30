import { memo } from 'react';
import { SlideRule } from '#root/project/me/zemn/app/experiments/space_junk/slide_rule.js';

export const NumericSlideRule = memo(function NumericSlideRule({
	label,
	value,
	min,
	max,
	pitch,
	tick,
	major,
	unit = '',
	onChange,
}: {
	label: string;
	value: number;
	min: number;
	max: number;
	pitch: number;
	tick: number;
	major: number;
	unit?: string;
	onChange: (value: number) => void;
}) {
	const readout = `${value}${unit}`;
	return (
		<SlideRule
			label={label}
			readout={readout}
			centre={value}
			min={min}
			max={max}
			pitch={pitch}
			tick={tick}
			major={major}
			tickLabel={String}
			readPosition={() => value}
			seek={mark =>
				onChange(Math.min(max, Math.max(min, Math.round(mark))))
			}
			inputProps={{
				min,
				max,
				step: 1,
				value,
				'aria-valuetext': readout,
				onChange: event => onChange(event.currentTarget.valueAsNumber),
			}}
		/>
	);
});
