import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// A quarter-turn annunciator shows one enamel tablet through a pierced faceplate.
export function connectionIndicator(w: SceneWorkshop, group: T.Group, online: boolean) {
	const radius = 0.212, size = 512;
	const apertureY = 204, apertureWidth = 266, apertureHeight = 58;
	const metresPerPixel = 2 * radius / size;
	const face = w.surface(size, size, c => {
		c.fillStyle = '#e9dfbc';
		c.fillRect(0, 0, size, size);
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		c.fillStyle = '#30291e';
		c.font = 'bold 42px Georgia';
		c.fillText(w.text('Connection'), size / 2, 333, 329);
		const x = (size - apertureWidth) / 2, y = apertureY - apertureHeight / 2;
		c.fillStyle = '#9b8051';
		c.fillRect(x - 5, y - 5, apertureWidth + 10, apertureHeight + 10);
		c.clearRect(x, y, apertureWidth, apertureHeight);
	}).texture;
	group.add(new T.Mesh(new T.CircleGeometry(radius, 64), w.mat(0xffffff, { map: face, alphaTest: 0.5 })));

	const half = 0.033;
	const drum = new T.Group();
	drum.position.set(0, (size / 2 - apertureY) * metresPerPixel, -half * Math.SQRT2 - 0.001);
	group.add(drum);
	const tabletWidth = 0.27;
	const block = new T.Mesh(w.cube, w.black);
	block.scale.set(tabletWidth, 2 * half, 2 * half);
	drum.add(block);
	for (const connected of [false, true]) {
		const enamel = w.surface(384, 96, c => {
			c.fillStyle = connected ? '#254339' : '#552f28';
			c.fillRect(0, 0, 384, 96);
			c.fillStyle = '#fff0c9';
			c.font = 'bold 45px Georgia';
			c.textAlign = 'center';
			c.textBaseline = 'middle';
			c.fillText(w.text(connected ? 'Online' : 'Offline'), 192, 49, 273);
		}).texture;
		const tablet = new T.Mesh(new T.PlaneGeometry(tabletWidth, 2 * half), w.mat(0xffffff, { map: enamel }));
		tablet.rotation.x = connected ? -Math.PI / 2 : 0;
		tablet.translateZ(half + 0.0002);
		drum.add(tablet);
	}
	let target = online ? Math.PI / 2 : 0;
	drum.rotation.x = target;
	return {
		set(connected: boolean) { target = connected ? Math.PI / 2 : 0; },
		advance(dt: number) {
			drum.rotation.x = T.MathUtils.damp(drum.rotation.x, target, 14, dt);
		},
	};
}
