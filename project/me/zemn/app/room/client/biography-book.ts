import { endpaper, titleLeaf } from './book-matter.js';
import * as T from 'three';
import type { RoomProfile } from './entry.js';
import type { SceneWorkshop } from './scene-workshop.js';
import { edition, paginate } from './book-layout.js';

export function placeBiography(
	workshop: SceneWorkshop,
	profile: RoomProfile,
	targets: T.Object3D[]
) {
	const { mesh, cube, leather, surface, mat } = workshop;
	const title = 'Biography';
	const cover = surface(560, 800, (ctx, w, h) => {
		ctx.fillStyle = '#523934';
		ctx.fillRect(0, 0, w, h);
		ctx.strokeStyle = ctx.fillStyle = '#e6d29e';
		ctx.strokeRect(24, 24, w - 48, h - 48);
		ctx.textAlign = 'center';
		ctx.font = '56px Georgia';
		ctx.fillText(workshop.text('Biography'), w / 2, h * 0.4);
		ctx.font = 'italic 33px Georgia';
		ctx.fillText(profile.author, w / 2, h * 0.52, w - 64);
	});
	const measure = document.createElement('canvas').getContext('2d');
	if (!measure) throw new Error('Canvas 2D is unavailable');
	const spreads = [
		endpaper(),
		titleLeaf(workshop.text('Biography'), profile.author),
		...paginate(measure, profile.author, profile.biography),
		...paginate(
			measure,
			workshop.text('Correspondence'),
			profile.links.map(link => link.label)
		),
		endpaper(),
	];
	const ed = {
		...edition('biography', spreads, 'hardcover'),
		kind: 'book',
	};
	const body = mesh(cube, leather, 0.04, 0.8685 + ed.depth / 2, -0.64);
	body.name = title;
	body.rotation.x = -Math.PI / 2;
	body.scale.set(ed.width, ed.height, ed.depth);
	const label = new T.Mesh(
		new T.PlaneGeometry(1, 1),
		mat(0xffffff, { map: cover.texture })
	);
	label.position.z = 0.5 + 0.0001 / ed.depth;
	body.add(label);
	Object.assign(body.userData, {
		title,
		body,
		edition: ed,
		links: profile.links,
	});
	targets.push(body);
}
