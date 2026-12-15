import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { soundsLike } from './contact-material.js';

// Millimetres about the centre of the fitting the suspension loop encircles.
// Local +Z is up and +Y points towards the viewer.
export function buildTassel(loopRadius: number, colours: {
	silk: number;
	shadow: number;
	braid: number;
	twist: number;
	accent: number;
}) {
	const pieces: T.BufferGeometry[] = [];
	const tau = Math.PI * 2;
	const { silk, shadow, braid, twist, accent } = colours;
	const threads = [silk, shadow, silk, braid, accent, shadow, twist, braid];
	function yarn(
		points: T.Vector3[],
		radius: number,
		shade: number,
		segments: number
	) {
		const path = new T.CatmullRomCurve3(points);
		const tube = new T.TubeGeometry(path, segments, radius, 5, false);
		const colors = [];
		const color = new T.Color(shade);
		for (let i = 0; i < tube.getAttribute('position').count; i++)
			colors.push(color.r, color.g, color.b);
		tube.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
		pieces.push(tube);
	}
	const cord = new T.CatmullRomCurve3(
		[
			[-1, 4, -41],
			[-5, 2, -23],
			[-loopRadius, 0, -2],
			[-0.75 * loopRadius, 0, 0.69 * loopRadius],
			[0, 0, loopRadius],
			[0.75 * loopRadius, 0, 0.69 * loopRadius],
			[loopRadius, 0, -2],
			[5, 2, -23],
			[1, 4, -41],
		].map(([x, y, z]) => new T.Vector3(x, y, z))
	);
	const frames = cord.computeFrenetFrames(100, false);
	for (let ply = 0; ply < 3; ply++) {
		const points = [];
		for (let i = 0; i <= 100; i++) {
			const a = tau * ((12 * i) / 100 + ply / 3);
			points.push(
				cord
					.getPointAt(i / 100)
					.addScaledVector(frames.normals[i]!, 0.42 * Math.cos(a))
					.addScaledVector(frames.binormals[i]!, 0.42 * Math.sin(a))
			);
		}
		yarn(points, 0.47, [silk, braid, shadow][ply]!, 100);
	}
	// Wind the neck over a tapered former and interlace the collar below it.
	function winding(
		top: number,
		drop: number,
		turns: number,
		r0: number,
		r1: number,
		thickness: number,
		shade: number,
		ripple = 0,
		phase = 0
	) {
		const points = [];
		const steps = Math.ceil(turns * 32);
		for (let i = 0; i <= steps; i++) {
			const f = i / steps,
				a = tau * turns * f + phase,
				r = r0 + (r1 - r0) * f;
			points.push(
				new T.Vector3(
					r * Math.cos(a),
					4 + r * 0.84 * Math.sin(a),
					top - drop * f + ripple * Math.sin(7 * a + phase)
				)
			);
		}
		yarn(points, thickness, shade, steps);
	}
	winding(-39, 5, 4, 2.6, 4, 0.95, shadow, 0.65);
	winding(-44, 12, 11, 3.8, 6.7, 0.85, silk);
	winding(-44.5, 11, 8, 4.1, 6.9, 0.27, twist);
	for (let i = 0; i < 4; i++)
		winding(-57, 4, 2, 7, 8, 1, threads[i]!, 1, (i * Math.PI) / 2);
	// Each little skirt is gathered separately under a dark binding.
	for (let bundle = 0; bundle < 8; bundle++) {
		const a = (bundle * tau) / 8;
		const baseX = Math.cos(a),
			baseY = Math.sin(a);
		const end = -92 + 2.7 * Math.cos(a * 3);
		for (let strand = 0; strand < 32; strand++) {
			const b = (strand * tau) / 32;
			const tip = end + 1.3 * Math.sin(13 * b + a);
			const points = [
				[5, 1.8, -59],
				[7.6, 3.8, -66],
				[9.3, 2.7, -70],
				[12.1, 4.2, -78],
				[14.6, 5.8, tip],
			].map(
				([spread, r, z]) =>
					new T.Vector3(
						baseX * spread! + Math.cos(b) * r!,
						4 + baseY * spread! * 0.67 + Math.sin(b) * r! * 0.76,
						z
					)
			);
			yarn(
				points,
				0.65,
				threads[(strand + bundle * 3) % threads.length]!,
				8
			);
		}
		for (let row = 0; row < 3; row++) {
			const points = [];
			for (let i = 0; i <= 20; i++) {
				const b = (i * tau) / 20;
				points.push(
					new T.Vector3(
						baseX * 9.3 + 3.05 * Math.cos(b),
						4 + baseY * 6.23 + 2.38 * Math.sin(b),
						-69 - row * 0.65
					)
				);
			}
			yarn(points, 0.52, row === 1 ? braid : 0x393734, 20);
		}
	}
	const geometry = mergeGeometries(pieces)!;
	const textile = new T.Mesh(
		geometry,
		soundsLike(
			new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.89 }),
			'fabric'
		)
	);
	return textile;
}
