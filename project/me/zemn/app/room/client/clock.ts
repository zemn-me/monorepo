import { graduations } from '#root/ts/math/graduations/index.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildClock(workshop: SceneWorkshop, logo: HTMLImageElement) {
	const { scene, mat, brass, black, cube, surface } = workshop;
	// A local-time clock with the site's Time Eye engraved below its hands.
	const clockFace = surface(640, 640, c => {
		c.fillStyle = '#e9dfbc';
		c.fillRect(0, 0, 640, 640);
		c.translate(320, 320);
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		c.font = 'bold 42px Georgia';
		for (const { value: minute, major } of graduations({
			min: 0,
			max: 59,
			tick: 1,
			major: 5,
		})) {
			const angle = (minute * Math.PI) / 30;
			c.save();
			c.rotate(angle);
			c.fillStyle = '#38382c';
			c.fillRect(-2, -287, 4, major ? 25 : 9);
			c.restore();
			if (major) {
				c.fillStyle = '#29251d';
				c.fillText(
					String(minute === 0 ? 12 : minute / 5),
					235 * Math.sin(angle),
					-235 * Math.cos(angle)
				);
			}
		}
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
	function setTime(fractionalHour: number, minute: number) {
		minuteHand.rotation.z = (-minute * Math.PI) / 30;
		hourHand.rotation.z = (-(fractionalHour % 12) * Math.PI) / 6;
	}
	return { clock, setTime };
}
