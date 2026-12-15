import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// Proportions and details after Georgian Antiques' c.1900 classical open
// bookcase: a moulded crown, fluted uprights and shelf nosings, and a boarded back.
export function buildBookcaseJoinery(
	workshop: SceneWorkshop,
	x: number,
	z: number,
	opening: number,
	bottom: number,
	pitch: number,
	rows: number
) {
	const { box, mesh, timber, dark, trim } = workshop;
	const top = bottom + pitch * rows;
	const stile = 0.075,
		width = opening + 2 * stile;
	const depth = 0.39,
		front = z + 0.21;
	// A continuous mitred section returns around the sides at each change in profile.
	function moulding(y: number, section: readonly [number, number][]) {
		const positions: number[] = [],
			uvs: number[] = [];
		const corners = (projection: number, rise: number) => {
			const w = width / 2 + projection,
				d = depth / 2 + projection;
			return [
				[-w, rise, d],
				[w, rise, d],
				[w, rise, -d],
				[-w, rise, -d],
			];
		};
		for (let i = 1; i < section.length; i++) {
			const lower = corners(...section[i - 1]!);
			const upper = corners(...section[i]!);
			for (let j = 0; j < 4; j++) {
				const k = (j + 1) % 4;
				for (const v of [
					lower[j]!,
					lower[k]!,
					upper[k]!,
					lower[j]!,
					upper[k]!,
					upper[j]!,
				]) {
					positions.push(...v);
					uvs.push(j % 2 ? v[2]! : v[0]!, v[1]! * 2);
				}
			}
		}
		const geo = new T.BufferGeometry();
		geo.setAttribute(
			'position',
			new T.Float32BufferAttribute(positions, 3)
		);
		geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
		geo.computeVertexNormals();
		mesh(geo, trim, x, y, z + 0.015);
	}

	// Stopped, concave flutes milled into the fronts of the pilasters.
	const flute = new T.Shape();
	flute.moveTo(-stile / 2, 0);
	flute.lineTo(stile / 2, 0);
	flute.lineTo(stile / 2, 0.018);
	for (const centre of [0.02, 0, -0.02]) {
		flute.lineTo(centre + 0.006, 0.018);
		flute.absarc(centre, 0.018, 0.006, 0, -Math.PI, true);
	}
	flute.lineTo(-stile / 2, 0.018);
	flute.closePath();
	const column = new T.ExtrudeGeometry(flute, {
		depth: top - bottom - 0.11,
		bevelEnabled: false,
		curveSegments: 8,
	});
	column.rotateX(Math.PI / 2);
	const grain = column.getAttribute('uv'),
		points = column.getAttribute('position');
	for (let i = 0; i < points.count; i++)
		grain.setXY(i, points.getY(i) * 0.65, points.getX(i) * 0.65 + 0.37);
	const boxwood = soundsLike(
		workshop.mat(0xbf9862, { roughness: 0.43 }),
		'wood'
	);
	for (const side of [-1, 1]) {
		const cx = x + (side * (opening + stile)) / 2;
		box(timber, cx, top / 2, z + 0.015, stile, top, depth);
		// Raised stiles and cross rails frame each exposed end panel.
		const endX = x + side * (width / 2 + 0.004);
		for (const edge of [-1, 1])
			box(
				trim,
				endX,
				top / 2,
				z + 0.015 + (edge * (depth - 0.042)) / 2,
				0.008,
				top,
				0.042
			);
		for (const y of [bottom - 0.037, (bottom + top) / 2, top - 0.035])
			box(trim, endX, y, z + 0.015, 0.008, 0.07, depth - 0.084);
		mesh(column, trim, cx, top - 0.055, front);
		for (const y of [bottom + 0.0275, top - 0.0275]) {
			box(trim, cx, y, front + 0.011, stile + 0.008, 0.055, 0.022);
			box(
				dark,
				cx,
				y + 0.017,
				front + 0.024,
				stile + 0.012,
				0.005,
				0.006
			);
		}
	}

	const boards = Math.ceil(opening / 0.108);
	for (let i = 0; i < boards; i++)
		box(
			dark,
			x - opening / 2 + ((i + 0.5) * opening) / boards,
			(bottom + top) / 2,
			z - 0.172,
			opening / boards - 0.0015,
			top - bottom,
			0.014
		);

	// A fielded panel closes the high plinth under the lowest shelf.
	box(
		dark,
		x,
		(bottom - 0.03) / 2,
		z + 0.015,
		opening,
		bottom - 0.03,
		depth - 0.016
	);
	const fieldHeight = bottom - 0.17;
	box(
		timber,
		x,
		0.085 + fieldHeight / 2,
		front - 0.004,
		opening - 0.08,
		fieldHeight,
		0.012
	);
	for (const side of [-1, 1]) {
		box(
			trim,
			x + (side * (opening - 0.068)) / 2,
			0.085 + fieldHeight / 2,
			front + 0.003,
			0.012,
			fieldHeight + 0.024,
			0.013
		);
		box(
			trim,
			x,
			0.085 + fieldHeight / 2 + (side * (fieldHeight + 0.012)) / 2,
			front + 0.003,
			opening - 0.08,
			0.012,
			0.013
		);
	}
	moulding(0, [
		[0.016, 0],
		[0.016, 0.037],
		[0.01, 0.044],
		[0.01, 0.051],
		[0.002, 0.06],
		[0, 0.072],
	]);
	box(timber, x, top + 0.012, z + 0.015, width - 0.002, 0.024, depth - 0.002);
	moulding(top, [
		[0, 0],
		[0.006, 0.006],
		[0.006, 0.012],
		[0, 0.017],
		[0, 0.071],
		[0.009, 0.074],
		[0.009, 0.081],
		[0.014, 0.085],
		[0.018, 0.096],
		[0.025, 0.103],
		[0.033, 0.106],
		[0.033, 0.111],
	]);
	box(timber, x, top + 0.117, z + 0.015, width + 0.066, 0.012, depth + 0.066);
	// Fine paired stringing frames the otherwise plain frieze.
	for (const rise of [0.025, 0.061])
		box(
			boxwood,
			x,
			top + rise,
			front + 0.0015,
			width - 0.024,
			0.0025,
			0.003
		);
	// An oval fan of alternating veneers in the frieze, cut from a common point.
	const fan = new T.CircleGeometry(1, 48).toNonIndexed();
	const tones = [],
		vertices = fan.getAttribute('position');
	const light = new T.Color(0xd9b87e),
		shade = new T.Color(0x896037);
	for (let i = 0; i < vertices.count; i += 3) {
		const angle = Math.atan2(
			vertices.getY(i + 1) + 1,
			vertices.getX(i + 1)
		);
		const colour = Math.floor((angle * 16) / Math.PI) % 2 ? light : shade;
		vertices.setY(i, -1);
		for (let j = 0; j < 3; j++) tones.push(colour.r, colour.g, colour.b);
	}
	fan.setAttribute('color', new T.Float32BufferAttribute(tones, 3));
	const medallion = mesh(
		fan,
		soundsLike(
			workshop.mat(0xffffff, { vertexColors: true, roughness: 0.45 }),
			'wood'
		),
		x,
		top + 0.043,
		z + 0.212
	);
	medallion.scale.set(0.063, 0.016, 1);
	for (let i = 0; i < rows; i++) {
		const y = bottom + i * pitch;
		box(timber, x, y - 0.015, z + 0.012, opening, 0.03, 0.396);
		box(trim, x, y - 0.015, front + 0.004, opening, 0.028, 0.008);
		for (const dy of [0.007, 0.02])
			box(dark, x, y - dy, front + 0.009, opening, 0.003, 0.003);
	}
	return new T.Box3(
		new T.Vector3(x - width / 2 - 0.033, 0, z + 0.015 - depth / 2 - 0.033),
		new T.Vector3(
			x + width / 2 + 0.033,
			top + 0.123,
			z + 0.015 + depth / 2 + 0.033
		)
	);
}
