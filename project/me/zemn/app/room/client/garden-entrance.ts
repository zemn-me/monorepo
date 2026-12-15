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
	// Mottled gritstone with pale quartz flecks. The path and tread use
	// different aggregate scales so the masonry remains legible at the sash.
	const grit = new Uint8Array(128 * 128 * 4);
	for (let y = 0; y < 128; y++)
		for (let x = 0; x < 128; x++) {
			const grain = Math.sin(x * 39.37 + y * 17.41) * 43758.5453;
			const v =
				184 +
				33 * (grain - Math.floor(grain)) +
				10 * Math.sin(x * 0.147 + 2 * Math.sin(y * 0.098)) +
				7 * Math.cos((x + y) * 0.245);
			grit.set([v, v, v, 255], (128 * y + x) * 4);
		}
	const gritstone = new T.DataTexture(grit, 128, 128);
	gritstone.wrapS = gritstone.wrapT = T.RepeatWrapping;
	gritstone.minFilter = T.LinearMipmapLinearFilter;
	gritstone.magFilter = T.LinearFilter;
	gritstone.generateMipmaps = true;
	gritstone.needsUpdate = true;
	stone.map = gritstone;
	const pixels = new Uint8Array(256 * 128 * 4);
	for (let y = 0; y < 128; y++) {
		const course = Math.floor(y / 32);
		for (let x = 0; x < 256; x++) {
			const offset = (x + (course % 2) * 32) % 256;
			const mortar = y % 32 < 3 || offset % 64 < 3;
			const variation =
				9 * Math.sin(course * 141 + Math.floor(offset / 64) * 7.3) +
				5 * Math.sin(x * 117 + y * 59);
			const i = (x + y * 256) * 4;
			pixels[i] = (mortar ? 159 : 153) + variation;
			pixels[i + 1] = (mortar ? 148 : 98) + variation;
			pixels[i + 2] = (mortar ? 129 : 75) + variation;
			pixels[i + 3] = 255;
		}
	}
	const brickwork = new T.DataTexture(pixels, 256, 128);
	brickwork.generateMipmaps = true;
	brickwork.minFilter = T.LinearMipmapLinearFilter;
	brickwork.magFilter = T.LinearFilter;
	brickwork.needsUpdate = true;
	brickwork.colorSpace = T.SRGBColorSpace;
	brickwork.wrapS = brickwork.wrapT = T.RepeatWrapping;
	brick.map = brickwork;
	brick.color.set(0xffffff);

	function block(
		material: T.Material,
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number
	) {
		const geometry = material === brick ? unit.clone() : unit;
		if (material === brick) {
			const uv = geometry.getAttribute('uv'),
				normal = geometry.getAttribute('normal');
			const positions = geometry.getAttribute('position');
			for (let i = 0; i < uv.count; i++) {
				const u =
					Math.abs(normal.getX(i)) > 0.5
						? z + positions.getZ(i) * d
						: x + positions.getX(i) * w;
				uv.setXY(i, u / 0.88, (y + positions.getY(i) * h) / 0.3);
			}
		}
		const part = new T.Mesh(geometry, material);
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
	const nosing = new T.MeshLambertMaterial({ color: 0xa39887 });
	nosing.map = gritstone;
	const iron = new T.MeshLambertMaterial({ color: 0x31372f });
	const rise = -grade / risers;
	for (let i = 0; i < risers; i++) {
		const length = i === 0 ? landingDepth : tread;
		const start = i === 0 ? doorX : doorX + landingDepth + (i - 1) * tread;
		const top = -i * rise;
		block(
			nosing,
			start + length - 0.016,
			top - 0.015,
			doorZ,
			0.07,
			0.032,
			1.71
		);
		if (i === 0 || i === risers - 1)
			block(
				iron,
				start + length - 0.12,
				top + 0.43,
				doorZ - 0.77,
				0.029,
				0.86,
				0.029
			);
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
	const railSpan = (risers - 1) * tread;
	const rail = block(
		iron,
		doorX + landingDepth - 0.12 + railSpan / 2,
		0.86 - ((risers - 1) * rise) / 2,
		doorZ - 0.77,
		Math.hypot(railSpan, (risers - 1) * rise) + 0.09,
		0.039,
		0.046
	);
	rail.rotation.z = -Math.atan2(rise, tread);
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
