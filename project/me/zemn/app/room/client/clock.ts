import { chimneyBreast, shell } from './room-dimensions.js';
import { graduations } from '#root/ts/math/graduations/index.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildClock(workshop: SceneWorkshop, logo: HTMLImageElement) {
	const { scene, brass, black } = workshop;
	// A local-time clock with the site's Time Eye engraved below its hands.
	const clockFace = workshop.surface(640, 640, c => {
		c.fillStyle = '#f3eee1';
		c.fillRect(0, 0, 640, 640);
		c.translate(320, 320);
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		// Edwardian enamel dial, Worboys Antiques ref. 212758.
		const hours = [
			'XII',
			'I',
			'II',
			'III',
			'IIII',
			'V',
			'VI',
			'VII',
			'VIII',
			'IX',
			'X',
			'XI',
		];
		c.font = '66px "Times New Roman", serif';
		c.fillStyle = c.strokeStyle = '#211f20';
		for (const radius of [278, 294]) {
			c.beginPath();
			c.arc(0, 0, radius, 0, 2 * Math.PI);
			c.lineWidth = 1.8;
			c.stroke();
		}
		for (const { value: minute, major } of graduations({
			min: 0,
			max: 59,
			tick: 1,
			major: 5,
		})) {
			const angle = (minute * Math.PI) / 30;
			c.save();
			c.rotate(angle);
			const width = major ? 5 : 2;
			c.fillRect(-width / 2, -294, width, 16);
			if (major) {
				c.scale(0.78, 1);
				c.fillText(hours[minute / 5]!, 0, -235, 144);
			}
			c.restore();
		}
		c.drawImage(logo, -logo.width / 2, 57);
	}).texture;
	const clock = new T.Group();
	scene.add(clock);
	clock.position.set(chimneyBreast.x, 1.72, shell.north - 0.408);
	clock.rotation.y = Math.PI;
	const caseBack = new T.Mesh(new T.CylinderGeometry(0.377, 0.385, 0.076, 64), workshop.dark);
	caseBack.rotation.x = Math.PI / 2;
	caseBack.position.z = -0.045;
	clock.add(caseBack);
	const dial = new T.Mesh(
		new T.CircleGeometry(0.335, 72),
		workshop.mat(0xffffff, { map: clockFace })
	);
	clock.add(dial);
	const bezel = new T.Mesh(new T.TorusGeometry(0.34, 0.024, 12, 72), brass);
	clock.add(bezel);
	function hand(length: number, width: number) {
		const pivot = new T.Group();
		const blade = new T.Shape();
		blade.moveTo(0, length);
		blade.lineTo(width / 2, length * 0.33);
		blade.lineTo(width * 0.28, 0);
		blade.lineTo(0, -0.022);
		blade.lineTo(-width * 0.28, 0);
		blade.lineTo(-width / 2, length * 0.33);
		blade.closePath();
		const needle = new T.Mesh(new T.ShapeGeometry(blade), black);
		pivot.add(needle);
		pivot.position.z = 0.013 + width;
		clock.add(pivot);
		return pivot;
	}
	const hourHand = hand(0.17, 0.022),
		minuteHand = hand(0.294, 0.013);
	const pin = new T.Mesh(new T.SphereGeometry(0.009, 16, 8), brass);
	pin.position.z = 0.042;
	clock.add(pin);
	function setTime(fractionalHour: number, minute: number) {
		minuteHand.rotation.z = (-minute * Math.PI) / 30;
		hourHand.rotation.z = (-(fractionalHour % 12) * Math.PI) / 6;
	}
	return { clock, setTime };
}
