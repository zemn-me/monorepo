import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// Each glazed sash runs in its own rebated track between sill and head.
export const sashWidth = 2.36;
export const sashHeight = 1.11;
export const sashBottom = 0.966;
const meetingOverlap = 0.064;
export function buildSashWindow(
	{ scene, box, cream, brass, cube }: SceneWorkshop,
	targets: T.Object3D[]
) {
	const centre = -2.05;
	const stroke = sashHeight - meetingOverlap - 0.07;
	const travel = [0, 0];
	const open = [false, false];
	for (const side of [-1, 1])
		box(cream, centre + side * 1.205, 2.035, -3.393, 0.054, 2.22, 0.2);
	box(cream, centre, 3.137, -3.393, 2.46, 0.035, 0.2);
	function toggle(i: number) {
		open[i] = !open[i];
	}
	const catchPivot = new T.Group();
	const sashes = [0, 1].map(i => {
		const sash = new T.Group();
		sash.name = i === 0 ? 'Lower sash' : 'Upper sash';
		sash.position.set(
			centre,
			sashBottom + i * (sashHeight - meetingOverlap),
			-3.354 - i * 0.072
		);
		scene.add(sash);
		function part(
			parent: T.Object3D,
			m: T.Material,
			x: number,
			y: number,
			z: number,
			w: number,
			h: number,
			d: number
		) {
			const p = new T.Mesh(cube, m);
			p.position.set(x, y, z);
			p.scale.set(w, h, d);
			parent.add(p);
			return p;
		}
		for (const side of [-1, 1])
			part(
				sash,
				cream,
				(side * (sashWidth - 0.052)) / 2,
				sashHeight / 2,
				0,
				0.052,
				sashHeight,
				0.052
			);
		const inside = sashWidth - 0.104;
		for (const y of [0.032, sashHeight - 0.032])
			part(sash, cream, 0, y, 0, inside, 0.064, 0.052);
		for (const col of [-1, 0, 1])
			part(
				sash,
				cream,
				(col * sashWidth) / 4,
				sashHeight / 2,
				0,
				0.025,
				sashHeight - 0.128,
				0.033
			);
		for (let col = 0; col < 4; col++) {
			const left =
				col === 0 ? -inside / 2 : ((col - 2) * sashWidth) / 4 + 0.0125;
			const right =
				col === 3 ? inside / 2 : ((col - 1) * sashWidth) / 4 - 0.0125;
			part(
				sash,
				cream,
				(left + right) / 2,
				sashHeight / 2,
				0,
				right - left,
				0.025,
				0.033
			);
		}
		if (i === 0) {
			for (const x of [-0.69, 0.69]) {
				for (const dx of [-0.048, 0.048])
					part(sash, brass, x + dx, 0.047, 0.049, 0.013, 0.023, 0.05);
				part(sash, brass, x, 0.047, 0.072, 0.109, 0.016, 0.015);
			}
			part(sash, brass, 0, sashHeight + 0.003, 0, 0.1, 0.009, 0.05);
			catchPivot.position.set(0, sashHeight + 0.012, 0);
			sash.add(catchPivot);
			part(catchPivot, brass, 0.012, 0, -0.031, 0.021, 0.012, 0.077);
		} else part(sash, brass, 0.012, 0.061, 0.025, 0.055, 0.018, 0.045);
		sash.traverse(p => {
			if (p instanceof T.Mesh) {
				p.userData.toggleSash = () => toggle(i);
				targets.push(p);
			}
		});
		return sash;
	});
	const plane = new T.PlaneGeometry(1, 1);
	const invisible = new T.MeshBasicMaterial({ visible: false, side: T.DoubleSide });
	const passages = ['lower', 'upper'].map(end => {
		const passage = new T.Mesh(plane, invisible);
		passage.name = `Open ${end} window space`;
		passage.position.set(centre, sashBottom, -3.39);
		passage.scale.x = sashWidth;
		passage.userData.action = 'window-passage';
		passage.visible = false;
		scene.add(passage);
		targets.push(passage);
		return passage;
	});
	function fitPassage(passage: T.Mesh, bottom: number, top: number) {
		passage.visible = top - bottom >= 0.55;
		passage.position.y = (bottom + top) / 2;
		passage.scale.y = Math.max(0, top - bottom);
	}
	let latch = 0;
	return {
		sashes,
		toggle,
		advance(dt: number) {
			const unlocked = open.some(Boolean) || travel.some(v => v > 0.002);
			latch = T.MathUtils.damp(latch, unlocked ? 1 : 0, 14, dt);
			catchPivot.rotation.y = latch * Math.PI * 0.55;
			for (const [i, sash] of sashes.entries()) {
				if (latch < 0.92 && open[i]) continue;
				const target = open[i] ? 1 : 0;
				travel[i] = T.MathUtils.clamp(
					travel[i]! + Math.sign(target - travel[i]!) * dt * 1.15,
					0,
					1
				);
				const t = travel[i]!;
				sash.position.y =
					sashBottom +
					i * (sashHeight - meetingOverlap) +
					(i === 0 ? 1 : -1) * stroke * t * t * (3 - 2 * t);
			}
			const lower = sashes[0]!.position.y;
			const upper = sashes[1]!.position.y;
			fitPassage(passages[0]!, sashBottom, Math.min(lower, upper));
			fitPassage(passages[1]!, Math.max(lower, upper) + sashHeight, sashBottom + 2 * sashHeight - meetingOverlap);
		},
	};
}
