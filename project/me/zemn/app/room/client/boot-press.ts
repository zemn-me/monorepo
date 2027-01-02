import * as T from 'three';
import { foldedTowel, towelling } from './house-textiles.js';
import { oakLeafMass } from './door-mechanics.js';
import { hingePanel } from './house-door.js';
import { batchRigidParts } from './rigid-parts.js';

type Finishes = Record<'oak'|'joinery'|'edge'|'timber'|'brass',T.Material>;

// Local front faces -Z. The static pieces join the stair bake and each
// moving leaf carries its own rose, spindle and knob.
export function bootPress(width:number,{oak,joinery,edge,timber,brass}:Finishes,box:T.BoxGeometry,knob:T.BufferGeometry) {
	const press=new T.Group();
	function block(parent:T.Group,mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number) {
		const mesh=new T.Mesh(box,mat);
		mesh.position.set(x,y,z);
		mesh.scale.set(w,h,d);
		parent.add(mesh);
		return mesh;
	}
	// Fixed headboard carries the wall bracket above both swinging leaves.
	block(press,oak,0,2.225,.029,width,.212,.058);
	block(press,joinery,0,1.054,.64,width,2.108,.045);
	for(const y of [.083,.91,1.57]) block(press,oak,0,y,.328,width-.117,.04,.558);
	for(const side of [-1,1]) {
		const leaf=new T.Group();
		leaf.name='Under-stair press';
		leaf.position.x=side*.485;
		const leafWidth=.483;
		const x=-side*.242;
		// The stiles run the height of the leaf. Short rails meet them
		// across the grain, framing two floating panels.
		const fieldWidth=.367,stile=(leafWidth-fieldWidth)/2;
		for(const hand of [-1,1])
			block(leaf,oak,x+hand*(leafWidth-stile)/2,1.06,.009,stile,2.06,.047);
		for(const [bottom,top] of [[.03,.085],[.955,1.105],[1.975,2.09]] as const)
			block(leaf,oak,x,(bottom+top)/2,.009,fieldWidth,top-bottom,.047);
		for(const y of [.52,1.54]) {
			block(leaf,oak,x,y,-.017,.367,.87,.022);
			for(const hand of [-1,1]) for(const [offset,depth,mat] of [[0,.033,edge],[.022,.022,timber]] as const) {
				block(leaf,mat,x+hand*(.172-offset),y,-depth,.022,.89-offset*2,.028);
				block(leaf,mat,x,y+hand*(.435-offset),-depth,.321-2*offset,.021,.028);
			}
		}
		const pull=new T.Mesh(knob,brass);
		pull.scale.setScalar(.59);
		pull.rotation.y=Math.PI;
		pull.position.set(-side*.421,1.025,-.015);
		leaf.add(pull);
		batchRigidParts(leaf);
		hingePanel(leaf,-side*1.52,{width:leafWidth,mass:oakLeafMass(leafWidth,2.06,.047),pivotHeight:1.06,material:'timber'});
		press.add(leaf);
	}

	const finish=(color:number,roughness:number)=>new T.MeshStandardMaterial({color,roughness});
	const hide=finish(0x573628,.47),sole=finish(0x352b25,.82),welt=finish(0x745139,.66);
	// Horizontal sections follow the heel, instep and shaft. The top rolls
	// over into a dark recessed opening so each boot reads as hollow.
	const rings:readonly [number,number,number,number][]=[[0,.052,.145,0],[.019,.053,.145,0],[.039,.051,.143,0],
		[.064,.049,.135,.008],[.070,.047,.128,.012],[.076,.049,.127,.013],
		[.084,.046,.113,.023],[.088,.047,.112,.026],[.096,.046,.095,.038],[.134,.044,.057,.073],
		[.21,.047,.055,.073],[.213,.042,.050,.073],[.17,.039,.046,.073]];
	const segments=24,positions:number[]=[],indices:number[]=[];
	const upper=new T.BufferGeometry();
	for(const [row,[y,rx,rz,shift]] of rings.entries()) {
		for(let i=0;i<segments;i++) {
			const a=i*2*Math.PI/segments;
			positions.push(rx*Math.cos(a)*(1-.13*Math.sin(a)),y,shift+rz*Math.sin(a));
			if(row===0) continue;
			const k=row*segments+i,n=row*segments+(i+1)%segments;
			indices.push(k-segments,k,n,n,n-segments,k-segments);
		}
		if(row>0) upper.addGroup((row-1)*segments*6,segments*6,row===1 || row===rings.length-1 ? 1 : row===2 || row===rings.length-2 ? 2 : 0);
	}
	upper.setAttribute('position',new T.Float32BufferAttribute(positions,3));
	upper.setIndex(indices);
	upper.computeVertexNormals();
	const eyeletRing=new T.TorusGeometry(.0028,.0008,5,10);
	const lace=new T.CylinderGeometry(.0018,.0018,1,6);
	for(const side of [-1,1]) {
		const boot=new T.Group();
		boot.position.set(-.16+side*.069,.103,.30+side*.024);
		boot.rotation.y=side*.12;
		boot.add(new T.Mesh(upper,[hide,sole,welt]));
		for(let i=0;i<4;i++) for(const hand of [-1,1]) {
			const a=new T.Vector3(hand*.022,.132+i*.017,.020);
			const b=new T.Vector3(-hand*.022,a.y+.015,.020);
			const eyelet=new T.Mesh(eyeletRing,brass);
			eyelet.position.copy(a);
			boot.add(eyelet);
			const cord=new T.Mesh(lace,sole);
			cord.position.addVectors(a,b).multiplyScalar(.5);
			cord.scale.y=a.distanceTo(b);
			cord.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),b.sub(a).normalize());
			boot.add(cord);
		}
		boot.updateMatrix();
		for(const part of [...boot.children]) {
			part.applyMatrix4(boot.matrix);
			press.add(part);
		}
	}
	// The fork and cross foot follow the board jack in the Greenwich collection (object 63282).
	// Killerton NT 922027 documents birch jack use around 1900.
	const birch=finish(0xbc9166,.54);
	const fork=new T.Shape();
	fork.moveTo(-.041,-.16); fork.lineTo(.041,-.16); fork.lineTo(.078,.16);
	fork.lineTo(.053,.16); fork.quadraticCurveTo(0,-.002,-.053,.16);
	fork.lineTo(-.078,.16); fork.closePath();
	const jack=new T.Mesh(new T.ExtrudeGeometry(fork,{depth:.016,bevelEnabled:false}),birch);
	const pitch=.24, rearHeight=.103+.16*Math.sin(pitch);
	// Repeated heel contact burnishes the inside of the fork.
	const grain:number[]=[];
	const face=jack.geometry.getAttribute('position');
	for(let i=0;i<face.count;i++) {
		const x=face.getX(i),y=face.getY(i);
		const wear=T.MathUtils.smoothstep(y,.03,.12)*(1-T.MathUtils.smoothstep(Math.abs(x),.053,.069));
		const tone=.98-.34*wear+.018*Math.sin(x*730+y*4);
		grain.push(tone,tone-.044*wear,tone-.075*wear);
	}
	jack.geometry.setAttribute('color',new T.Float32BufferAttribute(grain,3));
	jack.material=birch.clone();
	jack.material.vertexColors=true;
	jack.rotation.x=-Math.PI/2+pitch;
	jack.position.set(.15,rearHeight,.305);
	press.add(jack);
	const footHeight=rearHeight+.04*Math.sin(pitch)-.103;
	block(press,birch,.15,.103+footHeight/2,.305-.04*Math.cos(pitch),.115,footHeight,.021);

	// Blacking and polishing kit stored at hand height. A period tin is
	// documented by ORAU's c.1905 boot-polish collection.
	const tin=finish(0x31382c,.35),bristle=finish(0x514130,.91);
	const can=new T.Mesh(new T.CylinderGeometry(.047,.046,.029,32),tin);
	can.position.set(-.24,.9445,.224);
	press.add(can);
	const lid=new T.Mesh(new T.CylinderGeometry(.0485,.0485,.007,32),brass);
	lid.position.copy(can.position); lid.position.y+=.017;
	press.add(lid);
	const back=new T.Shape();
	back.absellipse(0,0,.087,.032,0,Math.PI*2,false,0);
	const brush=new T.Mesh(new T.ExtrudeGeometry(back,{depth:.012,bevelEnabled:true,bevelSize:.002,bevelThickness:.002}),birch);
	brush.rotation.x=-Math.PI/2;
	brush.position.set(-.055,.952,.254);
	press.add(brush);
	const tuft=new T.CylinderGeometry(.0045,.0055,.022,6);
	for(let i=-6;i<=6;i++) for(let j=-2;j<=2;j++) {
		if((i/7)**2+(j/3)**2>1) continue;
		const hair=new T.Mesh(tuft,bristle);
		hair.position.set(brush.position.x+i*.011,.941,brush.position.z+j*.01);
		press.add(hair);
	}
	// Clean rubbing cloths live above the blacking.
	const cotton=towelling();
	cotton.color.setHex(0xd7c6a4);
	const cloth=new T.Mesh(foldedTowel(),cotton);
	cloth.scale.set(.24,.038,.175);
	cloth.position.set(.154,1.609,.25);
	cloth.rotation.y=-.14;
	press.add(cloth);
	return press;
}
