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
	const { scene, mat, brass, black, cube, surface } = workshop;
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
		c.fillStyle = '#29251d';
		c.font = 'bold 42px Georgia';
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
	function hand(length: number, width: number) {
		const pivot = new T.Group(),
			needle = new T.Mesh(cube, black);
		needle.position.y = length * 0.42;
		needle.scale.set(width, length, 0.007);
		pivot.add(needle);
		pivot.position.z = 0.013 + width;
		clock.add(pivot);
		return pivot;
	}
	const hourHand = hand(0.17, 0.022),
		minuteHand = hand(0.239, 0.013);
	function setTime(date: Date) {
		minuteHand.rotation.z = (-date.getMinutes() * Math.PI) / 30;
		hourHand.rotation.z =
			(-((date.getHours() % 12) + date.getMinutes() / 60) * Math.PI) / 6;
	}
	return { clock, setTime };
}
