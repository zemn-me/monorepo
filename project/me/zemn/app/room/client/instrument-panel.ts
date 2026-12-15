import { wallThermometer } from './thermometer.js';
import type { Climate } from './weather.js';
import { graduations } from '#root/ts/math/graduations/index.js';
import { hangFromRail } from './picture-rail.js';
import { buildPanelLight } from './panel-light.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// The clear aisle beside the bureau gives a standing reader a straight approach.
export function buildInstrumentPanel(
	workshop: SceneWorkshop,
	targets: T.Object3D[]
) {
	const { scene, mat, dark, brass, black, cube, sphere, surface } = workshop;
	const board = new T.Mesh(new T.BoxGeometry(1.12, 0.87, 0.044), dark);
	board.position.set(3.81, 1.49, 2.18);
	board.rotation.y = -Math.PI / 2;
	scene.add(board);
	for (const x of [-0.48, 0.48])
		hangFromRail(workshop, board, 'west', [new T.Vector3(x, 0.438, 0)]);
	buildPanelLight(workshop, targets, 1.99, 1.52, 2.17, 1.49);
	function panelMeter(
		z: number,
		title: 'Battery' | 'Connection',
		marks: [number, string][],
		divisions: number
	) {
		const group = new T.Group();
		scene.add(group);
		group.name = title;
		group.position.set(3.7, 1.66, z);
		group.rotation.y = -Math.PI / 2;
		const { ctx, texture } = surface(512, 512, c => {
			c.fillStyle = '#e9dfbc';
			c.fillRect(0, 0, 512, 512);
			c.translate(256, 256);
			c.strokeStyle = c.fillStyle = '#27231c';
			c.lineWidth = 4;
			c.beginPath();
			c.arc(0, 0, 150, -Math.PI * 0.75, -Math.PI * 0.25);
			c.stroke();
			const sweep = Math.PI / 2;
			for (const { value: i, major } of graduations({
				min: 0,
				max: divisions,
				tick: 1,
				major: Math.min(5, divisions),
			})) {
				c.save();
				c.rotate(-sweep / 2 + (sweep * i) / divisions);
				c.fillRect(-2, -150, 4, major ? 17 : 9);
				c.restore();
			}
			c.textAlign = 'center';
			c.textBaseline = 'middle';
			c.font = 'bold 35px Georgia';
			for (const [fraction, text] of marks) {
				const a = (fraction - 0.5) * sweep;
				c.fillText(text, 192 * Math.sin(a), -192 * Math.cos(a));
			}
			c.font = 'bold 45px Georgia';
			c.fillText(workshop.text(title), 0, 83);
			if (title === 'Battery') {
				c.font = 'bold 28px Georgia';
				c.fillText(workshop.text('PER CENT'), 0, 138);
				c.font = 'bold 25px Georgia';
				c.fillText(workshop.text('No reading'), -116, 29);
				c.fillRect(-154, -3, 12, 6);
			}
		});
		const housing = new T.Mesh(
			new T.CylinderGeometry(0.22, 0.22, 0.09, 64),
			dark
		);
		housing.rotation.x = Math.PI / 2;
		housing.position.z = -0.046;
		group.add(housing);
		group.add(
			new T.Mesh(
				new T.CircleGeometry(0.212, 64),
				mat(0xffffff, { map: texture })
			)
		);
		group.add(new T.Mesh(new T.TorusGeometry(0.213, 0.007, 12, 64), brass));
		const pointer = new T.Group();
		const needle = new T.Mesh(cube, black);
		needle.scale.set(0.0045, 0.126, 0.003);
		needle.position.y = 0.06;
		pointer.position.z = 0.009;
		pointer.add(needle);
		group.add(pointer);
		const cap = new T.Mesh(sphere, brass);
		cap.scale.setScalar(0.017);
		cap.position.z = 0.024;
		group.add(cap);
		let displayedState = '';
		return (fraction: number | null, state = '') => {
			if (state !== displayedState) {
				displayedState = state;
				ctx.fillStyle = '#e9dfbc';
				ctx.fillRect(-130, 160, 260, 39);
				ctx.fillStyle = '#27231c';
				ctx.font = 'bold 30px Georgia';
				ctx.fillText(state, 0, 180, 250);
				texture.needsUpdate = true;
			}
			pointer.rotation.z =
				fraction === null
					? Math.PI / 2
					: ((0.5 - fraction) * Math.PI) / 2;
		};
	}
	const charge = panelMeter(
		1.91,
		'Battery',
		[
			[0, '0'],
			[0.5, '50'],
			[1, '100'],
		],
		20
	);
	const line = panelMeter(
		2.45,
		'Connection',
		[
			[0, workshop.text('Offline')],
			[1, workshop.text('Online')],
		],
		1
	);
	const meterEvents = new AbortController();
	const meterOptions = { signal: meterEvents.signal };
	const readLine = () => line(navigator.onLine ? 1 : 0);
	readLine();
	window.addEventListener('online', readLine, meterOptions);
	window.addEventListener('offline', readLine, meterOptions);
	charge(null);
	type Battery = EventTarget & {
		readonly level: number;
		readonly charging: boolean;
	};
	const device = navigator as Navigator & {
		getBattery?: () => Promise<Battery>;
	};
	device
		.getBattery?.()
		.then(battery => {
			if (meterEvents.signal.aborted) return;
			const readCharge = () => {
				const level =
					Number.isFinite(battery.level) &&
					battery.level >= 0 &&
					battery.level <= 1
						? battery.level
						: null;
				const state = battery.charging
					? level === 1
						? 'Fully charged'
						: 'Charging'
					: 'Discharging';
				charge(level, workshop.text(state));
			};
			readCharge();
			battery.addEventListener(
				'chargingchange',
				readCharge,
				meterOptions
			);
			battery.addEventListener('levelchange', readCharge, meterOptions);
		})
		.catch(() => {
			/* The browser can withhold the battery reading. */
		});
	const pivotY = 265,
		scaleRadius = 169;
	const scale = surface(820, 292, (c, w, h) => {
		c.fillStyle = '#252f2d';
		c.fillRect(0, 0, w, h);
		c.textAlign = 'center';
		c.fillStyle = '#e3d4a5';
		c.font = 'bold 35px Georgia';
		c.fillText(workshop.text('DURATION OF DAYLIGHT'), 410, 37);
		c.strokeStyle = '#b69a65';
		c.lineWidth = 3;
		c.strokeRect(9, 9, w - 18, h - 18);
		for (const { value: i, major } of graduations({
			min: 0,
			max: 24,
			tick: 1,
			major: 3,
		})) {
			const a = ((i - 12) * Math.PI) / 36,
				dx = Math.sin(a),
				dy = -Math.cos(a);
			c.beginPath();
			c.moveTo(410 + dx * scaleRadius, pivotY + dy * scaleRadius);
			c.lineTo(
				410 + dx * (scaleRadius - (major ? 16 : 8)),
				pivotY + dy * (scaleRadius - (major ? 16 : 8))
			);
			c.stroke();
			if (i % 6 === 0) {
				c.font = 'bold 33px Georgia';
				c.fillText(
					i + workshop.text('h'),
					410 + dx * 207,
					pivotY + dy * 199 + 6
				);
			}
		}
		c.font = 'bold 30px Georgia';
		c.fillText(workshop.text('Sunrise'), 110, 144);
		c.fillText(workshop.text('Sunset'), 710, 144);
	});
	const daylight = new T.Group();
	daylight.name = 'Daylight meter';
	daylight.position.set(3.777, 1.265, 2.18);
	daylight.rotation.y = -Math.PI / 2;
	scene.add(daylight);
	const width = 0.76,
		height = (width * 292) / 820;
	const frame = new T.Mesh(
		new T.BoxGeometry(width + 0.015, height + 0.015, 0.023),
		brass
	);
	daylight.add(frame);
	const face = new T.Mesh(
		new T.PlaneGeometry(width, height),
		mat(0xffffff, { map: scale.texture })
	);
	face.position.z = 0.012;
	daylight.add(face);
	const pivot = new T.Group();
	pivot.position.set(0, height / 2 - (pivotY * width) / 820, 0.016);
	daylight.add(pivot);
	const needle = new T.Mesh(cube, mat(0xf5dead));
	const reach = (scaleRadius * width) / 820;
	needle.scale.set(0.005, reach, 0.003);
	needle.position.y = reach / 2;
	pivot.add(needle);
	const hub = new T.Mesh(sphere, brass);
	hub.scale.setScalar(0.009);
	pivot.add(hub);
	const setTemperature = wallThermometer(workshop);
	const clock = new Intl.DateTimeFormat(workshop.languages, {
		timeZone: 'UTC',
		hour: '2-digit',
		minute: '2-digit',
	});
	let lastSunTimes = '';
	function setWeather(climate: Climate) {
		const { polar } = climate;
		const sunrise =
			climate.sunriseMinute === null
				? null
				: Math.round(climate.sunriseMinute) % 1440;
		const sunset =
			climate.sunsetMinute === null
				? null
				: Math.round(climate.sunsetMinute) % 1440;
		setTemperature(climate.temp);
		const key = [sunrise, sunset, polar].join('/');
		if (key !== lastSunTimes) {
			lastSunTimes = key;
			const c = scale.ctx;
			for (const [x, time] of [
				[110, sunrise],
				[710, sunset],
			] as const) {
				c.fillStyle = '#252f2d';
				c.fillRect(x - 92, 155, 184, 48);
				c.fillStyle = '#e3d4a5';
				c.font = 'bold 34px Georgia';
				c.fillText(
					polar
						? workshop.text(polar)
						: time === null
							? '—'
							: clock.format(time * 60000),
					x,
					192,
					180
				);
			}
			scale.texture.needsUpdate = true;
		}
		const hours = climate.daylightHours;
		pivot.rotation.z = (-(hours - 12) * Math.PI) / 36;
		pivot.userData.daylightHours = hours;
	}

	return { setWeather, disconnect: () => meterEvents.abort() };
}
