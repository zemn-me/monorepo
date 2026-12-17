import { nearBankStools } from './coly-landscape.js';
import * as T from 'three';
import { branchWood, shootTip } from './branch-wood.js';

// Several uprights regrow from a cut hazel stool. Older poles fork out
// above the cut; younger, straighter rods fill the gaps between them.
function hazel(random: () => number, standard: boolean) {
	const wood = branchWood(3), blades: number[] = [], springBlades:number[]=[];
	function bud(root: T.Vector3, az: number) {
		const end = shootTip(root,az,0.055,0.043);
		wood.limb(root,end,0.006,0);
		for(const side of [-1,1]) {
			const angle=az+0.70*side, dx=Math.cos(angle), dz=Math.sin(angle);
			const size=0.95+0.14*Math.sin(3*angle+root.x);
			// Broad, ovate hazel leaves taper abruptly at the tip. Beside the
			// unfolded leaf, the younger leaf has a shorter petiole and blade.
			const rim=([[0.22,-0.36],[0.54,-0.42],[0.78,-0.26],[1,0],[0.74,0.31],[0.46,0.44],[0.20,0.31]] as const)
				.map(([t,w])=>new T.Vector3(end.x+size*(dx*t*0.165-dz*w*0.102),
					end.y+size*(0.069*Math.sin(t*2.3)+w*0.037),end.z+size*(dz*t*0.165+dx*w*0.102)));
			for(let j=0;j<rim.length-1;j++) for(const pt of [end,rim[j+1]!,rim[j]!]) {
				blades.push(pt.x,pt.y,pt.z);
				const spring=end.clone().lerp(pt,side>0 ? 0.50 : 0.70);
				springBlades.push(spring.x,spring.y,spring.z);
			}
		}
	}
	const stems = standard ? 2 : 3+Math.floor(random()*3);
	for (let i=0;i<stems;i++) {
		const az = 2*Math.PI*(i+random()*0.55)/stems;
		const base = new T.Vector3((random()-0.5)*0.24,-0.09,(random()-0.5)*0.24);
		const dominant = standard && i===0;
		const h = dominant ? 3.7 : 0.87+1.16*random();
		const lean = dominant ? 0.29 : 0.23+0.53*random();
		const knee = shootTip(base,az,lean*0.29,h*(dominant ? 0.34 : 0.27));
		const fork = shootTip(knee,az+0.21,lean*0.71,h*0.27);
		wood.limb(base,knee,dominant ? 0.084 : 0.037,dominant ? 0.065 : 0.029);
		wood.limb(knee,fork,dominant ? 0.065 : 0.029,dominant ? 0.040 : 0.019);
		const laterals = dominant ? 6 : 3;
		for (let j=0;j<laterals;j++) {
			const at = knee.clone().lerp(fork,(j+1)/laterals);
			const angle = az + j*2.4 + 0.56*random();
			const reach = (dominant ? 0.80 : 0.25)+0.53*random();
			const elbow = shootTip(at,angle,reach*0.63,h*(0.13+0.09*random()));
			const end = shootTip(elbow,angle+0.48*(random()-0.5),reach*0.37,h*(0.17+0.09*random()));
			wood.limb(at,elbow,dominant ? 0.036 : 0.018,0.013);
			wood.limb(elbow,end,0.013,0.0035);
			for (const side of [-1,1]) {
				const joint = elbow.clone().lerp(end,0.25+0.38*random());
				const twig = shootTip(joint,angle+side,0.18+0.22*random(),0.20+0.25*random());
				wood.limb(joint,twig,0.009,0.002);
				bud(twig,angle+side);
			}
			bud(end,angle);
		}
	}
	const leaves = new T.BufferGeometry();
	const position = new T.Float32BufferAttribute(blades,3);
	leaves.setAttribute('position',position);
	leaves.computeVertexNormals();
	// Spring blades lie inside the mature canopy. Keep its full bounds for window culling.
	leaves.computeBoundingBox();
	leaves.computeBoundingSphere();
	return {wood:wood.geometry(), leaves, position, mature:position.array.slice(), spring:new Float32Array(springBlades)};
}

export function fieldHedges(garden: T.Group, height: (x: number,z: number) => number,
	random: () => number) {
	const variants = Array.from({length:8},(_,i)=>({shape:hazel(random,i>=6),cells:new Map<string,T.Matrix4[]>()}));
	const pose = new T.Object3D();
	const bark = new T.MeshLambertMaterial({color:0x796952});
	const leaf = new T.MeshLambertMaterial({color:0x72804c,side:T.DoubleSide});
	for (const {x,z,size:meanHeight} of nearBankStools()) {
		pose.position.set(x,height(x,z),z);
		pose.rotation.set(0,Math.PI*2*random(),0);
		const scale=0.74+0.43*random()+0.19*Math.sin(x*0.31+z);
		const breadth=scale*(0.80+0.58*random())*meanHeight;
		pose.scale.set(breadth,meanHeight*scale,breadth*(0.84+0.30*random()));
		pose.updateMatrix();
		const standard = random()<0.16;
		const variant = standard ? 6+Math.floor(2*random()) : Math.floor(6*random());
		const {cells}=variants[variant]!;
		// Group a short length of bank at a similar distance and bearing
		// from the casements. Each sector spans roughly twenty metres of arc.
		const ring = Math.round(Math.hypot(x,z)/20);
		const sectors = Math.max(1,Math.round(2*Math.PI*ring));
		const bearing = Math.atan2(x,-z)/(2*Math.PI);
		const sector = T.MathUtils.euclideanModulo(Math.round(bearing*sectors),sectors);
		const cell = ring+','+sector;
		const poses=cells.get(cell)??[];
		poses.push(pose.matrix.clone()); cells.set(cell,poses);
	}
	const summer:T.InstancedMesh[]=[];
	for (const {shape,cells} of variants) for (const poses of cells.values()) {
		for (const foliage of [false,true]) {
			const shrub=new T.InstancedMesh(foliage?shape.leaves:shape.wood,foliage?leaf:bark,poses.length);
			shrub.name=foliage?'Hazel foliage':'Coppiced hazel';
			poses.forEach((matrix,i)=>shrub.setMatrixAt(i,matrix));
			shrub.receiveShadow=true;
			garden.add(shrub);
			if(foliage) summer.push(shrub);
		}
	}
	const green=new T.Color(0x66804b), springTint=new T.Color(0xa3af65), autumnTint=new T.Color(0x947040);
	let previousSpring=-1,previousWinter=-1,previousAutumn=-1;
	return (w:{spring:number;winter:number;autumn:number})=>{
		if(previousSpring===w.spring && previousWinter===w.winter && previousAutumn===w.autumn) return;
		const springFraction=w.autumn<1 ? w.spring/(1-w.autumn) : 0;
		leaf.color.lerpColors(green,springTint,springFraction).lerp(autumnTint,w.autumn);
		if(previousSpring!==w.spring || previousWinter!==w.winter) {
			for(const {shape} of variants) {
				// Each triangle starts at the bud. Mix its offsets from that
				// junction, so every intermediate blade remains attached.
				for(let i=0;i<shape.mature.length;i+=9) for(let j=3;j<9;j++) {
					const base=shape.mature[i+j%3]!;
					shape.position.array[i+j]=base+(shape.mature[i+j]!-base)*(1-w.winter)
						+(shape.spring[i+j]!-shape.mature[i+j]!)*w.spring;
				}
				shape.position.needsUpdate=true;
			}
			for(const foliage of summer) foliage.visible=w.winter<1;
		}
		previousSpring=w.spring; previousWinter=w.winter; previousAutumn=w.autumn;
	};
}
