import * as T from 'three';
import { seededRandom } from '#root/ts/math/random/seeded.js';
import { branchWood } from './branch-wood.js';

// One hawthorn blade. The sinuses cut in between three pairs of lobes;
// the lateral veins run from the midrib to the teeth of those lobes.
function thornBlade() {
	const width=48, height=64, pixels=new Uint8Array(width*height*4);
	for(let row=0;row<height;row++) for(let col=0;col<width;col++) {
		const y=(row+0.5)/height, x=2*(col+0.5)/width-1;
		const ribs=y*3.35-Math.abs(x)*0.79;
		const lobe=0.72+0.28*Math.tanh(2.8*Math.cos(2*Math.PI*ribs));
		const edge=Math.sin(y*Math.PI)**0.72*lobe+0.028*Math.sin(64*y+5*x);
		const vein=Math.exp(-120*Math.abs(x))+0.36*Math.exp(-26*Math.abs(ribs-Math.round(ribs)));
		const light=0.73+0.17*y+0.07*Math.cos(Math.PI*x)+0.15*vein;
		const i=4*(row*width+col);
		pixels[i]=238*light; pixels[i+1]=248*light; pixels[i+2]=220*light;
		pixels[i+3]=Math.round(255*T.MathUtils.smoothstep(edge-Math.abs(x),-0.028,0.028));
	}
	const texture=new T.DataTexture(pixels,width,height);
	texture.generateMipmaps=true;
	texture.minFilter=T.LinearMipmapLinearFilter;
	texture.magFilter=T.LinearFilter;
	texture.colorSpace=T.SRGBColorSpace;
	texture.needsUpdate=true;
	return texture;
}

function brushBatch() {
	return {wood:branchWood(3),points:[] as number[],uv:[] as number[],normal:[] as number[],
		green:[] as number[],russet:[] as number[],kept:[] as number[],shed:[] as number[],haws:[] as T.Vector3[]};
}

export function laidThorn(garden:T.Group) {
	const random=seededRandom(910471), batches=new Map<string,ReturnType<typeof brushBatch>>();
	const foliage=new T.MeshLambertMaterial({map:thornBlade(),side:T.DoubleSide,vertexColors:true,alphaTest:0.29,alphaToCoverage:true});
	foliage.userData.finish='foliage';
	const wood=new T.MeshLambertMaterial({color:0x514c38});
	const fruit=new T.MeshLambertMaterial({color:0x8e3522});
	const autumnTone={value:0};
	foliage.onBeforeCompile=shader=>{
		shader.uniforms.autumnTone=autumnTone;
		shader.vertexShader='attribute vec3 russet; uniform float autumnTone;\n'+shader.vertexShader.replace(
			'#include <color_vertex>','#include <color_vertex>\nvColor.rgb=mix(vColor.rgb,russet,autumnTone);');
	};
	foliage.customProgramCacheKey=()=>'Hawthorn blade colour';
	const springTone=new T.Color(0xe9ffc6),white=new T.Color(0xffffff);
	const foliageBatches:{mesh:T.Mesh;autumnCount:number}[]=[];
	const fruitBatches:T.InstancedMesh[]=[];
	function stool(foot:T.Vector3,bearing:number,spacing:number,width:number,height:number) {
		const key=Math.floor(foot.x/14)+','+Math.floor(foot.z/14);
		let batch=batches.get(key);
		if(!batch) { batch=brushBatch(); batches.set(key,batch); }
		const {wood,points,uv,normal,green,russet,kept,shed,haws}=batch;
		const summerLow=new T.Color(0x46502b),summerHigh=new T.Color(0x889844);
		const autumnLow=new T.Color(0x66532f),autumnHigh=new T.Color(0xb59b42);
		const axis=new T.Vector3(Math.cos(bearing),0,Math.sin(bearing));
		const across=new T.Vector3(-axis.z,0,axis.x);
		const bend=(p:T.Vector3,run:number,out:number,rise:number)=>p.clone().addScaledVector(axis,run).addScaledVector(across,out).addScaledVector(up,rise);
		// The old laid stem runs diagonally down the course. Crowded young
		// leaders arise all along it, including on the field side of the bank.
		const shank=0.08+0.27*random();
		const heel=bend(foot,-(0.31+0.30*random())*spacing,0,-0.08);
		const elbow=bend(foot,-(0.17+0.20*random())*spacing,(random()-0.5)*0.34*width,height*shank);
		const tip=bend(foot,(0.53+0.37*random())*spacing,(random()-0.5)*0.76*width,height*(0.24+0.30*random()));
		wood.limb(heel,elbow,0.045,0.038);
		wood.limb(elbow,tip,0.038,0.012);
		// Slit stems stay alive at the heel, crossing their neighbours at
		// unequal inclines. A second fork lies low on the grazed face.
		const knee=bend(heel,spacing*(0.08+0.19*random()),width*(random()-0.5)*0.62,height*(0.10+0.18*random()));
		const low=bend(knee,spacing*(0.69+0.49*random()),width*(random()-0.5)*0.92,height*(0.02+0.28*random()));
		wood.limb(heel,knee,0.031,0.023);
		wood.limb(knee,low,0.023,0.006);
		for(let brash=0;brash<4;brash++) {
			const joint=knee.clone().lerp(low,0.14+0.70*random());
			const sweep=(random()<0.32 ? -1 : 1)*(0.25+0.58*random());
			const shoulder=bend(joint,sweep*spacing,(random()-0.5)*0.90*width,(random()-0.15)*height*0.41);
			const end=bend(shoulder,sweep*spacing*0.28,(random()-0.5)*0.42*width,(random()-0.37)*height*0.23);
			wood.limb(joint,shoulder,0.012,0.005);
			wood.limb(shoulder,end,0.005,0.0018);
		}
		const phase=6.28*random(),colourBias=random();
		const foliageSize=0.038+0.013*random();
		for(let leader=0;leader<11;leader++) {
			const angle=phase+leader*2.4+(random()-0.5)*0.67;
			const basal=leader%4===0;
			const fork=basal ? knee.clone().lerp(low,0.25+0.66*random()) : elbow.clone().lerp(tip,(leader+random())/11);
			const reach=0.32+0.62*random(), lift=basal ? 0.06+0.29*random() : 0.34+0.40*random();
			const knuckle=bend(fork,Math.cos(angle)*width*reach*0.45,Math.sin(angle)*width*reach*0.52,height*lift*0.35);
			const whip=bend(knuckle,Math.cos(angle+0.28)*width*reach*0.55,Math.sin(angle+0.28)*width*reach*0.51,height*lift*0.65);
			wood.limb(fork,knuckle,0.015,0.010);
			wood.limb(knuckle,whip,0.010,0.003);
			for(let twig=0;twig<7;twig++) {
				const root=knuckle.clone().lerp(whip,(twig+random())/8);
				const side=angle+(twig%2 ? -1 : 1)*(0.56+1.05*random());
				const reach=(0.12+0.31*random())*Math.min(1.4,0.7+width);
				const end=bend(root,Math.cos(side)*reach,Math.sin(side)*reach,(random()-0.20)*Math.min(0.32,height*0.43));
				wood.limb(root,end,0.0045,0.0015);
				const retained=random()<0.44+0.24*colourBias;
				const colour=summerLow.clone().lerp(summerHigh,0.16*colourBias+0.65*random());
				const autumn=autumnLow.clone().lerp(autumnHigh,0.32*colourBias+0.64*random());
				if(retained && random()<0.14) haws.push(end.clone(),bend(end,0.009,0.007,-0.011));
				const offset=random()*6.28;
				for(let leaf=0;leaf<9;leaf++) {
					const rootLeaf=root.clone().lerp(end,(leaf+0.4+0.45*random())/9);
					const direction=offset+2.47*leaf+0.52*random();
					const length=foliageSize*(0.82+0.54*random()),span=length*(0.31+0.10*random());
					const along=bend(zero,Math.cos(direction),Math.sin(direction),random()*1.6-0.62).normalize();
					const cross=bend(zero,-Math.sin(direction),Math.cos(direction),random()-0.5).normalize();
					const n=cross.clone().cross(along).normalize();
					if(n.y<0) n.negate();
					const base=points.length/3, indices=retained ? kept : shed;
					for(const [side,level] of bladeCorners) {
						const p=rootLeaf.clone().addScaledVector(along,length*level).addScaledVector(cross,span*side);
						points.push(p.x,p.y,p.z); normal.push(n.x,n.y,n.z); uv.push((side+1)/2,level);
						green.push(colour.r,colour.g,colour.b); russet.push(autumn.r,autumn.g,autumn.b);
					}
					indices.push(base,base+1,base+2,base+2,base+1,base+3);
				}
			}
		}
	}
	function finish() {
		for(const b of batches.values()) {
			const limbs=new T.Mesh(b.wood.geometry(),wood);
			limbs.name='Laid hawthorn wood'; garden.add(limbs);
			const g=new T.BufferGeometry();
			const green=new T.Float32BufferAttribute(b.green,3), russet=new T.Float32BufferAttribute(b.russet,3);
			g.setAttribute('position',new T.Float32BufferAttribute(b.points,3));
			g.setAttribute('normal',new T.Float32BufferAttribute(b.normal,3));
			g.setAttribute('uv',new T.Float32BufferAttribute(b.uv,2));
			g.setAttribute('color',green);
			g.setAttribute('russet',russet);
			// Each six-index group is one blade. Interleave stools in the
			// draw range, so leaf drop happens throughout each bank course.
			for(const group of [b.kept,b.shed]) for(let i=group.length-6;i>0;i-=6) {
				const j=6*Math.floor(random()*(i/6+1));
				for(let k=0;k<6;k++) [group[i+k],group[j+k]]=[group[j+k]!,group[i+k]!];
			}
			g.setIndex(b.kept.concat(b.shed));
			const mesh=new T.Mesh(g,foliage);
			mesh.name='Hawthorn leaves'; mesh.receiveShadow=true; garden.add(mesh);
			foliageBatches.push({mesh,autumnCount:b.kept.length});
			const berries=new T.InstancedMesh(new T.OctahedronGeometry(0.006),fruit,b.haws.length);
			for(const [i,p] of b.haws.entries()) berries.setMatrixAt(i,new T.Matrix4().makeTranslation(p.x,p.y,p.z));
			// Bounds must include late-ripening haws even when the first
			// visitor sees the bank in winter with the fruit count at zero.
			berries.computeBoundingSphere(); berries.computeBoundingBox();
			berries.name='Haws'; garden.add(berries); fruitBatches.push(berries);
		}
		batches.clear();
	}
	function season(w:{spring:number;autumn:number;leafCover:number}) {
		autumnTone.value=w.autumn;
		foliage.color.lerpColors(white,springTone,w.spring);
		for(const {mesh,autumnCount} of foliageBatches) {
			const full=mesh.geometry.index!.count;
			const count=6*Math.max(0,Math.round((full*w.leafCover-(full-autumnCount)*w.autumn)/6));
			mesh.visible=count>0;
			mesh.geometry.setDrawRange(0,count);
		}
		for(const mesh of fruitBatches) {
			mesh.count=Math.round(mesh.instanceMatrix.count*w.autumn);
			mesh.visible=mesh.count>0;
		}
	}
	return {stool,finish,season,foliage};
}
const zero=new T.Vector3(),up=new T.Vector3(0,1,0);
const bladeCorners=[[-1,0],[1,0],[-1,1],[1,1]] as const;
