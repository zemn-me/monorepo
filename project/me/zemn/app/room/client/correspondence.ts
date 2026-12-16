import { bureauZ, shell } from './room-dimensions.js';
import * as T from 'three';
import { soundsLike } from './contact-material.js';
import type { SceneWorkshop } from './scene-workshop.js';

// Register each exposed part so a touch or controller ray can operate the object.
export function movableFitting(
	group: T.Group,
	targets: T.Object3D[],
	activate: () => void
) {
	group.traverse(part => {
		if (part instanceof T.Mesh) {
			part.userData.useFitting = activate;
			targets.push(part);
		}
	});
}

export function furnishWritingDesk(w: SceneWorkshop, targets: T.Object3D[]) {
	const top = 0.869;
	const wellX = 0.93,
		wellZ = -0.63;
	const glass = soundsLike(
		w.mat(0xa2beb2, { transparent: true, opacity: 0.49, roughness: 0.14 }),
		'glass'
	);
	w.box(glass, wellX, top + 0.038, wellZ, 0.082, 0.076, 0.082);
	w.box(w.mat(0x19222e), wellX, top + 0.028, wellZ, 0.065, 0.049, 0.065);
	w.torus(wellX, top + 0.078, wellZ, 0.024, 0.004, Math.PI / 2, 0, 0);
	const hinge = new T.Group();
	hinge.name = 'Inkwell lid';
	hinge.position.set(wellX, top + 0.081, wellZ - 0.027);
	w.scene.add(hinge);
	const lid = new T.Mesh(w.cylinder, w.brass);
	lid.position.z = 0.027;
	lid.scale.set(0.029, 0.006, 0.029);
	hinge.add(lid);
	movableFitting(hinge, targets, () => {
		hinge.rotation.x = hinge.rotation.x ? 0 : -1.8;
	});

	const x = 0.86,
		z = -1.04;
	w.box(w.dark, x, top + 0.012, z, 0.29, 0.024, 0.14);
	w.disc(w.brass, x, top + 0.082, z, 0.013, 0.118);
	const beam = new T.Group();
	beam.name = 'Postal balance';
	beam.position.set(x, top + 0.14, z);
	w.scene.add(beam);
	w.solid(
		w.cylinder,
		w.brass,
		x,
		beam.position.y,
		z + 0.008,
		0.009,
		0.038,
		0.009,
		Math.PI / 2
	);
	const arm = new T.Mesh(w.cube, w.brass);
	arm.scale.set(0.218, 0.009, 0.014);
	beam.add(arm);
	// A fixed ounce quadrant is read by the pointer on the moving beam.
	const zero = -0.38;
	const radiansPerOunce = 0.59;
	const extent = 0.1;
	const dial = w.surface(512, 340, (c, width, height) => {
		c.clearRect(0, 0, width, height);
		const origin = width / 2;
		const radius = 275;
		function at(angle: number, r: number) {
			return [
				origin + Math.sin(angle) * r,
				4 + Math.cos(angle) * r,
			] as const;
		}
		c.beginPath();
		c.moveTo(origin, 4);
		for (let i = 0; i <= 32; i++)
			c.lineTo(
				...at(
					zero - 0.13 + (i * (2 * radiansPerOunce + 0.26)) / 32,
					radius + 14
				)
			);
		c.closePath();
		c.fillStyle = '#c6aa6c';
		c.fill();
		c.fillStyle = c.strokeStyle = '#382b21';
		c.lineWidth = 3;
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		c.font = 'bold 31px Georgia';
		for (let i = 0; i <= 8; i++) {
			const a = zero + (i * radiansPerOunce) / 4;
			c.beginPath();
			c.moveTo(...at(a, radius));
			c.lineTo(...at(a, radius - (i % 4 ? 14 : 27)));
			c.stroke();
			if (!(i % 4)) c.fillText(String(i / 4), ...at(a, radius - 50));
		}
		c.font = 'italic 26px Georgia';
		c.fillText('oz', ...at(0.18, 128));
	});
	const gauge = w.mesh(
		new T.PlaneGeometry(extent * 2, (extent * 340) / 256),
		soundsLike(
			w.mat(0xffffff, { map: dial.texture, alphaTest: 0.5 }),
			'metal'
		),
		x,
		beam.position.y - (extent * 166) / 256,
		z + 0.013
	);
	gauge.name = 'Ounce quadrant';
	const pointer = new T.Mesh(w.cube, w.black);
	pointer.scale.set(0.0023, 0.105, 0.003);
	pointer.position.set(0, -0.0525, 0.016);
	beam.add(pointer);
	const pan = new T.Group();
	pan.position.x = -0.093;
	beam.add(pan);
	const tray = new T.Mesh(w.cube, w.brass);
	tray.scale.set(0.125, 0.007, 0.086);
	pan.add(tray);
	const pin = new T.Mesh(w.cylinder, w.brass);
	pin.scale.set(0.006, 0.024, 0.006);
	pin.rotation.x = Math.PI / 2;
	pan.add(pin);
	tray.position.y = 0.009;
	const counterweight = new T.Mesh(w.sphere, w.brass);
	counterweight.position.set(0.088, -0.016, 0);
	counterweight.scale.set(0.027, 0.024, 0.024);
	beam.add(counterweight);
	const letter = new T.Mesh(w.cube, w.paper);
	letter.name = 'Letter to weigh';
	letter.scale.set(0.138, 0.003, 0.095);
	const flap = new T.Shape();
	flap.moveTo(-0.49, -0.48);
	flap.lineTo(0.49, -0.48);
	flap.lineTo(0, 0.24);
	flap.closePath();
	const fold = new T.Mesh(
		new T.ShapeGeometry(flap),
		soundsLike(w.mat(0xebd9b5), 'paper')
	);
	fold.rotation.x = -Math.PI / 2;
	fold.position.y = 0.53;
	letter.add(fold);
	w.scene.add(letter);
	const rest = new T.Vector3(x + 0.1, top + 0.002, z + 0.17);
	letter.position.copy(rest);
	function weigh() {
		const loaded = letter.parent !== pan;
		beam.rotation.z = zero + (loaded ? 0.5 * radiansPerOunce : 0);
		pan.rotation.z = -beam.rotation.z;
		(loaded ? pan : w.scene).add(letter);
		if (loaded) letter.position.set(0, 0.014, 0);
		else letter.position.copy(rest);
	}
	beam.rotation.z = zero;
	pan.rotation.z = -beam.rotation.z;
	movableFitting(beam, targets, weigh);
	gauge.userData.useFitting = weigh;
	targets.push(gauge);
	for (const part of [letter, fold]) {
		part.userData.useFitting = weigh;
		targets.push(part);
	}
}

export function layBoxwoodRule(
	w: SceneWorkshop,
	plot: T.Mesh,
	targets: T.Object3D[]
) {
	const length = 0.3048,
		width = 0.029;
	const grain = w.surface(1200, 128, (c, pixels, height) => {
		c.fillStyle = '#d3ab69';
		c.fillRect(0, 0, pixels, height);
		c.fillStyle = '#473420';
		c.font = '28px Georgia';
		for (let tick = 0; tick < 12 * 16; tick++) {
			const x = (pixels * tick) / 192;
			const mark =
				tick % 16 === 0
					? 48
					: tick % 8 === 0
						? 36
						: tick % 4 === 0
							? 27
							: 17;
			c.fillRect(x, 0, 1.6, mark);
			if (tick % 16 === 0) c.fillText(String(tick / 16), x + 4, 83);
		}
	}).texture;
	const rule = new T.Group();
	rule.name = 'Boxwood inch rule';
	w.scene.add(rule);
	const body = new T.Mesh(w.cube, soundsLike(w.mat(0xc49a5b), 'wood'));
	body.scale.set(length, 0.004, width);
	body.position.set(length / 2, -0.002, width / 2);
	const face = new T.Mesh(
		new T.PlaneGeometry(length, width),
		soundsLike(w.mat(0xffffff, { map: grain }), 'wood')
	);
	face.rotation.x = -Math.PI / 2;
	face.position.set(length / 2, 0.0002, width / 2);
	rule.add(body, face);
	const rest = new T.Vector3(shell.west - 0.78, 0.768, bureauZ - 0.29);
	rule.position.copy(rest);
	rule.rotation.y = -1.53;
	const mark = (x: number, y: number) =>
		plot.localToWorld(
			new T.Vector3((x / 960 - 0.5) * 0.443, (0.5 - y / 730) * 0.314, 0)
		);
	const first = mark(167, 429),
		second = mark(344, 294);
	let measuring = false;
	movableFitting(rule, targets, () => {
		measuring = !measuring;
		rule.position.copy(measuring ? first : rest);
		if (measuring) rule.position.y += 0.005;
		rule.rotation.y = measuring
			? Math.atan2(first.z - second.z, second.x - first.x)
			: -1.53;
	});
}
