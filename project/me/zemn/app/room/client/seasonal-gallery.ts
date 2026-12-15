import { pictureFrame } from './picture-frame.js';
import * as T from 'three';
import {
	formatCoordinates,
	seasonalHeroes,
} from '#root/project/me/zemn/assets/seasonal-heroes/index.js';
import { autumn, spring, summer, winter } from '#root/ts/time/season.js';
import { wallSwitch } from './light-switch.js';
import { hangFromRail } from './picture-rail.js';
import { shell } from './room-dimensions.js';
import type { SceneWorkshop } from './scene-workshop.js';

export async function hangSeasonalGallery(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	loader: T.TextureLoader
) {
	const { scene, dark, brass, paper, mat, surface, cube } = workshop;
	const seasons = {
		[winter]: 'Winter',
		[spring]: 'Spring',
		[summer]: 'Summer',
		[autumn]: 'Autumn',
	} as const;
	const prints = [...new Set(Object.values(seasonalHeroes))];
	const lamps: T.SpotLight[] = [];
	const lining = mat(0xffe4b6, {
		emissive: 0xffce8c,
		emissiveIntensity: 0.35,
	});
	await Promise.all(
		prints.map(async (hero, index) => {
			const texture = await loader.loadAsync(hero.poster.src);
			texture.colorSpace = T.SRGBColorSpace;
			texture.anisotropy = 8;
			const frame = new T.Group();
			frame.name = hero.caption;
			frame.position.set(shell.east + 0.038, 1.8, 2.44 - index * 1.6);
			frame.rotation.y = Math.PI / 2;
			scene.add(frame);
			const width = 0.82,
				height = (width * texture.image.height) / texture.image.width;
			function piece(
				geometry: T.BufferGeometry,
				material: T.Material,
				x: number,
				y: number,
				z: number
			) {
				const mesh = new T.Mesh(geometry, material);
				mesh.position.set(x, y, z);
				frame.add(mesh);
				return mesh;
			}
			function board(
				material: T.Material,
				y: number,
				z: number,
				w: number,
				h: number,
				d: number
			) {
				piece(cube, material, 0, y, z).scale.set(w, h, d);
			}
			const sightW = width + 0.077,
				sightH = height + 0.092,
				breadth = 0.061;
			const outerH = sightH + 2 * breadth;
			pictureFrame(workshop, frame, sightW, sightH, breadth, true);
			board(dark, 0, -0.017, sightW + 0.005, sightH + 0.005, 0.026);
			board(paper, 0, 0.003, sightW + 0.002, sightH + 0.002, 0.006);
			const print = piece(
				new T.PlaneGeometry(width, height),
				mat(0xffffff, { map: texture, roughness: 0.92 }),
				0,
				0.006,
				0.007
			);
			print.name = 'Seasonal hero poster';
			hangFromRail(
				workshop,
				frame,
				'east',
				[-1, 1].map(
					side =>
						new T.Vector3(side * 0.36, outerH / 2 - 0.02, -0.016)
				)
			);
			const names = ([winter, spring, summer, autumn] as const)
				.filter(season => seasonalHeroes[season] === hero)
				.map(season => workshop.text(seasons[season]));
			const engraving = surface(960, 152, (c, w, h) => {
				c.fillStyle = '#c6a76b';
				c.fillRect(0, 0, w, h);
				c.strokeStyle = '#7d623b';
				c.lineWidth = 3;
				c.strokeRect(8, 8, w - 16, h - 16);
				c.fillStyle = '#2c2115';
				c.textAlign = 'center';
				c.font = 'bold 54px Georgia';
				c.fillText(hero.caption, w / 2, 68, w - 42);
				c.font = '38px Georgia';
				c.fillText(
					[
						names.join(' / '),
						...(hero.latLng
							? [formatCoordinates(hero.latLng)]
							: []),
					].join(' · '),
					w / 2,
					122,
					w - 40
				);
			});
			const plateY = -sightH / 2 - breadth * 0.54;
			board(brass, plateY, 0.026, 0.257, 0.04, 0.012);
			piece(
				new T.PlaneGeometry(0.253, 0.038),
				mat(0xffffff, {
					map: engraving.texture,
					metalness: 0.24,
					roughness: 0.48,
				}),
				0,
				plateY,
				0.0325
			);
			const y = outerH / 2 + 0.094;
			board(brass, y, -0.014, 0.092, 0.075, 0.047);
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
			const lamp = new T.SpotLight(0xffdbac, 0.75, 1.55, 1.13, 0.7);
			lamp.position.set(0, y - 0.038, 0.203);
			lamp.target.position.set(0, -0.07, 0.03);
			frame.add(lamp, lamp.target);
			lamps.push(lamp);
		})
	);
	wallSwitch(
		workshop,
		targets,
		scene,
		[shell.east, 1.23, 2.98],
		Math.PI / 2,
		'Gallery lighting switch',
		on => {
			for (const light of lamps) light.intensity = on ? 0.75 : 0;
			lining.emissiveIntensity = on ? 0.35 : 0;
		}
	);
}
