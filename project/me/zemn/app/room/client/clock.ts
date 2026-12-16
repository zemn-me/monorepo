import { shell } from './room-dimensions.js';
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
	// Free-standing between the door switches and the chimney breast.
	const furniture = new T.Group();
	furniture.name = 'Grandfather clock';
	furniture.position.set(0.36, 0, shell.north - 0.295);
	furniture.rotation.y = Math.PI;
	scene.add(furniture);
	const { timber, dark, trim } = workshop;
	function board(x: number, y: number, z: number, width: number, height: number,
		depth: number, material = timber) {
		const mesh = new T.Mesh(workshop.boardGeometry(width, height, depth), material);
		mesh.scale.set(width, height, depth);
		mesh.position.set(x, y, z);
		furniture.add(mesh);
	}
	board(0, 0.0375, 0, 0.51, 0.075, 0.37, dark);
	board(0, 0.244, 0, 0.46, 0.338, 0.32);
	board(0, 0.244, 0.166, 0.382, 0.254, 0.018, trim);
	board(0, 0.433, 0, 0.485, 0.041, 0.342, dark);
	board(0, 1.036, -0.115, 0.39, 1.17, 0.047, dark);
	for (const side of [-1, 1]) {
		board(side * 0.186, 1.036, 0, 0.027, 1.17, 0.263);
		board(side * 0.165, 1.036, 0.14, 0.052, 1.17, 0.035, trim);
	}
	for (const y of [0.49, 1.57])
		board(0, y, 0.14, 0.32, 0.085, 0.035, trim);
	const glass = new T.Mesh(new T.PlaneGeometry(0.278, 1.0),
		new T.MeshStandardMaterial({ color: 0xc7d6cf, transparent: true, opacity: 0.09, depthWrite: false }));
	glass.position.set(0, 1.03, 0.142);
	furniture.add(glass);

	function cylinder(parent: T.Object3D, x: number, y: number, z: number, radius: number, height: number) {
		const part = new T.Mesh(new T.CylinderGeometry(radius, radius, height, 24), brass);
		part.position.set(x, y, z);
		parent.add(part);
	}
	const pendulum = new T.Group();
	pendulum.position.set(0, 1.64, -0.048);
	furniture.add(pendulum);
	cylinder(pendulum, 0, -0.49, 0, 0.004, 0.98);
	const bob = new T.Mesh(workshop.sphere, brass);
	bob.position.y = -0.99;
	bob.scale.set(0.089, 0.089, 0.019);
	pendulum.add(bob);
	for (const [x, y] of [[-0.086, 1.18], [0.086, 1.29]] as const) {
		const top = y + 0.094;
		cylinder(furniture, x, (top + 1.64) / 2, 0.05, 0.002, 1.64 - top);
		cylinder(furniture, x, y, 0.05, 0.025, 0.188);
	}

	board(0, 1.635, 0, 0.485, 0.06, 0.33, dark);
	board(0, 1.87, 0, 0.45, 0.42, 0.30);
	board(0, 2.104, 0, 0.49, 0.05, 0.34, trim);
	board(0, 2.142, 0, 0.515, 0.033, 0.36, dark);
	for (const side of [-1, 1]) {
		cylinder(furniture, side * 0.196, 1.87, 0.153, 0.012, 0.389);
		for (const y of [1.69, 2.05]) cylinder(furniture, side * 0.196, y, 0.153, 0.017, 0.026);
	}
	const clock = new T.Group();
	clock.position.set(0, 1.87, 0.154);
	clock.scale.setScalar(0.51);
	furniture.add(clock);
	const movementPosition = clock.getWorldPosition(new T.Vector3());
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
	function setTime(fractionalHour: number, minute: number, milliseconds: number) {
		pendulum.rotation.z = 0.044 * Math.cos(Math.PI * ((milliseconds % 2000) / 1000));
		minuteHand.rotation.z = (-minute * Math.PI) / 30;
		hourHand.rotation.z = (-(fractionalHour % 12) * Math.PI) / 6;
	}
	return { movementPosition, setTime, footprint: { x: furniture.position.x, z: furniture.position.z, halfX: 0.34, halfZ: 0.28 } };
}
