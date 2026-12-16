import { shell } from './room-dimensions.js';
import * as T from 'three';
import { movableFitting } from './correspondence.js';
import { pictureFrame } from './picture-frame.js';
import type { SceneWorkshop } from './scene-workshop.js';

export const sofaTable = { x: shell.east + 0.64, z: -1.86, halfX: 0.24, halfZ: 0.24 };

export function placeKeepsake(
	w: SceneWorkshop,
	print: { caption: string; texture: T.Texture<HTMLImageElement> },
	targets: T.Object3D[]
) {
	const { x, z } = sofaTable;
	const top = 0.61;
	w.disc(w.dark, x, top - 0.018, z, 0.24, 0.036);
	w.disc(w.trim, x, top - 0.045, z, 0.211, 0.018);
	for (let leg = 0; leg < 3; leg++) {
		const angle = (leg * 2 * Math.PI) / 3;
		const lx = x + 0.16 * Math.cos(angle),
			lz = z + 0.16 * Math.sin(angle);
		w.disc(w.dark, lx, 0.28, lz, 0.018, 0.56);
		w.ball(w.trim, lx, 0.52, lz, 0.028, 0.046, 0.028);
		w.ball(w.dark, lx, 0.027, lz, 0.023, 0.025, 0.023);
	}
	const width = 0.18,
		height =
			(width * print.texture.image.height) / print.texture.image.width;
	const frame = new T.Group();
	frame.name = 'Souvenir photograph';
	frame.position.set(x, top + height / 2 + 0.014, z);
	frame.rotation.order = 'YXZ';
	frame.rotation.set(-0.14, 0.66, 0, 'YXZ');
	w.scene.add(frame);
	// Scale the moulding section as well as its breadth for a tabletop frame.
	const moulding = new T.Group();
	moulding.scale.setScalar(0.24);
	frame.add(moulding);
	pictureFrame(w, moulding, width / 0.24, height / 0.24, 0.043, false);
	const photograph = new T.Mesh(
		new T.PlaneGeometry(width, height),
		w.mat(0xffffff, { map: print.texture })
	);
	photograph.position.z = 0.001;
	frame.add(photograph);
	const backing = w.surface(512, 256, (c, pw, ph) => {
		c.fillStyle = '#b6a083';
		c.fillRect(0, 0, pw, ph);
		c.fillStyle = '#4c4034';
		c.font = 'italic 32px Georgia';
		c.textAlign = 'center';
		c.fillText(print.caption, pw / 2, 0.36 * ph, pw - 44);
	});
	const verso = new T.Mesh(
		new T.PlaneGeometry(width, height),
		w.mat(0xffffff, { map: backing.texture })
	);
	verso.rotation.y = Math.PI;
	verso.position.z = -0.007;
	frame.add(verso);
	const strut = new T.Mesh(w.cube, w.dark);
	strut.scale.set(0.023, height * 0.76, 0.005);
	strut.position.set(0, -height * 0.24, -height * 0.19);
	strut.rotation.x = 0.55;
	frame.add(strut);
	movableFitting(frame, targets, () => {
		frame.rotation.y = frame.rotation.y < 1 ? 0.66 + Math.PI : 0.66;
	});
}
