import * as T from 'three';
import { shell } from './room-dimensions.js';

// The study is on the raised ground floor. A projecting entrance wing to its
// east turns its garden door towards the study, across the forecourt.
const doorX = shell.east - 0.57;
const doorZ = shell.south - 3.18;
const landingDepth = 0.92;
const tread = 0.31;
const risers = 4;
export const footOfSteps = new T.Vector2(
	doorX + landingDepth + tread * (risers - 1),
	doorZ
);

export function buildGardenEntrance(garden: T.Group, grade: number) {
	const wing = new T.Group();
	wing.name = 'Garden entrance';
	garden.add(wing);
	const brick = new T.MeshLambertMaterial({ color: 0x92634f });
	const stone = new T.MeshLambertMaterial({ color: 0xb5aa93 });
	const joinery = new T.MeshLambertMaterial({ color: 0x3f5149 });
	const slate = new T.MeshLambertMaterial({ color: 0x505559 });
	const unit = new T.BoxGeometry();
	function block(
		material: T.Material,
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number
	) {
		const part = new T.Mesh(unit, material);
		part.position.set(x, y, z);
		part.scale.set(w, h, d);
		part.castShadow = part.receiveShadow = true;
		wing.add(part);
		return part;
	}
	const south = doorZ - 1.55,
		north = shell.north + 0.14;
	const span = 3.4,
		centreX = doorX - span / 2,
		depth = north - south;
	const eaves = 2.95,
		base = -1.1;
	// Masonry returns with a full-height opening at the garden door.
	for (const [from, to] of [
		[south, doorZ - 0.56],
		[doorZ + 0.56, north],
	] as const)
		block(
			brick,
			centreX,
			(base + eaves) / 2,
			(from + to) / 2,
			span,
			eaves - base,
			to - from
		);
	block(brick, centreX, (2.19 + eaves) / 2, doorZ, span, eaves - 2.19, 1.12);
	block(brick, centreX, -0.55, doorZ, span, 1.1, 1.12);
	block(
		brick,
		(shell.east - 0.14 + doorX) / 2,
		1.2,
		0,
		shell.east - 0.14 - doorX,
		4.6,
		6.66
	);
	block(brick, 0, -0.57, shell.south - 0.075, 7.85, 1.02, 0.14);
	block(stone, -2.05, 0.87, shell.south - 0.17, 2.6, 0.085, 0.23);
	block(stone, doorX - 0.045, 2.26, doorZ, 0.2, 0.14, 1.38);
	block(joinery, doorX - 0.1, 1.09, doorZ, 0.09, 2.18, 1.12);
	for (const z of [doorZ - 0.25, doorZ + 0.25])
		for (const [y, h] of [
			[0.52, 0.72],
			[1.57, 0.92],
		] as const)
			block(joinery, doorX - 0.04, y, z, 0.045, h, 0.4);
	block(stone, doorX - 0.005, 1.04, doorZ + 0.42, 0.055, 0.05, 0.105);
	const rise = -grade / risers;
	for (let i = 0; i < risers; i++) {
		const length = i === 0 ? landingDepth : tread;
		const start = i === 0 ? doorX : doorX + landingDepth + (i - 1) * tread;
		const top = -i * rise;
		block(
			stone,
			start + length / 2,
			(top + base) / 2,
			doorZ,
			length,
			top - base,
			1.68
		);
	}
	// Extrude the complete slate section so the two pitches share one ridge
	// and each verge has a single face.
	const run = span / 2 + 0.18,
		pitch = 0.46,
		riseToRidge = Math.tan(pitch) * run;
	const halfThickness = 0.055 / Math.cos(pitch);
	const section = new T.Shape();
	section.moveTo(-run, -halfThickness);
	section.lineTo(0, riseToRidge - halfThickness);
	section.lineTo(run, -halfThickness);
	section.lineTo(run, halfThickness);
	section.lineTo(0, riseToRidge + halfThickness);
	section.lineTo(-run, halfThickness);
	section.closePath();
	const roof = new T.Mesh(
		new T.ExtrudeGeometry(section, {
			depth: depth + 0.36,
			bevelEnabled: false,
		}),
		slate
	);
	roof.position.set(centreX, eaves, south - 0.18);
	roof.castShadow = roof.receiveShadow = true;
	wing.add(roof);
	for (const z of [south, north]) {
		const gable = new T.Shape();
		gable.moveTo(-span / 2, 0);
		gable.lineTo(span / 2, 0);
		gable.lineTo(0, (Math.tan(pitch) * span) / 2);
		gable.closePath();
		const end = new T.Mesh(new T.ShapeGeometry(gable), brick);
		end.rotation.y = z === south ? Math.PI : 0;
		end.position.set(centreX, eaves, z);
		wing.add(end);
	}
}
