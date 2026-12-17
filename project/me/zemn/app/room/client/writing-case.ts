import { batchRigidParts } from './rigid-parts.js';
import * as T from 'three';
import { soundsLike } from './contact-material.js';
import { movableFitting } from './correspondence.js';
import type { RoomProfile } from './entry.js';
import type { SceneWorkshop } from './scene-workshop.js';

// A fitted brown-leather travelling case after Leamington Spa Art Gallery
// & Museum M3390.1981. The blotter and pen are recessed below the lid.
export function fitWritingCase(
	w: SceneWorkshop, targets: T.Object3D[], profile: RoomProfile,
	x: number, base: number, front: number,
) {
	const hide = soundsLike(w.mat(0xc89a79, { map: w.hide, roughness: 0.53 }), 'leather');
	const edge = soundsLike(w.mat(0x6b4733, { map: w.hide, roughness: 0.4 }), 'leather');
	const body = new T.Group();
	body.name = 'Travelling correspondence case';
	body.position.set(x, base, front);
	w.scene.add(body);
	const lid = new T.Group();
	lid.name = 'Writing case lid';
	const width = 0.302, depth = 0.169, height = 0.06, wall = 0.005;
	// The flat case cuts out the light immediately below its base. The
	// tight contact line opens into a softer penumbra on the shelf.
	const shade = w.surface(208, 124, (ctx, cols, rows) => {
		const sx=cols/(width+0.042), sy=rows/(depth+0.032);
		let previous=0;
		for (let step=32; step>=0; step--) {
			const d=step*0.0005, alpha=(184*Math.exp(-d/0.0048)+36*Math.exp(-d/0.011))/255;
			ctx.fillStyle = `rgba(36,23,13,${(alpha-previous)/(1-previous)})`;
			ctx.beginPath();
			ctx.roundRect((0.021-d)*sx,(0.016-d)*sy,(width+2*d)*sx,(depth+2*d)*sy,d*sx);
			ctx.fill();
			previous=alpha;
		}
	}).texture;
	const contact = new T.Mesh(new T.PlaneGeometry(width+0.042, depth+0.032),
		new T.MeshBasicMaterial({map:shade,transparent:true,depthWrite:false}));
	contact.rotation.x = -Math.PI/2;
	contact.position.set(0,0.00035,-depth/2);
	body.add(contact);
	lid.position.set(0, height, -depth);
	body.add(lid);

	function part(parent: T.Group, material: T.Material, dx: number, dy: number, dz: number,
		length: number, thickness: number, breadth: number) {
		const piece = new T.Mesh(w.cube, material);
		piece.position.set(dx, dy, dz);
		piece.scale.set(length, thickness, breadth);
		piece.castShadow = piece.receiveShadow = true;
		parent.add(piece);
		return piece;
	}

	part(body, hide, 0, wall / 2, -depth / 2, width, wall, depth);
	for (const side of [-1, 1])
		part(body, hide, side * (width - wall) / 2, height / 2, -depth / 2,
			wall, height, depth);
	for (const dz of [-wall / 2, -depth + wall / 2])
		part(body, hide, 0, height / 2, dz, width - wall * 2, height, wall);
	part(lid, hide, 0, wall / 2, depth / 2, width, wall, depth);
	// Turned leather edges follow the perimeter of the lid, with a narrow
	// impressed border on the top, as on a case covered over millboard.
	for (const side of [-1, 1]) {
		part(lid, edge, side * (width / 2 - 0.005), wall + 0.0005, depth / 2,
			0.0018, 0.001, depth - 0.009);
		part(lid, edge, 0, wall + 0.0005, depth / 2 + side * (depth / 2 - 0.005),
			width - 0.009, 0.001, 0.0018);
	}
	// The spring button projects through the hinged tongue when shut. Its
	// pierced opening travels with the lid; the keeper stays on the case.
	const rubbed=soundsLike(w.mat(0xd6b57f,{metalness:0.74,roughness:0.25}),'metal');
	const aged=soundsLike(w.mat(0x86613d,{metalness:0.62,roughness:0.42}),'metal');
	function latchPlate(parent: T.Group, outline: T.Shape, mat: T.Material, py: number, pz: number) {
		const geometry=new T.ExtrudeGeometry(outline,{depth:0.001,bevelEnabled:true,bevelSegments:2,
			bevelSize:0.00042,bevelThickness:0.00035,curveSegments:8});
		const plate=new T.Mesh(geometry,mat);
		plate.position.set(0,py,pz);
		plate.castShadow=plate.receiveShadow=true;
		parent.add(plate);
	}
	const keeper=new T.Shape();
	keeper.moveTo(-0.012,-0.0035);
	keeper.quadraticCurveTo(-0.013,-0.006,0,-0.0065);
	keeper.quadraticCurveTo(0.013,-0.006,0.012,-0.0035);
	keeper.lineTo(0.012,0.0045); keeper.lineTo(-0.012,0.0045); keeper.closePath();
	latchPlate(body,keeper,aged,height-0.014,0.00045);
	const tongue=new T.Shape();
	tongue.moveTo(-0.0085,0); tongue.lineTo(0.0085,0); tongue.lineTo(0.008,-0.012);
	tongue.quadraticCurveTo(0.007,-0.017,0,-0.018);
	tongue.quadraticCurveTo(-0.007,-0.017,-0.008,-0.012); tongue.closePath();
	const opening=new T.Path();
	opening.absellipse(0,-0.012,0.0037,0.0026,0,2*Math.PI,true,0);
	tongue.holes.push(opening);
	latchPlate(lid,tongue,rubbed,0,depth+0.0024);
	const button=new T.Mesh(new T.SphereGeometry(1,12,8),aged);
	button.position.set(0,height-0.012,0.0022);
	button.scale.set(0.0031,0.0021,0.0030);
	body.add(button);
	for (const side of [-1,1]) {
		const rivet=new T.Mesh(new T.SphereGeometry(1,8,5),rubbed);
		rivet.scale.set(0.0014,0.0014,0.00065);
		rivet.position.set(side*0.0102,height-0.014,0.0017);
		body.add(rivet);
	}
	const barrel=new T.Mesh(new T.CylinderGeometry(0.00165,0.00165,0.018,12),rubbed);
	barrel.rotation.z=Math.PI/2;
	barrel.position.set(0,0.0006,depth+0.0034);
	lid.add(barrel);
	for (const side of [-1, 1]) {
		part(lid, w.brass, side * 0.038, wall + 0.002, depth / 2, 0.012, 0.004, 0.019);
		part(body, w.brass, side * 0.082, height - 0.003, -depth, 0.025, 0.007, 0.005);
	}
	part(lid, hide, 0, wall + 0.006, depth / 2, 0.081, 0.004, 0.012);
	part(body, w.timber, 0, height * 0.42, -0.044, width - wall * 2, height * 0.75, 0.004);
	part(body, w.paper, -0.019, 0.017, -0.105, 0.219, 0.024, 0.105);
	part(body, w.cloth[1]!, -0.019, 0.031, -0.105, 0.215, 0.004, 0.101);
	const trayHeight = 0.029;
	part(body, w.cloth[1]!, 0, trayHeight / 2, -0.024, width - 0.012, trayHeight, 0.037);
	const pen = new T.Mesh(w.cylinder, w.dark);
	pen.rotation.z = Math.PI / 2;
	pen.scale.set(0.004, 0.137, 0.004);
	pen.position.set(0.031, trayHeight + 0.004, -0.026);
	body.add(pen);
	part(body, w.brass, -0.043, trayHeight + 0.003, -0.026, 0.015, 0.003, 0.006);

	const imprint = w.surface(600, 360, (c, width, height) => {
		c.fillStyle = '#ece2c9';
		c.fillRect(0, 0, width, height);
		c.textAlign = 'center';
		c.fillStyle = '#383026';
		c.font = 'italic 40px Georgia';
		c.fillText(profile.author, width / 2, height * 0.49, width * 0.87);
		c.font = '28px Georgia';
		c.fillText(profile.email || profile.host, width / 2, height * 0.7, width * 0.87);
	});
	const card = new T.Mesh(new T.PlaneGeometry(0.099, 0.0594), soundsLike(w.mat(0xffffff, { map: imprint.texture }), 'paper'));
	card.name = 'Visiting card in writing case';
	card.rotation.x = Math.PI / 2;
	card.position.set(0, -0.0007, depth * 0.55);
	lid.add(card);
	// Two diagonal corners retain the visiting card when the lid is raised.
	for (const side of [-1, 1]) {
		const strip = part(lid, hide, side * 0.045, -0.0014, depth * 0.55 + side * 0.024,
			0.019, 0.001, 0.003);
		strip.rotation.y = Math.PI / 4;
	}

	batchRigidParts(body);
	batchRigidParts(lid);
	let open = false;
	movableFitting(lid, targets, () => { open = !open; });
	return (dt: number) => {
		const angle = open ? -1.62 : 0;
		lid.rotation.x = T.MathUtils.damp(lid.rotation.x, angle, 11, dt);
		card.userData.writeLetter = !!profile.email && open && lid.rotation.x < -0.4;
	};
}
