import { shell } from './room-dimensions.js';
import { solarRegister } from './solar-register.js';
import { connectionIndicator } from './connection-indicator.js';
import { chargeIndicator } from './charge-indicator.js';
import { wallThermometer } from './thermometer.js';
import type { Climate } from './weather.js';
import { graduations } from '#root/ts/math/graduations/index.js';
import { hangFromRail } from './picture-rail.js';
import { buildPanelLight } from './panel-light.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

const panelZ = shell.north - 1.24;

// The clear aisle beside the bureau gives a standing reader a straight approach.
export function buildInstrumentPanel(
	workshop: SceneWorkshop,
	targets: T.Object3D[]
) {
	const { scene, mat, dark, brass, black, cube, sphere } = workshop;
	const board = new T.Mesh(new T.BoxGeometry(1.12, 0.87, 0.044), dark);
	board.position.set(shell.west - 0.02, 1.49, panelZ);
	board.rotation.y = -Math.PI / 2;
	scene.add(board);
	for (const x of [-0.48, 0.48])
		hangFromRail(workshop, board, 'west', [new T.Vector3(x, 0.438, 0)]);
	buildPanelLight(workshop, targets, panelZ - 0.19, 'instruments', 2.17, 1.49);
	function instrumentCase(z: number, name: string, open: boolean) {
		const group = new T.Group();
		scene.add(group);
		group.name = name;
		group.position.set(shell.west - 0.13, 1.66, z);
		group.rotation.y = -Math.PI / 2;
		const housing = new T.Mesh(new T.CylinderGeometry(0.22, 0.22, 0.09, 64, 1, open), dark);
		housing.rotation.x = Math.PI / 2;
		housing.position.z = -0.046;
		group.add(housing, new T.Mesh(new T.TorusGeometry(0.213, 0.007, 12, 64), brass));
		return group;
	}
	function batteryMeter(group: T.Group) {
		const divisions = 20;
		const marks = [[0, '0%'], [0.5, '50%'], [1, '100%']] as const;
		const faceMaterial = workshop.surface(512, 512, c => {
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
				major: 5,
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
			c.fillText(workshop.text('Battery'), 0, 45);
			c.font = 'bold 20px Georgia';
			c.fillText(workshop.text('No reading'), -156, 26);
			c.fillRect(-154, -3, 12, 6);
		}).texture;
		group.add(
			new T.Mesh(
				new T.CircleGeometry(0.212, 64),
				workshop.mat(0xffffff, { map: faceMaterial })
			)
		);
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
		return {
			group,
			set(fraction: number | null) {
				pointer.rotation.z =
					fraction === null
						? Math.PI / 2
						: ((0.5 - fraction) * Math.PI) / 2;
			},
		};
	}
	const charge = batteryMeter(instrumentCase(panelZ - 0.27, 'Battery', false));
	const line = connectionIndicator(workshop, instrumentCase(panelZ + 0.27, 'Connection', true), navigator.onLine);
	const meterEvents = new AbortController();
	const meterOptions = { signal: meterEvents.signal };
	const readLine = () => line.set(navigator.onLine);
	window.addEventListener('online', readLine, meterOptions);
	window.addEventListener('offline', readLine, meterOptions);
	charge.set(null);
	const direction = chargeIndicator(workshop, charge.group);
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
				charge.set(level);
				direction.set(battery.charging, level);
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
	const scale = workshop.surface(820, 292, (c, w, h) => {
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
				// Keep the end inscriptions inside the arc, clear of the two raised registers.
				const end = i === 0 || i === 24;
				c.font = 'bold 33px Georgia';
				c.fillText(
					i + workshop.text('h'),
					410 + dx * (end ? 141 : 207),
					pivotY + dy * (end ? 131 : 199) + 6
				);
			}
		}
		c.font = 'bold 30px Georgia';
		c.fillText(workshop.text('Sunrise'), 110, 267, 195);
		c.fillText(workshop.text('Sunset'), 710, 267, 195);
	}).texture;
	const daylight = new T.Group();
	daylight.name = 'Daylight meter';
	daylight.position.set(shell.west - 0.053, 1.265, panelZ);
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
		workshop.mat(0xffffff, { map: scale })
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
	const offset = (300 * width) / 820;
	const indicateRise = solarRegister(workshop, daylight, -offset);
	const indicateSet = solarRegister(workshop, daylight, offset);
	function setWeather(climate: Climate) {
		setTemperature(climate.temp);
		indicateRise(climate.sunriseMinute);
		indicateSet(climate.sunsetMinute);
		const hours = climate.daylightHours;
		pivot.rotation.z = (-(hours - 12) * Math.PI) / 36;
		pivot.userData.daylightHours = hours;
	}

	return {
		advance(dt: number) {
			direction.advance(dt);
			line.advance(dt);
		},
		setWeather,
		disconnect: () => meterEvents.abort(),
	};
}
