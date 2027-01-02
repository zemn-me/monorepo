import * as T from 'three';

import { brightStars } from '#root/project/me/zemn/app/room/sky/bright-stars.js';

// A north-pole equidistant chart. Looking up, right ascension increases
// counterclockwise. Limit the plate to stars visible without a telescope.
export function polarChart(wood:T.Material) {
	const board=new T.Group();
	const paper=new T.MeshStandardMaterial({color:0xfff4d5,roughness:0.9});
	const face=new T.Mesh(new T.PlaneGeometry(0.64,0.78),paper);
	board.add(face);
	const unit=new T.BoxGeometry();
	for(const [x,y,w,h] of [[0,-0.40,0.68,0.022],[0,0.40,0.68,0.022],
		[-0.33,0,0.02,0.78],[0.33,0,0.02,0.78],[0,0,0.68,0.82]] as const) {
		const rail=new T.Mesh(unit,wood);
		rail.position.set(x,y,x===0 && y===0 ? -0.021 : 0.002);
		rail.scale.set(w,h,0.032);
		board.add(rail);
	}
	function print() {
		if(paper.map || typeof document==='undefined') return;
		const canvas=document.createElement('canvas');
		canvas.width=768; canvas.height=936;
		const c=canvas.getContext('2d');
		if(!c) return;
		c.fillStyle='#f4efdc';c.fillRect(0,0,768,936);
		c.translate(384,438);
		c.strokeStyle='#a99c7c';c.lineWidth=1;
		const radius=300,limit=Math.PI/3;
		for(let i=1;i<=6;i++) {
			c.beginPath();c.arc(0,0,radius*i/6,0,2*Math.PI);c.stroke();
		}
		c.textAlign='center';c.font='15px Georgia, serif';
		for(let h=0;h<24;h++) {
			const a=h*Math.PI/12,x=-Math.sin(a),y=-Math.cos(a);
			c.beginPath();c.moveTo(x*(h%2 ? radius : 0),y*(h%2 ? radius : 0));
			c.lineTo(x*(radius+5),y*(radius+5));c.stroke();
			if(!(h%2)) {c.fillStyle='#514535';c.fillText(h+'h',x*320,y*320+5);}
		}
		const stars=new DataView(Uint8Array.from(atob(brightStars),c=>c.charCodeAt(0)).buffer);
		c.fillStyle='#24282c';
		for(let i=0;i<stars.byteLength;i+=8) {
			const distance=Math.acos(stars.getInt16(i+4)/32767),mag=stars.getInt8(i+6)/16;
			if(distance>limit || mag>5.6) continue;
			const angle=Math.atan2(stars.getInt16(i+2),stars.getInt16(i));
			const r=radius*distance/limit;
			c.beginPath();c.arc(-Math.sin(angle)*r,-Math.cos(angle)*r,0.65+0.48*(5.6-mag),0,2*Math.PI);c.fill();
		}
		c.fillStyle='#3e342c';c.font='small-caps 35px Georgia, serif';
		c.fillText('The Northern Heavens',0,-360);
		c.font='italic 23px Georgia, serif';c.fillText('Polar chart for the observing room',0,370);
		c.font='17px Georgia, serif';c.fillText('Declination +30° to +90°    ·    Equinox J2000.0',0,419);
		paper.map=new T.CanvasTexture(canvas);
		paper.map.colorSpace=T.SRGBColorSpace;
		paper.map.anisotropy=4;
		paper.needsUpdate=true;
	}
	return {board,print};
}
