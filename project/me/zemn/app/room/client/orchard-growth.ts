import { seededRandom } from '#root/ts/math/random/seeded.js';
import { branchWood, shootTip } from './branch-wood.js';
import * as T from 'three';

const orchardLimbTaper = 0.76;

const vertical = new T.Vector3(0, 1, 0);
const direction = new T.Vector3(), cylinderPose = new T.Object3D();

// Place a unit cylinder between the two ends of a fence rail or training wire.
export function orchardSpan(a: T.Vector3, b: T.Vector3, radius: number) {
	direction.subVectors(b, a);
	cylinderPose.position.copy(a).lerp(b, 0.5);
	cylinderPose.scale.set(radius, direction.length(), radius);
	cylinderPose.quaternion.setFromUnitVectors(vertical, direction.normalize());
	cylinderPose.updateMatrix();
	return cylinderPose.matrix.clone();
}

// Annual extension bends towards the light. Short axillary shoots
// break along it; they do not all fork at the end of the previous year.
export function lastYearsWood(wood:ReturnType<typeof branchWood>, start:T.Vector3,
	bearing:T.Vector3, radius:number, random:()=>number) {
	const azimuth = Math.atan2(bearing.z,bearing.x);
	const length = 0.24 + 0.54*random();
	const bend = bearing.clone().applyAxisAngle(vertical,(random()-0.5)*0.82);
	bend.y += 0.16+0.32*random();
	const elbow = start.clone().addScaledVector(bend.normalize(),length*0.48);
	const endDirection = bend.clone().applyAxisAngle(vertical,(random()-0.5)*0.65);
	endDirection.y += 0.2;
	const tip = elbow.clone().addScaledVector(endDirection.normalize(),length*0.52);
	wood.limb(start,elbow,radius,radius*0.56);
	wood.limb(elbow,tip,radius*0.56,Math.min(0.0018,radius*0.18));
	const shoots = Math.floor(random()*3);
	for (let j=0;j<shoots;j++) {
		const at=start.clone().lerp(elbow,0.22+0.67*random());
		const angle=azimuth+(j?1:-1)*(0.55+1.04*random());
		const reach=length*(0.16+0.32*random());
		const baseRadius=radius*(0.23+0.16*random());
		const joint=shootTip(at,angle,reach*0.53,reach*(0.18+0.31*random()));
		const out=shootTip(joint,angle+(random()-0.5)*0.75,reach*0.47,reach*(0.41+0.5*random()));
		wood.limb(at,joint,baseRadius,baseRadius*0.58);
		wood.limb(joint,out,baseRadius*0.58,Math.min(0.0014,baseRadius*0.20));
	}
	return {elbow,tip};
}

// Seven alternate leaves open along the current shoot. The folded oval
// blades have a petiole, a broad shoulder and a narrow, slightly hanging tip.
// https://www.rhs.org.uk/fruit/apples/identifying-fruit-buds
export function fruitShootLeaves() {
	const positions:number[]=[], colours:number[]=[], indices:number[]=[];
	const olive=new T.Color(0x829248), green=new T.Color(0x677e39);
	const stalk=new T.Color(0x728046);
	for(let j=0;j<3;j++) {
		const angle=j*2*Math.PI/3, x=Math.cos(angle), z=Math.sin(angle);
		positions.push(0.004*x,0,0.004*z,0.0014*x,0.86,0.0014*z);
		colours.push(stalk.r,stalk.g,stalk.b,stalk.r,stalk.g,stalk.b);
		const a=2*j, b=2*((j+1)%3);
		indices.push(a,a+1,b,b,a+1,b+1);
	}
	for (let j=0;j<7;j++) {
		const angle=j*2.4+0.31*Math.sin(j), x=Math.cos(angle), z=Math.sin(angle);
		const h=j*0.14, reach=0.16+0.045*Math.sin(j*1.8), width=0.052+0.013*Math.cos(j);
		const colour=olive.clone().lerp(green,(1+Math.sin(j*3.3))/2);
		const first=positions.length/3;
		// Shoot instances are about 30 cm high; the petiole and midrib
		// climb away from the shoot before the margins turn down.
		for(const [r,w,y] of [[0,0,0],[0.39,-0.87,0.10],[0.72,-1,0.14],
			[1,0,0.12],[0.72,1,0.12],[0.39,0.87,0.09],[0.55,0,0.22]] as const) {
			positions.push(x*r*reach-z*w*width,h+y,z*r*reach+x*w*width);
			colours.push(colour.r,colour.g,colour.b);
		}
		for(let k=0;k<6;k++) indices.push(first+6,first+(k+1)%6,first+k);
	}
	const geometry=new T.BufferGeometry();
	geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
	geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
	geometry.setIndex(indices);
	geometry.computeVertexNormals();
	return geometry;
}

interface Shoot {
	point: T.Vector3;
	bearing: T.Vector3;
	parent: number;
	demand: number;
	children: number;
	extension: number;
}

// Runions, Lane & Prusinkiewicz (2007): shoots compete for the unoccupied
// space in a crown. Keep each sample’s nearest growing point between passes.
export function growFruitTree(root: T.Vector3, lean: T.Vector3, trunkHeight: number, girth: number,
	pear: boolean, random: () => number, wood: ReturnType<typeof branchWood>, buds: T.Matrix4[], closeView:boolean) {
	const firstBud=buds.length;
	const up = new T.Vector3(0,1,0), pose = new T.Object3D();
	function shoot(point: T.Vector3, bearing: T.Vector3, parent: number): Shoot {
		return {point,bearing,parent,demand:0,children:0,extension:0};
	}
	const foot = root.clone().addScaledVector(lean,-0.18);
	const shoulder = root.clone().addScaledVector(lean,trunkHeight);
	const nodes = [shoot(foot,lean,-1),shoot(shoulder,lean,0)];
	// Formative pruning leaves several outward laterals around an open
	// centre. Old fruiting arms spread under the crop; young replacements
	// and upright pears have a narrower crown.
	const maturity = T.MathUtils.clamp((girth - 0.045)/0.16, 0, 1);
	const width = (pear ? 0.82 : 1.04) + (pear ? 1.13 : 2.10)*maturity;
	const crownHeight = (pear ? 2.20 : 0.85) + (pear ? 1.62 : 1.16)*maturity + random()*0.62;
	const step = 0.17 + random()*0.065, kill = (step*1.45)**2;
	const aspect = 0.61 + random()*0.52, leanX = random()-0.5, leanZ = random()-0.5;
	const arms = 3 + Math.floor(random()*3), azimuth = random()*Math.PI*2;
	const distance = Math.hypot(root.x, root.z);
	const scaffoldSteps = distance < 35 ? 7 : 4;
	// A pyramid pear retains its central leader. Successive laterals are
	// subordinate to it, spreading lower down and rising near the top.
	const leader = [1];
	if (pear) {
		for (let j=1;j<=arms;j++) {
			const level=j/arms;
			const point=shoulder.clone().addScaledVector(lean,crownHeight*level);
			point.x+=0.12*Math.sin(level*3+azimuth)*level;
			const parent=leader[j-1]!, bearing=point.clone().sub(nodes[parent]!.point).normalize();
			nodes[parent]!.children++;
			nodes.push(shoot(point,bearing,parent));
			leader.push(nodes.length-1);
		}
	}
	const collars = new Set<number>();
	const lobes = Array.from({length:arms},(_,j)=>{
		const angle = azimuth + (j+random()*0.48)*Math.PI*2/arms;
		const spread = width * (0.56+random()*0.54) * (pear ? 1.40-0.85*j/arms : 1);
		const rise = crownHeight*(0.35+random()*0.49)*(pear ? 0.53 : 1);
		let parent = pear ? leader[j]! : 1;
		if (!pear && j) {
			const lower = foot.clone().lerp(shoulder,0.52+0.45*random());
			lower.x += (random()-0.5)*girth*0.45;
			const direction = lower.clone().sub(foot).normalize();
			nodes.push(shoot(lower,direction,0));
			parent = nodes.length-1;
			collars.add(parent);
		}
		const fork = nodes[parent]!.point;
		for (let k=1;k<=scaffoldSteps;k++) {
			const t = k/scaffoldSteps, a = angle + 0.41*Math.sin(t*2.8+j) + 0.08*Math.sin(t*6.3+j);
			const point = fork.clone().add(new T.Vector3(
				Math.cos(a)*spread*t, rise*(t+0.30*Math.sin(Math.PI*t)+0.065*Math.sin(2*Math.PI*t)), Math.sin(a)*spread*t*aspect));
			const bearing = point.clone().sub(nodes[parent]!.point).normalize();
			nodes[parent]!.children++;
			nodes.push(shoot(point,bearing,parent));
			parent = nodes.length-1;
		}
		return nodes[parent]!.point.clone().sub(shoulder);
	});
	const scaffoldCount = nodes.length;
	const targets = [];
	const count = distance < 24 ? 196 : distance < 38 ? 88 : distance < 50 ? 46 : 30;
	for(let j=0;j<count;j++) {
		const lobe=lobes[j%lobes.length]!, a=random()*Math.PI*2, h=random()*2-1, r=Math.cbrt(random());
		const ring=Math.sqrt(1-h*h)*r;
		const x=lobe.x+Math.cos(a)*width*0.65*ring, z=lobe.z+Math.sin(a)*width*0.65*aspect*ring;
		const y=lobe.y+crownHeight*0.56*r*h;
		targets.push({point:new T.Vector3(shoulder.x+x+leanX*y,shoulder.y+y,shoulder.z+z+leanZ*y),
			nearest:1, distance:Infinity, satisfied:false});
	}
	let fresh = 1;
	const towards=new T.Vector3();
	for(let pass=0;pass<46;pass++){
		const next=nodes.length, votes=new Map<number,T.Vector3>();
		for(const sample of targets) {
			if(sample.satisfied) continue;
			for(let i=fresh;i<next;i++) {
				const dist=nodes[i]!.point.distanceToSquared(sample.point);
				if(dist<sample.distance){sample.distance=dist; sample.nearest=i;}
			}
			if(sample.distance<kill){sample.satisfied=true; continue;}
			if(sample.distance>1.7**2) continue;
			const start=nodes[sample.nearest]!;
			const vote=votes.get(sample.nearest) ?? new T.Vector3();
			vote.add(towards.subVectors(sample.point,start.point).normalize());
			votes.set(sample.nearest,vote);
		}
		if(!votes.size) break;
		fresh=next;
		for(const [i,vote] of votes) {
			const start=nodes[i]!;
			if(vote.lengthSq()<0.000001) continue;
			const dir=vote.normalize().addScaledVector(start.bearing,0.32);
			dir.x += (random()-0.5)*0.15; dir.z += (random()-0.5)*0.15;
			dir.y += pear?0.10:0.035; dir.normalize();
			const point=start.point.clone().addScaledVector(dir,step*(0.88+0.24*random()));
			nodes.push(shoot(point,dir,i));
			start.children++;
		}
	}
	for(let i=nodes.length-1;i>0;i--){
		const node=nodes[i]!;
		node.demand+=node.children?0.12:1;
		const parent=nodes[node.parent]!;
		parent.demand+=node.demand;
		parent.extension=Math.max(parent.extension,node.extension+node.point.distanceTo(parent.point));
	}
	// These rows are seen from the house. At the far end a fruiting spur
	// represents a cluster of fine shoots. Give its wood a continuous
	// projected contour, down to the terminal taper, for multisampling.
	const spurWidth = Math.min(girth * 0.52, 0.007 + distance * 0.00085);
	const terminalWidth = spurWidth * 0.48;
	function limb(a:T.Vector3,b:T.Vector3,radius:number,tip=radius*orchardLimbTaper) {
		wood.limb(a,b,radius,tip);
	}
	function rosette(p:T.Vector3,dir:T.Vector3) {
		pose.position.copy(p); pose.quaternion.setFromUnitVectors(up,dir);
		pose.rotateY(6.28*random()); const length=0.28+random()*0.17;
		pose.position.addScaledVector(dir,-0.19*length);
		pose.scale.set(0.92,length,0.92);
		pose.updateMatrix(); buds.push(pose.matrix.clone());
	}
	for(let i=1;i<nodes.length;i++) {
		if (collars.has(i)) continue;  // The trunk already contains this attachment point.
		const node=nodes[i]!, parent=nodes[node.parent]!;
		// A sparse distant crown can send all its growth through one
		// leader. Limit its calibre by the wood still beyond this fork:
		// even that leader must narrow into its last year's shoot.
		const pipeRadius = girth*Math.pow(node.demand/nodes[0]!.demand,0.51);
		const radius = i===1 ? girth : Math.max(spurWidth,Math.min(pipeRadius,spurWidth+node.extension*0.085));
		limb(parent.point,node.point,radius);
		// Leave a two-year lateral on the outer scaffold. Sparse growth
		// samples in the far rows otherwise strip old arms back to poles.
		if (i>1 && i<scaffoldCount && node.children<2 && i%2===0) {
			const outward=node.bearing.clone().applyAxisAngle(up,(i%4===0 ? 1 : -1)*0.83);
			outward.y=0.43+0.21*Math.cos(i);
			outward.normalize();
			const at=node.point.clone().addScaledVector(outward,0.30+0.29*maturity);
			// Group fine twigs at long range, keeping the fork thick
			// enough to carry even the smallest visible daughter shoot.
			const lateral = Math.min(radius*0.68, Math.max(0.029, terminalWidth/orchardLimbTaper));
			const daughter = Math.min(spurWidth*0.72, lateral*orchardLimbTaper);
			limb(node.point,at,lateral);
			for (const direction of [-0.48,0.54]) {
				const next=outward.clone().applyAxisAngle(up,direction);
				next.y+=0.34;
				const {tip}=lastYearsWood(wood,at,next,daughter,random);
				pose.quaternion.setFromUnitVectors(up, next.normalize());
				pose.position.copy(tip);
				pose.scale.set(0.78,0.28,0.78);
				pose.updateMatrix(); buds.push(pose.matrix.clone());
			}
		}
		if(node.demand>5.5) continue;
		rosette(node.point,node.bearing);
		if (!node.children) {
			const {elbow,tip}=lastYearsWood(wood,node.point,node.bearing,Math.min(radius*orchardLimbTaper,spurWidth*0.69),random);
			if(closeView) {
				// Leaves open along this year's extension, beyond the old spur.
				const shoot=buds[buds.length-1]!;
				pose.position.copy(elbow);
				pose.quaternion.setFromUnitVectors(up,tip.clone().sub(elbow).normalize());
				pose.scale.set(0.91,elbow.distanceTo(tip),0.91);
				pose.updateMatrix(); shoot.copy(pose.matrix);
			}
		}
		// Alternate shorter laterals with the last season’s upright extension.
		for(let j=0;j<(distance > 38 ? 0 : node.children ? 1 : 2);j++){
			const a=random()*2*Math.PI, dir=new T.Vector3(Math.cos(a),0.4+random()*0.9,Math.sin(a))
				.addScaledVector(node.bearing,0.55).normalize();
			const end=node.point.clone().addScaledVector(dir,0.08+random()*0.19);
			limb(node.point,end,spurWidth*(0.51+0.22*random()),0.002); rosette(end,dir);
		}
	}
	if (closeView) {
		// Pair extension wood with its leaves on each side of the scaffold.
		const twigRandom=seededRandom(1+Math.round(distance*1000)), sprays:T.Matrix4[]=[];
		function leafyShoot(start:T.Vector3, end:T.Vector3) {
			const axis=end.clone().sub(start);
			pose.position.copy(start);
			pose.quaternion.setFromUnitVectors(up,axis.clone().normalize());
			pose.rotateY(twigRandom()*2*Math.PI);
			pose.scale.set(0.96,Math.min(0.44,axis.length()),0.96);
			pose.updateMatrix(); sprays.push(pose.matrix.clone());
		}
		function bearingWood(start:T.Vector3,angle:number,reach:number,rise:number,radius:number) {
			const side=new T.Vector3(Math.cos(angle),rise,Math.sin(angle)).normalize();
			const bend=start.clone().addScaledVector(side,reach);
			wood.limb(start,bend,radius,radius*0.59);
			leafyShoot(start,bend);
			for(const yaw of [-0.65,0.43]) {
				const direction=side.clone().applyAxisAngle(up,yaw);
				direction.y+=0.36;
				const {elbow,tip}=lastYearsWood(wood,bend,direction.normalize(),radius*0.56,twigRandom);
				leafyShoot(bend,elbow);
				leafyShoot(elbow,tip);
			}
		}
		for(let i=2;i<scaffoldCount;i++) {
			if(collars.has(i)) continue;
			const node=nodes[i]!, parent=nodes[node.parent]!;
			const start=node.point.clone().lerp(parent.point,0.25+0.42*twigRandom());
			const angle=Math.atan2(node.bearing.z,node.bearing.x)+(i%2?1:-1)*(0.8+twigRandom());
			const reach=(0.33+0.42*twigRandom())*(0.7+0.65*maturity);
			bearingWood(start,angle,reach,0.1+0.65*twigRandom(),Math.min(0.031,girth*0.20));
		}
		// Lower fruiting limbs of a pyramid pear spread under the crop.
		// A younger lateral grows between tiers on the other side of the leader.
		for(let j=1;j<leader.length;j++) {
			const level=j/arms, lobe=lobes[j-1]!;
			const angle=Math.atan2(lobe.z,lobe.x)+2.65+0.53*twigRandom();
			const start=nodes[leader[j]!]!.point.clone().lerp(nodes[leader[j-1]!]!.point,0.38);
			const reach=width*(1.58-0.66*level), height=0.48+level*0.48;
			let prev=start;
			for(let k=1;k<=4;k++) {
				const t=k/4, yaw=angle+0.22*Math.sin(2.9*t+j);
				const at=shootTip(start,yaw,reach*t,height*(t+0.18*Math.sin(t*Math.PI)));
				const radius=girth*(0.49-0.34*(k-1)/4);
				wood.limb(prev,at,radius,radius*0.71);
				for(const sign of [-1,1]) {
					bearingWood(at,yaw+sign*(0.41+0.67*twigRandom()),0.31+0.35*twigRandom(),
						0.4+0.66*twigRandom(),radius*0.49);
				}
				prev=at;
			}
		}
		// Thin the outermost rosettes evenly to furnish these younger
		// branches without changing leaf count or planting the next row anew.
		const available=buds.length-firstBud, relocated=Math.min(sprays.length,Math.floor(available*0.51));
		for(let j=0;j<relocated;j++) {
			buds[firstBud+Math.floor(j*available/relocated)]=sprays[Math.floor(j*sprays.length/relocated)]!;
		}
	}
	// A real fork in the crown, retained even when the leaves fall.
	return nodes.reduce((a,b) => b.children > 1 && b.point.y > a.point.y ? b : a).point;
}

// Pears trained on wires carry short fruiting spurs along the older arms.
// Keep the permanent timber visible even after the leaves have fallen.
export function growEspalier(root: T.Vector3, along: T.Vector3, tiers: number, phase: number,
	wood: ReturnType<typeof branchWood>, buds: T.Matrix4[]) {
	const up=new T.Vector3(0,1,0), face=new T.Vector3(-along.z,0,along.x), pose=new T.Object3D();
	const point=(x: number,y: number,z=0) => root.clone().addScaledVector(along,x).addScaledVector(face,z).addScaledVector(up,y);
	function limb(a: T.Vector3,b: T.Vector3,radius: number) {
		wood.limb(a,b,radius,radius*orchardLimbTaper);
	}
	let leader=point(0,-0.08);
	for (let tier=0;tier<tiers;tier++) {
		const height=0.68+tier*0.53, offset=0.035*Math.sin(phase+tier);
		const fork=point(offset,height-0.17);
		limb(leader,fork,0.057-0.010*tier);
		leader=fork;
		for (const side of [-1,1]) {
			const length=1.58-0.15*tier+0.13*Math.cos(phase+side+tier);
			let arm=fork;
			for (let j=1;j<=8;j++) {
				const t=j/8;
				const at=point(offset+side*length*t,height-0.17*Math.exp(-t*7)+0.052*Math.sin(t*5+phase),0.025*Math.sin(j));
				limb(arm,at,0.030*(1-t)+0.008);
				arm=at;
				const shoot=point(offset+side*(length*t+0.085),height+0.095+0.10*Math.sin(3*j+phase),0.12*Math.sin(3.7*j+side));
				limb(at,shoot,0.010);
				pose.position.copy(shoot); pose.scale.set(0.74,0.29,0.74);
				pose.rotation.set(0.15*Math.cos(j),j*2.4,0.2*Math.sin(j));
				pose.updateMatrix(); buds.push(pose.matrix.clone());
			}
		}
	}
	limb(leader,point(0.1,0.82+(tiers-1)*0.53),0.018);
}
