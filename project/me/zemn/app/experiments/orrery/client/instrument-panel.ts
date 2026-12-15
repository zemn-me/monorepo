import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// The clear aisle beside the bureau gives a standing reader a straight approach.
export function buildInstrumentPanel(workshop: SceneWorkshop) {
	const { scene, mat, dark, brass, black, cube, sphere, surface, box } =
		workshop;
	box(dark, 3.81, 1.49, 2.18, 0.044, 0.87, 1.12);
	// A shaded bracket light throws light back across the board and hides the
	// filament from a reader in the aisle.
	const mount = new T.Vector3(3.805, 2.035, 2.18);
	const socket = new T.Vector3(3.38, 2.09, 2.18);
	const focus = new T.Vector3(3.72, 1.49, 2.18);
	const axis = focus.clone().sub(socket).normalize();
	const up = new T.Vector3(0, 1, 0);
	const backplate = new T.Mesh(
		new T.CylinderGeometry(0.055, 0.055, 0.05, 32),
		brass
	);
	backplate.rotation.z = Math.PI / 2;
	backplate.position.copy(mount);
	scene.add(backplate);
	const arm = new T.Mesh(
		new T.CylinderGeometry(0.009, 0.009, mount.distanceTo(socket), 20),
		brass
	);
	arm.position.copy(mount).lerp(socket, 0.5);
	arm.quaternion.setFromUnitVectors(
		up,
		socket.clone().sub(mount).normalize()
	);
	scene.add(arm);
	const shade = new T.Mesh(
		new T.CylinderGeometry(0.09, 0.028, 0.079, 40, 1, true),
		brass
	);
	shade.position.copy(socket).addScaledVector(axis, 0.04);
	shade.quaternion.setFromUnitVectors(up, axis);
	scene.add(shade);
	const diffuser = new T.Mesh(
		new T.CircleGeometry(0.084, 48),
		mat(0xffe8c4, { emissive: 0xffdaa6, emissiveIntensity: 0.45 })
	);
	diffuser.position.copy(socket).addScaledVector(axis, 0.078);
	diffuser.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), axis);
	scene.add(diffuser);
	const panelLight = new T.SpotLight(
		0xffdfb0,
		16 * 0.085 * 0.8,
		2,
		0.94,
		0.35
	);
	panelLight.position.copy(socket).addScaledVector(axis, 0.09);
	panelLight.target.position.copy(focus);
	scene.add(panelLight, panelLight.target);
	function panelMeter(
		z: number,
		title: string,
		marks: [number, string][],
		divisions: number
	) {
		const group = new T.Group();
		scene.add(group);
		group.name = title;
		group.position.set(3.7, 1.66, z);
		group.rotation.y = -Math.PI / 2;
		const face = surface(512, 512, c => {
			c.fillStyle = '#e9dfbc';
			c.fillRect(0, 0, 512, 512);
			c.translate(256, 256);
			c.strokeStyle = c.fillStyle = '#27231c';
			c.lineWidth = 4;
			c.beginPath();
			c.arc(0, 0, 150, -Math.PI * 0.75, -Math.PI * 0.25);
			c.stroke();
			const sweep = Math.PI / 2;
			for (let i = 0; i <= divisions; i++) {
				c.save();
				c.rotate(-sweep / 2 + (sweep * i) / divisions);
				c.fillRect(
					-2,
					-150,
					4,
					i % 5 === 0 || i === divisions ? 17 : 9
				);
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
			c.fillText(title, 0, 83);
			if (title === 'Accumulator') {
				c.font = 'bold 28px Georgia';
				c.fillText('PER CENT', 0, 138);
				c.font = 'bold 25px Georgia';
				c.fillText('No reading', -116, 29);
				c.fillRect(-154, -3, 12, 6);
			}
		}).texture;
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
				mat(0xffffff, { map: face })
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
		return (fraction: number | null) => {
			pointer.rotation.z =
				fraction === null
					? Math.PI / 2
					: ((0.5 - fraction) * Math.PI) / 2;
		};
	}
	const charge = panelMeter(
		1.91,
		'Accumulator',
		[
			[0, '0'],
			[0.5, '50'],
			[1, '100'],
		],
		20
	);
	const line = panelMeter(
		2.45,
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
	const pivotY = 265,
		scaleRadius = 169;
	const scale = surface(820, 292, (c, w, h) => {
		c.fillStyle = '#252f2d';
		c.fillRect(0, 0, w, h);
		c.textAlign = 'center';
		c.fillStyle = '#e3d4a5';
		c.font = 'bold 35px Georgia';
		c.fillText('DURATION OF DAYLIGHT', 410, 37);
		c.strokeStyle = '#b69a65';
		c.lineWidth = 3;
		c.strokeRect(9, 9, w - 18, h - 18);
		for (let i = 0; i <= 24; i++) {
			const a = ((i - 12) * Math.PI) / 36,
				dx = Math.sin(a),
				dy = -Math.cos(a);
			c.beginPath();
			c.moveTo(410 + dx * scaleRadius, pivotY + dy * scaleRadius);
			c.lineTo(
				410 + dx * (scaleRadius - (i % 3 ? 8 : 16)),
				pivotY + dy * (scaleRadius - (i % 3 ? 8 : 16))
			);
			c.stroke();
			if (i % 6 === 0) {
				c.font = 'bold 33px Georgia';
				c.fillText(i + 'h', 410 + dx * 207, pivotY + dy * 199 + 6);
			}
		}
	}).texture;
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
		mat(0xffffff, { map: scale })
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
	function setDaylight(latitude: number, declination: number) {
		const limit = Math.max(
			-1,
			Math.min(
				1,
				-Math.tan((latitude * Math.PI) / 180) * Math.tan(declination)
			)
		);
		const hours = (24 * Math.acos(limit)) / Math.PI;
		pivot.rotation.z = (-(hours - 12) * Math.PI) / 36;
		pivot.userData.daylightHours = hours;
	}

	return { setDaylight, disconnect: () => meterEvents.abort() };
}
