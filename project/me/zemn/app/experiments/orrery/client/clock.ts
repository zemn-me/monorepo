import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// Standalone SVG images do not inherit the page stylesheet. Preserve the site's
// resolved ink and fill when rasterizing its logo into the clock dial.
export async function clockLogo(source: SVGSVGElement) {
	const svg = source.cloneNode(true) as SVGSVGElement;
	const parts = svg.querySelectorAll('*');
	source.querySelectorAll('*').forEach((part, i) => {
		const paint = getComputedStyle(part);
		parts[i]!.setAttribute('fill', paint.fill);
		parts[i]!.setAttribute('stroke', paint.stroke);
	});
	const { width, height } = source.viewBox.baseVal;
	svg.setAttribute('width', '168');
	svg.setAttribute('height', String((168 * height) / width));
	const image = new Image();
	image.src =
		'data:image/svg+xml;charset=utf-8,' +
		encodeURIComponent(new XMLSerializer().serializeToString(svg));
	await image.decode();
	return image;
}

export function buildClock(workshop: SceneWorkshop, logo: HTMLImageElement) {
	const { scene, mat, dark, brass, black, cube, sphere, surface } = workshop;
	// A local-time clock with the site's Time Eye engraved below its hands.
	const clockFace = surface(640, 640, c => {
		c.fillStyle = '#e9dfbc';
		c.fillRect(0, 0, 640, 640);
		c.translate(320, 320);
		for (let i = 0; i < 60; i++) {
			c.save();
			c.rotate((i * Math.PI) / 30);
			c.fillStyle = '#38382c';
			c.fillRect(-2, -287, 4, i % 5 === 0 ? 25 : 9);
			c.restore();
		}
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		c.font = '36px Georgia';
		for (let i = 1; i <= 12; i++)
			c.fillText(
				String(i),
				235 * Math.sin((i * Math.PI) / 6),
				-235 * Math.cos((i * Math.PI) / 6)
			);
		c.drawImage(logo, -logo.width / 2, 57);
	}).texture;
	const clock = new T.Group();
	scene.add(clock);
	clock.position.set(3.72, 1.99, 0.15);
	clock.rotation.y = -Math.PI / 2;
	const dial = new T.Mesh(
		new T.CircleGeometry(0.335, 72),
		mat(0xffffff, { map: clockFace })
	);
	clock.add(dial);
	const bezel = new T.Mesh(new T.TorusGeometry(0.34, 0.024, 12, 72), brass);
	clock.add(bezel);
	function hand(length: number, width: number, instrument = clock) {
		const pivot = new T.Group(),
			needle = new T.Mesh(cube, black);
		needle.position.y = length * 0.42;
		needle.scale.set(width, length, 0.007);
		pivot.add(needle);
		pivot.position.z = 0.013 + width;
		instrument.add(pivot);
		return pivot;
	}
	const hourHand = hand(0.17, 0.022),
		minuteHand = hand(0.239, 0.013);
	// Two panel meters flank the clock above the writing table.
	function panelMeter(
		z: number,
		title: string,
		marks: [number, string][],
		divisions: number
	) {
		const group = new T.Group();
		scene.add(group);
		group.name = title;
		group.position.set(3.71, 2.62, z);
		group.rotation.y = -Math.PI / 2;
		const face = surface(512, 512, c => {
			c.fillStyle = '#e9dfbc';
			c.fillRect(0, 0, 512, 512);
			c.translate(256, 256);
			c.strokeStyle = c.fillStyle = '#38382c';
			c.lineWidth = 2;
			c.beginPath();
			c.arc(0, 0, 184, -Math.PI * 0.75, -Math.PI * 0.25);
			c.stroke();
			const sweep = Math.PI / 2;
			for (let i = 0; i <= divisions; i++) {
				c.save();
				c.rotate(-sweep / 2 + (sweep * i) / divisions);
				c.fillRect(-1.5, -184, 3, i % 5 === 0 ? 14 : 7);
				c.restore();
			}
			c.textAlign = 'center';
			c.textBaseline = 'middle';
			c.font = '23px Georgia';
			for (const [fraction, text] of marks) {
				const a = (fraction - 0.5) * sweep;
				c.fillText(text, 215 * Math.sin(a), -215 * Math.cos(a));
			}
			c.font = 'small-caps 42px Georgia';
			c.fillText(title, 0, 83);
			if (title === 'Accumulator') {
				c.font = '19px Georgia';
				c.fillText('PER CENT', 0, 124);
				c.textAlign = 'left';
				c.fillText('N/R', -217, 0);
			}
		}).texture;
		const housing = new T.Mesh(
			new T.CylinderGeometry(0.19, 0.19, 0.09, 64),
			dark
		);
		housing.rotation.x = Math.PI / 2;
		housing.position.z = -0.046;
		group.add(housing);
		group.add(
			new T.Mesh(
				new T.CircleGeometry(0.182, 64),
				mat(0xffffff, { map: face })
			)
		);
		group.add(new T.Mesh(new T.TorusGeometry(0.183, 0.007, 12, 64), brass));
		const pointer = hand(0.135, 0.004, group);
		const cap = new T.Mesh(sphere, brass);
		cap.scale.setScalar(0.017);
		cap.position.z = 0.024;
		group.add(cap);
		return (fraction: number | null) => {
			pointer.rotation.z =
				fraction === null
					? Math.PI / 2
					: ((0.5 - fraction) * Math.PI) / 2;
		};
	}
	const charge = panelMeter(
		-0.7,
		'Accumulator',
		[
			[0, '0'],
			[0.5, '50'],
			[1, '100'],
		],
		20
	);
	const line = panelMeter(
		1.02,
		'Telegraph',
		[
			[0, 'Offline'],
			[1, 'Online'],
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
	type Battery = EventTarget & { readonly level: number };
	const device = navigator as Navigator & {
		getBattery?: () => Promise<Battery>;
	};
	device
		.getBattery?.()
		.then(battery => {
			if (meterEvents.signal.aborted) return;
			const readCharge = () =>
				charge(
					Number.isFinite(battery.level) &&
						battery.level >= 0 &&
						battery.level <= 1
						? battery.level
						: null
				);
			readCharge();
			battery.addEventListener('levelchange', readCharge, meterOptions);
		})
		.catch(() => {
			/* The browser can withhold the battery reading. */
		});
	function setTime(date: Date) {
		minuteHand.rotation.z = (-date.getMinutes() * Math.PI) / 30;
		hourHand.rotation.z =
			(-((date.getHours() % 12) + date.getMinutes() / 60) * Math.PI) / 6;
	}
	return { clock, setTime, meterEvents };
}
