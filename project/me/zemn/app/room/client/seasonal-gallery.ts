import { electricFittings } from './period-bulbs.js';
import { batchRigidParts } from './rigid-parts.js';
import { mountPhotograph } from './picture-frame.js';
import * as T from 'three';
import { seasonalHeroes } from '#root/project/me/zemn/assets/seasonal-heroes/index.js';
import { entryLightSwitch } from './light-switch.js';
import { hangFromRail, railBottom } from './picture-rail.js';
import { shell } from './room-dimensions.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function gallerySubjects(): (typeof seasonalHeroes)[keyof typeof seasonalHeroes][] { return [...new Set(Object.values(seasonalHeroes))]; }

export async function loadGalleryPrints(loader: T.TextureLoader) {
	return Promise.all(
		gallerySubjects().map(async hero => ({
			caption: hero.caption,
			date: hero.date,
			texture: await loader.loadAsync(hero.poster.src),
		}))
	);
}

export function hangSeasonalGallery(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	prints: Awaited<ReturnType<typeof loadGalleryPrints>>
) {
	const { scene, brass, mat } = workshop;
	const lamps: T.SpotLight[] = [];
	const lining = mat(0xffe4b6, {
		emissive: 0xffce8c,
		emissiveIntensity: 0.35,
	});
	// Moreau’s apartment groups engravings and photographs closely above the furniture.
	// https://musee-moreau.fr/en/gustave-moreaus-apartment
	const centreZ = -1.25;
	const dateFormat = new Intl.DateTimeFormat(workshop.languages, { dateStyle: 'long', timeZone: 'UTC' });
	const finishPlate = prints.length ? workshop.furniture.begin('gallery') : undefined;
	for (const [index, { caption, date, texture }] of prints.entries()) {
		const frame = new T.Group();
		frame.name = caption;
		const kenwood = caption !== 'East Devon AONB';
		frame.position.set(shell.east + 0.038, 1.56, centreZ + ((prints.length - 1) / 2 - index) * 0.99);
		frame.rotation.y = Math.PI / 2;
		scene.add(frame);
		const dateLabel = date && `${workshop.text(date.basis)} · ${dateFormat.format(new Date(date.iso))}`;
		const { sightW, outerH, print, piece, board } = mountPhotograph(
			workshop, frame, texture, kenwood ? 0.56 : 0.78, kenwood ? 'ruled' : 'floral',
			workshop.text(caption), dateLabel
		);
		print.name = 'Seasonal hero poster';
		hangFromRail(
			workshop,
			frame,
			'east',
			[-1, 1].map(
				side =>
					new T.Vector3(side * (sightW / 2 - 0.025), outerH / 2 - 0.02, -0.016)
			)
		);
		const railY = railBottom - frame.position.y;
		const y = outerH / 2 + 0.105;
		const plateHeight = 0.075;
		board(brass, y, -0.014, 0.092, plateHeight, 0.047).name = 'Picture light mounting plate';
		const plateTop = y + plateHeight / 2;
		piece(new T.CylinderGeometry(0.003, 0.003, railY - plateTop, 8), workshop.dark,
			0.025, (railY + plateTop) / 2, -0.032).name = 'Picture light conduit';
		for (const side of [-1, 1]) {
			const arm = piece(
				new T.CylinderGeometry(0.006, 0.006, 0.23, 12),
				brass,
				side * 0.032,
				y,
				0.101
			);
			arm.rotation.x = Math.PI / 2;
		}
		const shade = piece(
			new T.CylinderGeometry(
				0.035,
				0.035,
				0.45,
				32,
				1,
				true,
				0,
				Math.PI * 1.3
			),
			brass,
			0,
			y,
			0.212
		);
		shade.rotation.z = Math.PI / 2;
		const tube = piece(
			new T.CapsuleGeometry(0.012, 0.39, 4, 12),
			lining,
			0,
			y - 0.013,
			0.208
		);
		tube.rotation.z = Math.PI / 2;
		const lamp = new T.SpotLight(0xffdbac, electricFittings.picture.intensity, 1.55, 1.13, 0.7);
		lamp.position.set(0, y - 0.038, 0.203);
		lamp.target.position.set(0, -0.07, 0.03);
		frame.add(lamp, lamp.target);
		lamps.push(lamp);
		batchRigidParts(frame);
	}
	finishPlate?.();
	entryLightSwitch(
		workshop,
		targets,
		scene,
		'gallery',
		on => {
			for (const light of lamps) light.intensity = on ? electricFittings.picture.intensity : 0;
			lining.emissiveIntensity = on ? 0.35 : 0;
		}
	);
}
