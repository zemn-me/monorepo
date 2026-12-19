import * as T from 'three';
import { type Climate, studyClimate } from './weather.js';
import type { nightSky } from './night-sky.js';

// A fixed duration gives the same arrival time at every display refresh rate.
export const transitionMilliseconds = 1600;

function aroundDial(from: number, to: number, period: number, mix: number) {
	const delta =
		T.MathUtils.euclideanModulo(to - from + period / 2, period) -
		period / 2;
	return T.MathUtils.euclideanModulo(from + mix * delta, period);
}

export function climateTransition(sky: ReturnType<typeof nightSky>) {
	let start: Climate, target: Climate, current: Climate;
	let since: number,
		moving = false;
	let illuminated: Climate;
	function illuminate(mix: number) {
		sky.update(target, mix);
		const visible = sky.uniforms.solarVisibility.value;
		const elevation = Math.asin(T.MathUtils.clamp(sky.uniforms.solar.value.y, -1, 1));
		const light = studyClimate.sunlight(elevation, current.cloud);
		light.daylight *= T.MathUtils.lerp(.014, 1, visible);
		illuminated = { ...current, ...light };
	}
	function sample(now: number) {
		if (!moving) return 1;
		const t = T.MathUtils.clamp(
			(now - since) / transitionMilliseconds,
			0,
			1
		);
		const mix = t * t * (3 - 2 * t);
		if (t === 1) {
			current = target;
			moving = false;
		} else {
			for (const key of [
				'latitude',
				'daylightHours',
				'cloud',
				'wet',
				'mist',
				'temp',
				'windX',
				'windZ',
				'gustPhase',
				'winter',
				'spring',
				'summer',
				'autumn',
				'leafCover',
				'fallenLeafCover',
			] as const)
				current[key] = T.MathUtils.lerp(start[key], target[key], mix);
			current.solarHour = aroundDial(start.solarHour,target.solarHour,24,mix);
			current.hour = aroundDial(start.hour, target.hour, 12, mix);
			current.localMinute = aroundDial(
				start.localMinute,
				target.localMinute,
				60,
				mix
			);
			for (const key of ['sunriseMinute', 'sunsetMinute'] as const) {
				const from = start[key],
					to = target[key];
				current[key] =
					from === null || to === null
						? from
						: aroundDial(from, to, 1440, mix);
			}
			current.polar = start.polar;
			const delta =
				T.MathUtils.euclideanModulo(
					target.longitude - start.longitude + 180,
					360
				) - 180;
			current.longitude =
				T.MathUtils.euclideanModulo(
					start.longitude + delta * mix + 180,
					360
				) - 180;
		}
		illuminate(mix);
		return mix;
	}
	return {
		set(next: Climate, now: number) {
			if (!target) {
				target = current = next;
				illuminate(1);
				return;
			}
			sample(now);
			start = current;
			target = next;
			current = { ...next };
			since = now;
			moving = true;
			sample(now);
		},
		sample,
		get current() {
			return illuminated;
		},
		get moving() {
			return moving;
		},
		sun: sky.uniforms.solar.value,
	};
}
