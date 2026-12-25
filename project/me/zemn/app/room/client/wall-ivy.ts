import * as T from 'three';

// One cullable spray per corner. Along a stem, pairs of folded leaves
// alternate to either side. Side shoots train along the string course.
export function wallIvy(random: () => number, side: number, face: number) {
	const positions: number[] = [], colours: number[] = [];
	function leaf(x:number,y:number,z:number,angle:number,size:number) {
		const dx=Math.cos(angle)*size, dy=Math.sin(angle)*size;
		const shade=0.53+random()*0.94;
		function vertex(u:number,v:number,fold:number,tone:number) {
			positions.push(-side*(x+dx*u-dy*v),y+dy*u+dx*v,face*(z+size*fold));
			colours.push(0.073*tone*shade,0.121*tone*shade,0.029*tone*shade);
		}
		for(const direction of [-1,1]) {
			vertex(0,0,0,0.56);
			vertex(0.32,0.48*direction,0.13,1);
			vertex(1,0,0.35,0.8);
		}
	}
	function stem(x:number,y:number,angle:number,length:number,width:number) {
		const phase=random()*6.28;
		let lastX=x,lastY=y,link=0;
		function bark(u:number,v:number,sign:number,thickness:number) {
			positions.push(-side*(u+sign*thickness*Math.sin(angle)),v-sign*thickness*Math.cos(angle),face*0.049);
			colours.push(0.066,0.052,0.019);
		}
		for(let d=0;d<length;d+=0.087) {
			const bend=(0.09+0.14*d/length)*Math.sin(d*3+phase);
			const u=x+d*Math.cos(angle)-bend*Math.sin(angle);
			const v=y+d*Math.sin(angle)+bend*Math.cos(angle);
			const reach=width*(1-0.83*d/length);
			const thickness=0.025*reach;
			if(face<0 && ++link%3===0) {
				for(const sign of [-1,1]) {
					bark(lastX,lastY,sign,thickness);
					bark(u,v,-sign,thickness);
					if(sign<0) bark(lastX,lastY,1,thickness);
					else bark(u,v,1,thickness);
				}
				lastX=u;
				lastY=v;
			}
			for(let j=0;j<4;j++) {
				const a=angle+(j%2 ? 1 : -1)*(0.55+random()*1.3);
				const r=reach*random();
				leaf(u+r*Math.cos(a),v+r*Math.sin(a),0.03+random()*0.119,a,(0.079+random()*0.119)*(1.12-0.56*d/length));
			}
		}
	}
	if(side<0) {
		// A younger plant climbs the corner in a narrow column.
		for(let i=0;i<6;i++) stem(0.11+random()*0.6,-0.53,1.19+0.41*random(),2.36+random()*2.52,0.51);
		for(let i=0;i<14;i++) stem(0.33,0.2+3.26*random(),0.38+1.15*random(),0.46+0.68*random(),0.18);
	} else {
		for(let i=0;i<5;i++) stem(random()*0.49,-0.52,1.24+random()*0.42,3.1+random()*2.6,0.41);
		for(let i=0;i<5;i++) {
			const height=1.63+random()*1.6;
			stem(0.1,height,0.3+random()*0.82,0.94+random()*0.69,0.39);
		}
		// Spread along the sill in overlapping fans with trailing runners.
		for(let i=0;i<6;i++) {
			const at=0.23+random()*1.32;
			const fork=2.29+0.64*at+0.26*Math.sin(i*4);
			stem(at,fork,random()*0.84-0.34,0.64+random()*1.44,0.29);
			stem(at,fork,-1.22-random()*0.43,0.34+random()*0.38,0.21);
		}
		const angle=face>0 ? 0.37 : 0.48;
		const span=face>0 ? 1.69 : 2.23;
		stem(0.28,3.12,angle,span,0.31);
		stem(0.18,2.37,face>0 ? 0.95 : 0.61,1.26,0.27);
		for(let i=0;i<7;i++) {
			const d=span*random()*0.85;
			stem(0.28+d*Math.cos(angle),3.12+d*Math.sin(angle),
				(i%3 ? -1 : 1)*(0.54+random()*0.94),0.26+random()*0.89,0.16);
		}
	}
	// Laterals seek light along the string course, then droop under
	// their own weight. Limit the spread on the library elevation.
	if(face<0) {
		stem(0.36,-0.57,1.45,4.28,0.28);
		stem(0.63,1.87,1.16,2.29,0.34);
	}
	const reach=face>0 ? 1.23 : 1.46;
	for(let i=0;i<4;i++) {
		const height=2.78+random()*0.54;
		const span=reach*(0.61+0.56*random());
		let u=0.28,v=height;
		for(let j=0;j<5;j++){
			const angle=0.81-0.21*j+0.5*Math.cos(i+j);
			stem(u,v,angle,0.23*span,0.21-0.031*j);
			u+=0.2*span*Math.cos(angle);
			v+=0.2*span*Math.sin(angle);
			if(j>1) stem(u,v,-1.03-random()*0.54,0.31+random()*0.78,0.093);
		}
	}
	const geometry=new T.BufferGeometry();
	geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
	geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
	geometry.computeVertexNormals();
	return geometry;
}
