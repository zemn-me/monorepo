import { cabinetKey } from './cabinet-key.js';
import { oakLeafMass } from './door-mechanics.js';
import { fitDoorLatch, hangDoor } from './house-door.js';
import { batchRigidParts } from './rigid-parts.js';
import * as T from 'three';
import { doorCentre, masonryDepth, partitionThickness, shell, skirtingProjection } from './room-dimensions.js';
import { buildDoorHandle } from './door-handle.js';
import type { SceneWorkshop } from './scene-workshop.js';

const width = 0.92,
	height = 2.16,
	undercut = 0.003,
	clearance = 0.003,
	lining = 0.025;
const saddleHeight = 0.012;
const leafDepth = 0.044;
const leafFace = shell.north + 0.009;
const leafCentre = leafFace + leafDepth / 2;
// From the study plaster to the finished passage face of the shared partition.
const jambDepth = masonryDepth + partitionThickness / 2;
const jambCentre = shell.north + jambDepth / 2;
const stopCentre = leafFace + leafDepth + 0.015;
const casingWidth = 0.08;
export const doorway = {
	x: doorCentre,
	casingWidth: width + 2 * (clearance + casingWidth),
	openingWidth: width + 2 * (clearance + lining),
	openingHeight: saddleHeight + undercut + height + clearance + lining,
};

export function buildDoorway(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	veneer = workshop.timber.map
) {
	const { scene, brass, boardGeometry, box } = workshop;
	function doorFinish(material: T.MeshStandardMaterial) {
		const finish = material.clone();
		finish.map = veneer;
		return finish;
	}
	const timber = doorFinish(workshop.timber), dark = doorFinish(workshop.dark), trim = doorFinish(workshop.trim);
	const door = new T.Group();
	door.position.set(doorway.x - 0.45, saddleHeight + undercut, leafCentre);
	scene.add(door);
	const half = width / 2 + clearance,
		head = doorway.openingHeight - lining;
	// The lining spans the wall thickness. Rebated stops back the
	// working clearance with timber on all three edges of the closed leaf.
	for (const side of [-1, 1]) {
		box(
			trim,
			doorway.x + side * (half + lining / 2),
			head / 2,
			jambCentre,
			lining,
			head,
			jambDepth
		);
		box(
			dark,
			doorway.x + side * (half - 0.006),
			head / 2,
			stopCentre,
			0.012,
			head,
			0.03
		);
	}
	box(
		trim,
		doorway.x,
		head + lining / 2,
		jambCentre,
		doorway.openingWidth,
		lining,
		jambDepth
	);
	box(dark, doorway.x, head - 0.006, stopCentre, 2 * half - 0.024, 0.012, 0.03);
	// Sweep the same quirk, ovolo, flat and backband round both mitres.
	// The side pieces die into plinth blocks proud of the painted skirting.
	const plinth = 0.165;
	const studyPlinths: T.Mesh[] = [];
	for (const side of [-1, 1]) for (const face of [-1, 1]) {
		const depth = skirtingProjection + 0.004;
		const block = new T.Mesh(boardGeometry(casingWidth, plinth, depth), trim);
		const faceZ = shell.north + (face > 0 ? jambDepth : 0);
		block.position.set(doorway.x + side * (half + casingWidth / 2), plinth / 2, faceZ + face * depth / 2);
		block.scale.set(casingWidth, plinth, depth);
		scene.add(block);
		if (face < 0) studyPlinths.push(block);
	}
	const sectionMm = [
		[0, 0, 0.66], [0, 8, 0.74], [2, 11, 0.93], [4, 12, 1.0],
		[6, 11, 0.93], [8, 8, 0.75], [10, 8, 0.67], [11, 13, 0.88],
		[15, 18, 0.99], [20, 20, 1.0], [25, 19, 0.95], [32, 15, 0.88],
		[38, 13, 0.91], [56, 13, 0.94], [58, 11, 0.72], [61, 11, 0.72],
		[62, 21, 0.87], [65, 25, 0.98], [71, 27, 1.0], [76, 25, 0.95],
		[79, 20, 0.93], [80, 17, 0.87], [80, 0, 0.63],
	] as const;
	const positions: number[] = [], uv: number[] = [], colour: number[] = [];
	for (let band = 1; band < sectionMm.length; band++) {
		for (let side = 0; side < 3; side++) {
			for (const [profile, end] of [[0,0],[1,1],[0,1],[0,0],[1,0],[1,1]] as const) {
				const [widthMm, depthMm, tone] = sectionMm[band - 1 + profile]!;
				const u = widthMm / 1000, corner = side + end;
				const x = (corner < 2 ? -1 : 1) * (half + u);
				const y = corner === 1 || corner === 2 ? head + u : plinth;
				positions.push(x, y, -depthMm / 1000);
				uv.push((side === 1 ? x : y) * 0.9 + side * 0.31, u * 1.2 + 0.28 * side);
				colour.push(tone, tone, tone);
			}
		}
	}
	const profile = new T.BufferGeometry();
	profile.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
	profile.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
	profile.setAttribute('color', new T.Float32BufferAttribute(colour, 3));
	profile.computeVertexNormals();
	const moulding = trim.clone();
	moulding.vertexColors = true;
	const casing = new T.Mesh(profile, moulding);
	casing.name = 'Mitred oak architrave';
	casing.position.set(doorway.x, 0, shell.north);
	scene.add(casing);
	const passageCasing = casing.clone();
	passageCasing.name = 'Passage face of study architrave';
	passageCasing.position.z += jambDepth;
	passageCasing.rotation.y = Math.PI;
	scene.add(passageCasing);

	// A low saddle fills the opening beneath the door. Its bevels meet the
	// boards on either side and leave three millimetres under the moving leaf.
	const section = new T.Shape();
	section.moveTo(-jambDepth, 0);
	section.lineTo(-jambDepth + 0.016, saddleHeight);
	section.lineTo(0.008, saddleHeight);
	section.lineTo(0.024, 0);
	section.closePath();
	const saddle = new T.Mesh(
		new T.ExtrudeGeometry(section, {
			depth: 2 * half,
			bevelEnabled: false,
		}),
		timber
	);
	saddle.name = 'Bevelled timber threshold';
	saddle.rotation.y = Math.PI / 2;
	saddle.position.set(doorway.x - half, 0, shell.north);
	scene.add(saddle);

	// The plate shows the study side. Leave the full-depth wall lining,
	// threshold and passage trim in the building, not in the portrait.
	const finishPlate = workshop.furniture.begin('door', [door, casing, ...studyPlinths]);
	// The veneer swatch contains 49 growth rings across its width. At this
	// scale the rings are about 5 mm apart and the figure runs for 2.6 m.
	const along = 0.45, across = 4.8;
	let stock = 0;
	function doorPanel(
		material: T.Material,
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number
	) {
		const part = new T.Mesh(boardGeometry(w, h, d, along, across), material);
		part.position.set(x, y, z);
		part.scale.set(w, h, d);
		door.add(part);
		return part;
	}
	// The rails fit between full-height stiles. A fielded panel floats
	// inside each opening so its cross-grain movement cannot split the frame.
	const left = 0.45 - width / 2, stile = 0.088, mullion = 0.066;
	for (const x of [left + stile / 2, left + width - stile / 2])
		doorPanel(timber, x, height / 2, 0, stile, height, leafDepth);
	for (const [bottom, top] of [[0, 0.18], [0.99, 1.14], [2.055, height]] as const)
		doorPanel(timber, 0.45, (bottom + top) / 2, 0, width - 2 * stile, top - bottom, leafDepth);
	const panelWidth = (width - 2 * stile - mullion) / 2;
	for (const [bottom, top] of [[0.18, 0.99], [1.14, 2.055]] as const) {
		const h = top - bottom, y = (top + bottom) / 2;
		doorPanel(timber, 0.45, y, 0, mullion, h, leafDepth);
		for (const side of [-1, 1]) {
			const x = 0.45 + side * (mullion + panelWidth) / 2;
			doorPanel(dark, x, y, 0, panelWidth, h, 0.022);
			// A fielding plane cuts a sloping shoulder all around the raised face.
			// It catches oblique light while the recessed quirk stays in shade.
			const bevel = 0.024, halfX = (panelWidth - 0.026) / 2 - bevel;
			const halfY = (h - 0.026) / 2 - bevel;
			const face = new T.Shape();
			face.moveTo(-halfX, -halfY);
			face.lineTo(halfX, -halfY);
			face.lineTo(halfX, halfY);
			face.lineTo(-halfX, halfY);
			face.closePath();
			const geometry = new T.ExtrudeGeometry(face, {
				depth: 0.001, bevelSize: bevel, bevelThickness: 0.009, bevelSegments: 1,
			});
			const uv = geometry.getAttribute('uv'), position = geometry.getAttribute('position');
			// Each floating field is sawn separately. Turn alternate cuts end
			// for end and take their centres from different parts of the flitch.
			const alongCentre = [0.13, 0.81, 0.44, 1.08][stock]!;
			const acrossCentre = [0.39, 0.94, 0.18, 0.62][stock]!;
			const direction = ++stock % 2 ? 1 : -1;
			for (let i = 0; i < uv.count; i++)
				uv.setXY(i, alongCentre + direction * position.getY(i) * along,
					acrossCentre + direction * position.getX(i) * across);
			const field = new T.Mesh(geometry, timber);
			field.name = 'Raised door panel';
			field.position.set(x, y, -0.012);
			door.add(field);
			for (const edge of [-1, 1]) {
				doorPanel(trim, x + edge * (panelWidth - 0.01) / 2, y, -0.014, 0.01, h, 0.009);
				doorPanel(trim, x, y + edge * (h - 0.01) / 2, -0.014, panelWidth - 0.02, 0.01, 0.009);
			}
		}
	}
	const handle = buildDoorHandle(brass);
	// A 60 mm latch backset puts the entire rose on the flat latch stile.
	handle.position.set(0.85, 1.05, -leafDepth / 2);
	const reverse=buildDoorHandle(brass);
	reverse.position.set(0.85,1.05,leafDepth/2);
	reverse.rotation.y=Math.PI;
	door.name='Study door';
	door.add(handle,reverse);
	// Pivot at the study face of the hinge stile, clear of the casing.
	const pinOffset=leafCentre-shell.north+.004;
	door.position.z-=pinOffset;
	for(const part of door.children) part.position.z+=pinOffset;
	batchRigidParts(door);
	const { lock, key, setTurned } = cabinetKey(workshop, 'Study door key');
	lock.rotation.y = Math.PI;
	lock.position.set(.85, .92, pinOffset - leafDepth / 2 - .002);
	door.add(lock);
	key.visible = false;
	const swing=Math.PI/2;
	fitDoorLatch(door,scene,0.45+width/2,0,1.05,brass,swing,0,pinOffset);
	hangDoor(door,0.91,0,swing,oakLeafMass(width,height,leafDepth,2*panelWidth*(.81+.915),.022),true, unlocked => {
		key.visible = unlocked;
		setTurned(unlocked);
	});
	door.traverse(part => {
		if (!(part instanceof T.Mesh)) return;
		part.receiveShadow = true;
		part.userData.action = 'door';
		targets.push(part);
	});
	finishPlate();
}
