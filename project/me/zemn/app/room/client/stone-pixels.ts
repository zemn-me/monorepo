export const heights=[23,18,30,21,41,26,33,24,26,25,19,35,26,31,22,19,26,22,21,24];
export function generateStone(width:number) {
	const pixels=new Uint8Array(width*512*4);
	// Each block has its own quarry colour, bedding angle and weathered arris.
	let seed=932517;
	function random() {
		seed=(Math.imul(seed,1664525)+1013904223)>>>0;
		return seed/4294967296;
	}
	let bed=0;
	for(const [row,h] of heights.entries()) {
		let x=0;
		const courseOffset=Math.floor(random()*width);
		const count=51-Math.round(0.49*h)+(row*11)%17;
		for(let j=0;j<count;j++) {
			const offsetJoint=0.8*(random()-0.5);
			const next=j===count-1 ? width : Math.round((j+1+offsetJoint)*width/count);
			const oxide=15*(random()-0.5);
			const tone=34*(random()-0.5);
			const chip=random();
			const seam=h>22 && random()<0.13;
			const seamHeight=h*(0.22+0.52*random());
			const slope=(random()-0.5)*0.4;
			const seamEnd=(next-x)*(0.18+0.57*random());
			const fromLeft=random()<0.5;
			const phase=2*Math.PI*random();
			const arris=0.6+2.3*random();
			for(let y=0;y<h;y++) for(let u=x;u<next;u++) {
				const grain=Math.sin(16.1*u+73.6*y+row)*42715;
				const grit=grain-Math.floor(grain);
				const along=fromLeft ? u-x : next-1-u;
				const spall=0.56*chip*Math.sin((0.37+0.18*chip)*u+row)+0.35*Math.cos(0.47*y+u*0.27);
				const split=seam && along<seamEnd;
				const cut=split ? Math.abs(y-seamHeight-along*slope-1.2*Math.sin(phase+0.08*along))+1.5*along/seamEnd : h;
				// A broken arris rounds the corners where two mortar beds meet.
				const dx=Math.min(u-x,next-u-1), dy=Math.min(y,h-y-1,cut);
				const edge=Math.min(dx,dy,0.74*(dx+dy)-arris)+grit+1.09*spall;
				const vein=0.17*u*Math.cos(tone)+0.23*y*Math.sin(tone);
				const rake=(2*y/h-1)*0.87*tone+(2*(u-x)/(next-x)-1)*oxide;
				const face=0.41*rake+tone+4*Math.sin(vein+phase+grit)+16*(grit-0.5);
				const erosion=2.6*Math.sin(u*0.28+y*0.41+phase)+5*Math.cos(u*0.07-y*0.17+phase);
				const value=edge<0.95 ? -38+grit*15 : face+erosion+(edge<2.35 ? y<h/2 ? -12-8*grit : 9+8*grit : 0);
				const column=(u+courseOffset)%width;
				const offset=(column+(bed+y)*width)*4;
				const t=Math.min(1,Math.max(0,(edge-0.45)/(5.6-0.45)));
				const relief=t*t*(3-2*t)*(174+tone+erosion+17*grit);
				pixels.set([171+value+oxide,154+value,126+value-oxide,relief],offset);
			}
			x=next;
		}
		bed+=h;
	}
	return pixels;
}
