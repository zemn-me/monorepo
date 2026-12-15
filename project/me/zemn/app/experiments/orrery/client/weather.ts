import { Temporal } from 'temporal-polyfill';
import type { Season } from '#root/ts/time/season.js';
import { coordinatesForTimeZone } from '#root/ts/time/coordinates/index.js';
export interface LocalEnvironment {
	zone: string;
	season: Season;
}
const seasonNames = ['Winter', 'Spring', 'Summer', 'Autumn'] as const;

// Seasonal lake weather, evaluated in the same civil time as the study clock.
export const studyClimate = (() => {
	const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
	const smooth = (n: number) => {
		n = clamp(n);
		return n * n * (3 - 2 * n);
	};
	const hash = (n: number) => {
		const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
		return x - Math.floor(x);
	};
	function noise(t: number, seed: number) {
		const i = Math.floor(t),
			w = smooth(t - i);
		return hash(i + seed) * (1 - w) + hash(i + seed + 1) * w;
	}
	function state(date: Date, { zone, season }: LocalEnvironment) {
		const local = Temporal.Instant.fromEpochMilliseconds(
			date.getTime()
		).toZonedDateTimeISO(zone);
		// When a zone has no representative city, use its standard meridian.
		const [latitude, longitude] = coordinatesForTimeZone(zone) ?? [
			0,
			(local.offsetNanoseconds / 3_600_000_000_000) * 15,
		];
		const day = Date.UTC(local.year, local.month - 1, local.day) / 86400000;
		const doy = local.dayOfYear;
		const hour = local.hour + local.minute / 60;
		const phase =
				((doy - 200) * 2 * Math.PI) / 365.2425 +
				(latitude < 0 ? Math.PI : 0),
			lat = (latitude * Math.PI) / 180;
		const b = ((doy - 81) * 2 * Math.PI) / 365.2425;
		const equation =
			9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
		const solarHour =
			(date.getUTCHours() +
				date.getUTCMinutes() / 60 +
				longitude / 15 +
				equation / 60 +
				24) %
			24;
		const dec = 0.409 * Math.sin(((doy - 81) * 2 * Math.PI) / 365.2425),
			ha = ((solarHour - 12) * Math.PI) / 12;
		const elevation = Math.asin(
			Math.sin(lat) * Math.sin(dec) +
				Math.cos(lat) * Math.cos(dec) * Math.cos(ha)
		);
		const daylight = smooth((elevation + 0.118) / 0.42),
			twilight = Math.exp(-Math.pow((elevation - 0.025) / 0.135, 2));
		const t = date.getTime() / 3600000 + longitude * 0.47 + latitude * 0.61,
			front = 0.76 * noise(t / 22, 34) + 0.24 * noise(t / 5, 127);
		let cloud = clamp((front - 0.18) * 1.29 + 0.08 * (1 - Math.cos(phase)));
		const arid =
			/Phoenix|Riyadh|Dubai|Muscat|Qatar|Kuwait|Baghdad|Cairo|Tripoli|Khartoum|Riyadh/.test(
				zone
			);
		const degrees = Math.abs(latitude),
			temp =
				27 -
				0.34 * degrees -
				Math.max(0, degrees - 47) * 0.39 +
				(arid ? 6 : 0) +
				Math.min(17, degrees * 0.24) * Math.cos(phase) +
				3.4 * Math.cos(((solarHour - 15) * Math.PI) / 12) +
				7 * (noise(t / 60, 5) - 0.5);
		if (arid) cloud = clamp((cloud - 0.3) * 1.13);
		if (
			/Los_Angeles|Vancouver|Lisbon|Athens|Madrid|Rome|Santiago|Perth|Cape_Town/.test(
				zone
			)
		)
			cloud = clamp(cloud - 0.21 * Math.cos(phase));
		const wet = smooth((cloud - 0.61) / 0.2),
			mist =
				clamp((0.27 - daylight) * 1.4 + 0.45 * cloud) *
				Math.exp(-Math.pow((solarHour - 6.6) / 3.0, 2));
		const kind =
			wet > 0.19
				? temp < 1
					? 'snow'
					: 'rain'
				: mist > 0.23
					? 'mist'
					: cloud > 0.55
						? 'overcast'
						: 'fair';
		const direct = daylight * (1 - smooth((cloud - 0.23) / 0.55));
		const mode =
			daylight < 0.21 ? 'Night' : direct < 0.34 ? 'Cloud' : 'Sun';
		return {
			latitude,
			longitude,
			zone,
			solarHour,
			day,
			hour,
			cloud,
			wet,
			mist,
			temp,
			kind,
			daylight,
			twilight,
			direct,
			mode,
			elevation,
			ha,
			dec,
			season: seasonNames[season],
			localHour: local.hour,
			localMinute: local.minute,
		};
	}
	function paint(
		canvas: HTMLCanvasElement,
		image: HTMLImageElement,
		s: ReturnType<typeof state>
	) {
		const w = canvas.width,
			h = canvas.height,
			c = canvas.getContext('2d', { willReadFrequently: true });
		if (!c) return;
		// The crop keeps the distant hills and the lake, clear of the photographer's railing.
		c.drawImage(
			image,
			image.width * 0.35,
			image.height * 0.22,
			image.width * 0.62,
			image.height * 0.41,
			0,
			0,
			w,
			h
		);
		const frame = c.getImageData(0, 0, w, h),
			p = frame.data;
		const daylight = s.daylight,
			shade = 0.065 + 0.935 * Math.sqrt(daylight),
			warm = s.twilight * (1 - 0.94 * s.cloud);
		const cloudField = document.createElement('canvas');
		cloudField.width = 64;
		cloudField.height = 32;
		const sc = cloudField.getContext('2d');
		if (!sc) return;
		const cloudPixels = sc.createImageData(64, 32);
		for (let y = 0; y < 32; y++)
			for (let x = 0; x < 64; x++) {
				const drift = s.day * 0.07 + s.hour * 0.08;
				let value = 0;
				for (const [scale, gain] of [
					[13, 0.58],
					[6, 0.27],
					[2.5, 0.15],
				] as const) {
					const a = x / scale + drift,
						b = y / (scale * 0.58),
						j = Math.floor(b);
					value +=
						gain *
						((1 - smooth(b - j)) * noise(a, j * 333) +
							smooth(b - j) * noise(a, (j + 1) * 333));
				}
				const i = 4 * (y * 64 + x);
				cloudPixels.data.set(
					[value * 255, value * 255, value * 255, 255],
					i
				);
			}
		sc.putImageData(cloudPixels, 0, 0);
		c.drawImage(cloudField, 0, 0, w, h);
		const field = c.getImageData(0, 0, w, h).data;
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const i = 4 * (y * w + x),
					v = y / h,
					r = p[i]!,
					g = p[i + 1]!,
					b = p[i + 2]!,
					l = 0.24 * r + 0.55 * g + 0.21 * b;
				const sky = v < 0.66 && b > r * 0.94 && l > 73,
					water = v > 0.62 && b > r * 1.01,
					air = sky ? 1 : water ? 0.39 : 0.11;
				const density =
					clamp((field[i]! / 255 - 0.45 + s.cloud * 0.72) * 1.85) *
					s.cloud;
				const grey = sky
					? 165 + 31 * v + 40 * (field[i]! / 255 - 0.5)
					: water
						? 92 + (28 * field[i]!) / 255
						: l;
				const veil = clamp(
					Math.max(density, 0.87 * s.wet) * air +
						s.mist *
							(0.35 + 0.6 * Math.exp(-Math.abs(v - 0.64) * 5))
				);
				let rr = r * (1 - veil) + grey * veil,
					gg = g * (1 - veil) + grey * veil,
					bb = b * (1 - veil) + (grey + 5) * veil;
				if (!sky && !water && s.season === 'Autumn') {
					rr += 14;
					gg -= 3;
				}
				if (!sky && !water && s.temp < 0) {
					const snow = clamp((l - 10) / 78) * 0.84;
					rr += (177 - rr) * snow;
					gg += (184 - gg) * snow;
					bb += (191 - bb) * snow;
				}
				if (water && s.temp < -3) {
					const ice =
						smooth((-s.temp - 3) / 12) *
						smooth((0.89 - v) * 5 + (field[i]! / 255 - 0.5) * 0.8);
					rr += (151 - rr) * ice;
					gg += (168 - gg) * ice;
					bb += (174 - bb) * ice;
				}
				const horizon = warm * Math.exp(-Math.abs(v - 0.64) * 3.5);
				p[i] = clamp(
					rr * shade * (1 - 0.18 * s.cloud) + 67 * horizon,
					0,
					255
				);
				p[i + 1] = clamp(
					gg * shade * (1 - 0.16 * s.cloud) + 22 * horizon,
					0,
					255
				);
				p[i + 2] = clamp(
					bb * shade * (1 - 0.12 * s.cloud) +
						7 * (1 - daylight) -
						8 * horizon,
					0,
					255
				);
			}
		c.putImageData(frame, 0, 0);
		if (daylight < 0.1 && s.cloud < 0.55) {
			for (let i = 0; i < 125; i++) {
				c.fillStyle =
					'rgba(199,215,238,' +
					0.38 * hash(i + 310) * (1 - s.cloud) +
					')';
				c.fillRect(hash(i + 10) * w, hash(i + 100) * h * 0.55, 1, 1);
			}
		}
	}
	return { state, paint };
})();

export type Climate = ReturnType<typeof studyClimate.state>;
