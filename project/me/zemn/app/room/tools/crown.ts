import { seededRandom } from '#root/ts/math/random/seeded.js';
import { join } from 'node:path';
import sharp from 'sharp';

const clamp=(v:number,low:number,high:number)=>Math.max(low,Math.min(high,v));

// A forked spray is filtered down to twig coverage at the field scale.
// Gaps reveal boughs behind it or another crown deeper in the wooded combe.
async function render() {
	const random=seededRandom(191167);
	const width=192,height=128, wood=new Uint8Array(width*height), leaves=new Uint8Array(width*height);
	const limbs:{x:number;y:number;u:number;v:number;r:number;tip:boolean}[]=[];
	function twig(x:number,y:number,angle:number,length:number,r:number,order:number) {
		const u=x+length*Math.sin(angle),v=y+length*Math.cos(angle);
		limbs.push({x,y,u,v,r,tip:order===0});
		if (!order) return;
		if (order>=3) {
			const side=random()<0.5 ? -1 : 1;
			twig(x+0.33*(u-x),y+0.33*(v-y),angle+side*(0.52+random()*0.50),
				length*(0.36+0.19*random()),r*0.42,Math.min(3,order-2));
		}
		for (const side of [-1,1]) {
			const t=side>0 ? 1 : 0.45+0.46*random(), bend=0.25+0.59*random();
			twig(x+t*(u-x),y+t*(v-y),angle*0.63+side*bend,length*(0.61+0.21*random()),
				Math.max(0.31,r*0.65),order-1);
		}
	}
	twig(0,0,0,28,2.3,8);
	const spread=Math.max(...limbs.map(p=>Math.max(Math.abs(p.x),Math.abs(p.u))))+4;
	const top=Math.max(...limbs.map(p=>Math.max(p.y,p.v)))+4;
	const sx=(width-4)/(2*spread),sy=(height-3)/top;
	for(const limb of limbs) {
		const x=width/2+sx*limb.x,y=1+sy*limb.y,u=width/2+sx*limb.u,v=1+sy*limb.v;
		const dx=u-x,dy=v-y, length=dx*dx+dy*dy, r=limb.r*sy;
		for(let j=Math.max(0,Math.floor(Math.min(y,v)-4));j<Math.min(height,Math.ceil(Math.max(y,v)+5));j++)
			for(let i=Math.max(0,Math.floor(Math.min(x,u)-5));i<Math.min(width,Math.ceil(Math.max(x,u)+6));i++) {
				const t=clamp(((i-x)*dx+(j-y)*dy)/length,0,1);
				const d=Math.hypot(i-x-t*dx,j-y-t*dy), k=j*width+i;
				wood[k]=Math.max(wood[k]!,Math.round(255*Math.max(clamp(r+0.55-d,0,1),0.17*clamp((r+2.8-d)/2.8,0,1))));
				if (limb.tip) leaves[k]=Math.max(leaves[k]!,Math.round(248*clamp(4.4-Math.hypot(i-u,(j-v)*1.22),0,1)));
			}
	}
	for (const [inLeaf,file] of [[false,'woodland-bare.png'],[true,'woodland-leaf.png']] as const) {
		const data=new Uint8Array(width*height*4).fill(255);
		for(let i=0;i<wood.length;i++) data[4*i+3]=Math.max(wood[i]!,inLeaf ? leaves[i]! : 0);
		// The PNG starts at the upper left. TextureLoader flips it for WebGL.
		await sharp(data,{raw:{width,height,channels:4}}).flip().png().toFile(join(process.argv[2]!,file));
	}
	// Each tile is a thorn bush grown from a common stool. Loose boughs
	// hang outside the leaf mass and reveal the forks below it.
	const tile=144, variants=6, atlas=Buffer.alloc(tile*tile*variants*4);
	for(let variant=0;variant<variants;variant++) {
		const marks:{x:number;y:number;z:number;u:number;v:number;width:number;tone:number;leaf:boolean}[]=[];
		const count=13+Math.floor(5*random()), phase=random()*Math.PI;
		for(let arm=0;arm<count;arm++) {
			const angle=phase+arm*2.40, radius=0.45+0.55*random();
			const x=Math.cos(angle)*radius, z=Math.sin(angle)*radius;
			const low=arm%3===0;
			const kneeX=71+(low ? 34 : 24)*x, kneeY=123-16*random();
			const height=low ? 14+23*random() : 40+31*(1-radius)+32*random();
			marks.push({x:70+17*(random()-0.5),y:145,z:z-1,u:kneeX,v:kneeY,width:1.6,tone:102,leaf:false});
			for(let fork=0;fork<4;fork++) {
				const reach=(0.46+0.63*random())*radius;
				const az=angle+(random()-0.5)*1.1;
				const cx=72+49*reach*Math.cos(az), cy=120-height*(0.56+0.52*random());
				const depth=reach*Math.sin(az), breadth=10+9*random();
				marks.push({x:kneeX,y:kneeY,z:depth-0.4,u:cx,v:cy,width:1.1,tone:110+13*random(),leaf:false});
				for(let leaf=0;leaf<175;leaf++) {
					const azimuth=random()*2*Math.PI, up=2*random()-1;
					const along=Math.sqrt(1-up*up)*Math.cos(azimuth);
					const front=Math.sqrt(1-up*up)*Math.sin(azimuth);
					const reach=0.50+0.50*random();
					const px=cx+breadth*along*reach, py=cy-breadth*up*reach;
					const bearing=az+0.88*azimuth+0.67*(random()-0.5), span=1.5+2.4*random();
					const tone=157+23*depth+25*up+18*front+25*random();
					marks.push({x:px,y:py,z:depth+0.29*front*reach,u:px+span*Math.cos(bearing),v:py+span*Math.sin(bearing),
						width:0.72+0.53*random(),tone,leaf:true});
				}
			}
		}
		marks.sort((a,b)=>a.z-b.z);
		for(const m of marks) {
			const dx=m.u-m.x, dy=m.v-m.y, length=dx*dx+dy*dy;
			for(let y=Math.max(1,Math.floor(Math.min(m.y,m.v)-2));y<Math.min(tile-1,Math.ceil(Math.max(m.y,m.v)+2));y++)
				for(let x=Math.max(1,Math.floor(Math.min(m.x,m.u)-2));x<Math.min(tile-1,Math.ceil(Math.max(m.x,m.u)+2));x++) {
					const t=clamp(((x-m.x)*dx+(y-m.y)*dy)/length,0,1);
					const half=m.width*(m.leaf ? Math.sqrt(4*t*(1-t)) : 1-0.47*t);
					const alpha=clamp(half+0.55-Math.hypot(x-m.x-t*dx,y-m.y-t*dy),0,1);
					if(!alpha) continue;
					const k=4*(variant*tile+x+y*tile*variants), prev=atlas[k+3]!/255;
					const combined=alpha+(1-alpha)*prev;
					for(let ch=0;ch<3;ch++) {
						const value=m.tone*(ch===2 ? 0.89 : ch===0 && !m.leaf ? 1.25 : 1);
						atlas[k+ch]=Math.round((value*alpha+atlas[k+ch]!*prev*(1-alpha))/combined);
					}
					atlas[k+3]=Math.round(combined*255);
				}
		}
	}
	await sharp(atlas,{raw:{width:tile*variants,height:tile,channels:4}}).png().toFile(join(process.argv[2]!,'thorn-leaves.png'));

}
void render();
