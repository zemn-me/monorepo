import * as T from 'three';
import { prepareAlongside } from './prepare-view.js';
import { passingHours, passingMinute } from './railway-timetable.js';
import { batchRigidParts } from './rigid-parts.js';

import { driverCircumference, driverRadius, passDuration, railHeight, railwayScale, railPosition,
	trackX, trainDistance, trainTime } from './train-motion.js';

export function trainSeconds(hour: number, minute: number, ms: number, stillArriving?: (seconds: number) => boolean) {
	if (!passingHours.some(scheduled => scheduled === hour) || minute < passingMinute || minute > passingMinute + 1) return undefined;
	const seconds = (minute - passingMinute) * 60 + (ms % 60000) / 1000;
	return seconds < passDuration || stillArriving?.(seconds) ? seconds : undefined;
}

export function buildRailway(garden: T.Group, ground: (x: number, z: number) => number) {
	const bed: number[] = [], faces: number[] = [], colours: number[] = [];
	const ballastTint = new T.Color(0x71695a), ironTint = new T.Color(0x393831);
	const crossSection = [-0.55,-0.26,-0.12,-0.11,-0.09,-0.08,0.08,0.09,0.11,0.12,0.26,0.55];
	for (let z = -26; z <= 34; z++) {
		const x = trackX(z), base = bed.length / 3;
		for (const offset of crossSection) {
			const side = x + offset;
			const rail = Math.abs(offset) >= 0.09 && Math.abs(offset) <= 0.11;
			bed.push(side, Math.abs(offset) > 0.3 ? Math.min(railHeight-0.07,ground(side,z)-0.025) : railHeight + (rail ? 0.012 : 0), z);
			const tone = rail ? ironTint : ballastTint;
			colours.push(tone.r,tone.g,tone.b);
		}
		if (base) for (let i = base; i < base+crossSection.length-1; i++) {
			const previous = i-crossSection.length;
			faces.push(previous,i,previous+1,previous+1,i,i+1);
		}
	}
	const formation = new T.BufferGeometry();
	formation.setAttribute('position',new T.Float32BufferAttribute(bed,3));
	formation.setAttribute('color',new T.Float32BufferAttribute(colours,3));
	formation.setIndex(faces);
	formation.computeVertexNormals();
	const ballast = new T.Mesh(formation,new T.MeshLambertMaterial({vertexColors:true}));
	ballast.name = 'West valley railway embankment';
	garden.add(ballast);

	const train = new T.Group(), locomotive = new T.Group();
	train.name = 'Valley passenger train';
	locomotive.name = 'Steam locomotive';
	train.add(locomotive);
	garden.add(train);
	prepareAlongside(ballast,train);
	const iron = new T.MeshLambertMaterial({color:0x36352e});
	const paint = new T.MeshLambertMaterial({color:0x354637});
	const carriage = new T.MeshLambertMaterial({color:0x755047});
	const glass = new T.MeshLambertMaterial({color:0xa19b80});
	const cube = new T.BoxGeometry(1,1,1);
	function box(parent: T.Group, material: T.Material, y: number, z: number, width: number, height: number, length: number) {
		const mesh = new T.Mesh(cube,material);
		mesh.position.set(0,y,z);
		mesh.scale.set(width,height,length);
		parent.add(mesh);
	}
	function round(radius: number, height: number, y: number, z: number, longitudinal = false) {
		const mesh = new T.Mesh(new T.CylinderGeometry(radius,radius,height,10),iron);
		mesh.position.set(0,y,z);
		if (longitudinal) mesh.rotation.x = Math.PI/2;
		locomotive.add(mesh);
	}
	box(locomotive,iron,1.18,0,2.48,0.56,8.2);
	const driver = new T.CylinderGeometry(driverRadius,driverRadius,2.36,12);
	for (const z of [-2.1,-0.4,1.3]) {
		const wheelset = new T.Mesh(driver,iron);
		wheelset.rotation.z = Math.PI/2;
		wheelset.position.set(0,driverRadius,z);
		locomotive.add(wheelset);
	}
	round(0.91,5.5,2.25,0.9,true);
	round(0.30,0.87,3.45,2.9);
	round(0.46,0.54,3.17,0.3);
	box(locomotive,paint,2.2,-2.9,2.54,1.8,1.9);
	box(locomotive,iron,3.49,-2.9,2.85,0.22,2.16);
	const tender = new T.Group();
	box(tender,iron,0.72,0,2.40,1.12,5.3);
	box(tender,paint,1.97,0,2.60,1.55,5.1);
	const coach = new T.Group();
	box(coach,iron,0.77,0,2.47,1.12,15.6);
	box(coach,carriage,1.78,0,2.63,1.30,15.6);
	box(coach,glass,2.72,0,2.60,0.77,15.5);
	for (let z=-7.5; z<=7.5; z+=1.5) box(coach,carriage,2.72,z,2.64,0.8,0.22);
	box(coach,iron,3.28,0,2.81,0.42,15.9);
	train.add(tender,coach);
	const vehicles = [[locomotive,0],[tender,7.25],[coach,18.5]] as const;
	for (const [body] of vehicles) {
		batchRigidParts(body);
		body.scale.setScalar(railwayScale);
	}
	const vapour = new T.MeshLambertMaterial({color:0xd2cdc1,transparent:true,opacity:0.31,depthWrite:false});
	const cloud = new T.IcosahedronGeometry(1,1);
	const plume = Array.from({length:8},() => {
		const puff = new T.Mesh(cloud,vapour);
		train.add(puff);
		return puff;
	});
	// Three normally updates descendants of invisible groups every frame.
	const updateMatrixWorld = train.updateMatrixWorld.bind(train);
	train.updateMatrixWorld = force => { if (train.visible) updateMatrixWorld(force); };
	train.visible=false;
	return function advance(seconds: number | undefined) {
		train.visible = seconds !== undefined && seconds < passDuration;
		if (seconds === undefined || !train.visible) return;
		const distance = trainDistance(seconds);
		for (const [body,behind] of vehicles) {
			const {x,z,heading} = railPosition(distance-behind);
			body.visible = z > -26 && z < 34;
			body.position.set(x,railHeight+0.012,z);
			body.rotation.y = heading;
		}
		for (const [i,puff] of plume.entries()) {
			// The visible condensate merges each pair of cylinder exhausts.
			const spacing = driverCircumference/2;
			const born = (Math.floor(distance/spacing)-i)*spacing;
			const age = seconds-trainTime(born);
			const {x,z} = railPosition(born+2.9);
			puff.visible = age < 3.36 && z > -24 && z < 32;
			if (!puff.visible) continue;
			puff.position.set(x-age*0.13,railHeight+0.54+age*0.46,z);
			const radius = (0.072+age*0.13)*Math.min(1,(3.36-age)/0.7);
			puff.scale.set(radius*1.25,radius*0.84,radius*1.38);
		}
	};
}
