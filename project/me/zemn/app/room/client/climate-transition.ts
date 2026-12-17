import * as T from 'three';
import type { Climate } from './weather.js';
import { solarDirection } from './garden.js';

// A fixed duration gives the same arrival time at every display refresh rate.
export const transitionMilliseconds = 1600;
const identity = new T.Quaternion();

function aroundDial(from: number, to: number, period: number, mix: number) {
	const delta =
		T.MathUtils.euclideanModulo(to - from + period / 2, period) -
		period / 2;
	return T.MathUtils.euclideanModulo(from + mix * delta, period);
}

export function climateTransition() {
	let start: Climate, target: Climate, current: Climate;
	let since: number,
		moving = false;
	const sun = new T.Vector3(),
		fromSun = new T.Vector3(),
		toSun = new T.Vector3();
	const arc = new T.Quaternion(),
		rotation = new T.Quaternion();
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
			sun.copy(toSun);
			moving = false;
		} else {
			for (const key of [
				'latitude',
				'dec',
				'daylight',
				'daylightHours',
				'cloud',
				'direct',
				'twilight',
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
			sun.copy(fromSun).applyQuaternion(
				rotation.slerpQuaternions(identity, arc, mix)
			);
		}
		return mix;
	}
	return {
		set(next: Climate, now: number) {
			const direction = solarDirection(next.latitude, next.dec, next.ha);
			if (!target) {
				target = current = next;
				sun.copy(direction);
				return;
			}
			sample(now);
			start = current;
			target = next;
			current = { ...next };
			fromSun.copy(sun);
			toSun.copy(direction);
			arc.setFromUnitVectors(fromSun, toSun);
			since = now;
			moving = true;
			sample(now);
		},
		sample,
		get current() {
			return current;
		},
		get moving() {
			return moving;
		},
		sun,
	};
}
