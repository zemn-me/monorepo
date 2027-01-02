import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// Pattern repeats meet at the joints, including at the edges of a wall.
export function bathroomFinishes({surface,mat}: SceneWorkshop) {
	const tiles = surface(1024,1024,(c,w,h) => {
		c.fillStyle='#b1a280';
		c.fillRect(0,0,w,h);
		for (let y=0;y<h;y+=128) for (let x=y%256 ? -128 : 0;x<w;x+=256) {
			const glaze=c.createLinearGradient(x,y,x+24,y+128);
			const light=27+2*Math.sin(x*13+y);
			for (const [p,offset] of [[0,18],[0.06,5],[0.2,0],[0.89,-2],[1,-11]] as const)
				glaze.addColorStop(p,'hsl(168,36%,'+(light+offset)+'%)');
			c.fillStyle=glaze;
			c.fillRect(x+2,y+2,252,124);
			c.strokeStyle='#ffffff36';
			c.strokeRect(x+6,y+6,243,115);
		}
	}).texture;
	tiles.wrapS=tiles.wrapT=T.RepeatWrapping;
	tiles.repeat.set(3,1);
	const floor = surface(1024,1024,(c,w,h)=>{
		c.fillStyle='#938373';
		c.fillRect(0,0,w,h);
		for(let y=0;y<h;y+=128) for(let x=0;x<w;x+=128) {
			c.fillStyle='#142f32';
			c.fillRect(x,y,128,128);
			c.fillStyle='hsl(41,36%,'+(80+3*Math.sin(x+y*7))+'%)';
			c.beginPath();
			for(let i=0;i<8;i++) {
				const a=(i+0.5)*Math.PI/4;
				c.lineTo(x+64+67*Math.cos(a),y+64+67*Math.sin(a));
			}
			c.closePath();
			c.fill();
			c.strokeStyle='#928976';
			c.lineWidth=2;
			c.stroke();
		}
	}).texture;
	floor.wrapS=floor.wrapT=T.RepeatWrapping;
	floor.repeat.set(3,3.5);
	const paper = surface(512,512,(c,w,h)=>{
		c.fillStyle='#e5d7b3';
		c.fillRect(0,0,w,h);
		c.strokeStyle='#91855d66';
		c.lineWidth=3;
		for (let x=0;x<=w;x+=256) for(let y=-256;y<=h;y+=256) {
			c.save();
			c.translate(x,y+(x%512 ? 128 : 0));
			for (const side of [-1,1]) {
				c.scale(side,1);
				c.beginPath(); c.moveTo(0,128); c.bezierCurveTo(0,42,120,68,72,-16);
				c.bezierCurveTo(55,-45,8,-14,39,9); c.stroke();
				for(const [a,b] of [[40,63],[73,37],[41,-44],[20,-69]] as const) {
					c.beginPath(); c.ellipse(a,b,9,25,-0.55,0,Math.PI*2);
					c.fillStyle='#81825d60'; c.fill();
				}
				c.scale(side,1);
			}
			c.fillStyle='#ac663e88';
			for(let i=0;i<6;i++) {
				c.rotate(Math.PI/3);
				c.beginPath(); c.ellipse(0,15,8,17,0,0,2*Math.PI); c.fill();
			}
			c.restore();
		}
	}).texture;
	paper.wrapS=paper.wrapT=T.RepeatWrapping;
	paper.repeat.set(5,2.5);
	return {
		dado:mat(0xffffff,{map:tiles,roughness:0.26}),
		wall:soundsLike(mat(0xffffff,{map:paper}),'plaster'),
		paving:mat(0xffffff,{map:floor,roughness:0.44}),
	};
}

// An original water-lily panel fired across a grid of separate tiles.
export function lilyPanel({surface,mat}: SceneWorkshop) {
	const {texture}=surface(1200,800,(c,w,h)=>{
		const sky=c.createLinearGradient(0,0,0,h);
		sky.addColorStop(0,'#132f40'); sky.addColorStop(0.59,'#518487'); sky.addColorStop(1,'#112e37');
		c.fillStyle=sky; c.fillRect(0,0,w,h);
		function oval(x:number,y:number,a:number,b:number,angle:number,colour:string) {
			c.beginPath(); c.ellipse(x,y,a,b,angle,0,Math.PI*2);
			c.fillStyle=colour; c.fill(); c.strokeStyle='#172e34'; c.lineWidth=3; c.stroke();
		}
		oval(745,244,125,125,0,'#eec581');
		for(let i=0;i<100;i++) {
			c.fillStyle=i%4 ? '#90c5b366' : '#e9be7199';
			c.fillRect(600+550*Math.sin(i*43),386+i*4,60+53*Math.sin(i),3);
		}
		for(const side of [-1,1]) {
			c.save(); c.translate(side===1 ? 0 : w,0); c.scale(side,1);
			for(let i=0;i<11;i++) {
				const x=55+i*31, y=50+(i*91)%320;
				c.beginPath(); c.moveTo(x,700);
				c.quadraticCurveTo(x+65,440,x+Math.cos(i)*91,y);
				c.quadraticCurveTo(x-21,285,x,700);
				c.fillStyle=['#69815b','#396558','#a9a964'][i%3]!; c.fill(); c.stroke();
			}
			c.restore();
		}
		for(const [x,y,r] of [[420,465,0.72],[861,552,1],[255,642,1.15],[551,699,0.87]] as const) {
			oval(x,y+20,r*172,r*37,0,'#71864f');
			for (let i=-3;i<=3;i++) oval(x+i*20*r,y-32*r,16*r,64*r,i*0.42,'#f6e5b6');
			oval(x,y,28*r,12*r,0,'#dc942f');
		}
		for(const inset of [9,25,38]) {
			c.strokeStyle='#e3ba70'; c.lineWidth=inset===25 ? 10 : 4;
			c.strokeRect(inset,inset,w-2*inset,h-2*inset);
		}
		c.fillStyle='#e4d7b780';
		for(let x=200;x<w;x+=200)c.fillRect(x-1,0,2,h);
		for(let y=200;y<h;y+=200)c.fillRect(0,y-1,w,2);
	});
	const panel=mat(0xffffff,{map:texture,roughness:0.33});
	panel.userData.finish='ceramic';
	panel.userData.swatch='lily';
	return panel;
}
