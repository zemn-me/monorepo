import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A shallow bowl of cut garden hellebores. Coordinates are metres above
// the bowl's foot. Folded leaflets grow from a shared petiole.
export function cutHellebores() {
	const pieces:T.BufferGeometry[]=[];
	function add(shape:T.BufferGeometry,tint:number,place?:T.Matrix4) {
		if(place) shape.applyMatrix4(place);
		const colour=new T.Color(tint),position=shape.getAttribute('position');
		const colours=new Float32Array(position.count*3);
		for(let i=0;i<position.count;i++) colour.toArray(colours,i*3);
		shape.setAttribute('color',new T.BufferAttribute(colours,3));
		shape.deleteAttribute('uv');
		pieces.push(shape);
	}
	function stem(start:T.Vector3,mid:T.Vector3,end:T.Vector3,radius:number) {
		add(new T.TubeGeometry(new T.QuadraticBezierCurve3(start,mid,end),8,radius,6,false),0x526839);
	}
	function blade(length:number,breadth:number,leaf:boolean) {
		const shape=new T.PlaneGeometry(1,1,6,12);
		const pos=shape.getAttribute('position');
		for(let i=0;i<pos.count;i++) {
			const t=0.5-pos.getY(i),side=2*pos.getX(i);
			const width=Math.pow(Math.max(0,Math.sin(Math.PI*t)),leaf ? 0.91 : 0.56);
			const serration=leaf && Math.round(t*12)%2 ? 0.88 : 1;
			const across=side*breadth*width*serration;
			const camber=leaf ? 0.18*length*Math.sin(t*Math.PI)-0.27*Math.abs(across)-0.20*length*t*t :
				length*(0.47*t*t+0.1*Math.abs(side)*width+0.034*Math.sin(4*side+t)*width);
			pos.setXYZ(i,across,camber,t*length);
		}
		shape.computeVertexNormals();
		return shape;
	}
	const place=new T.Object3D();
	function lay(shape:T.BufferGeometry,tone:number,origin:T.Vector3,yaw:number,pitch:number,tilt=0) {
		place.position.copy(origin);
		place.rotation.set(pitch,yaw,tilt,'YXZ');
		place.updateMatrix();
		add(shape,tone,place.matrix);
	}
	const root=new T.Vector3(0,0.036,0);
	const petalTints=[0xb98296,0xd9beb6,0x974f70,0xc9c69c,0xd7b4bb];
	const leafTints=[0x334e32,0x55673c,0x41603f,0x536d43];
	for(let i=0;i<7;i++) {
		const angle=i*2.4+0.37,radius=0.051+0.032*Math.sin(i*1.42);
		const end=new T.Vector3(radius*Math.sin(angle),0.109+0.037*Math.cos(i*1.9),radius*Math.cos(angle));
		const mid=end.clone().multiplyScalar(0.72);
		mid.y=end.y+0.016;
		stem(root,mid,end,0.0017);
		const flower=new T.Object3D();
		flower.position.copy(end);
		flower.rotation.set(0.62+0.57*Math.sin(i*1.7),angle,0.29*Math.cos(i),'YXZ');
		flower.updateMatrix();
		for(let k=0;k<5;k++) {
			const petal=blade(0.029+0.005*Math.cos(i+k),0.015,false);
			petal.rotateX(-0.11*Math.sin(k*2.91)).rotateY(angle+k*2*Math.PI/5);
			add(petal,petalTints[i%petalTints.length]!,flower.matrix);
		}
		for(let k=0;k<10;k++) {
			const a=k*2.4,r=0.0024+0.0011*Math.sqrt(k);
			const pollen=new T.SphereGeometry(0.0014,6,4);
			pollen.scale(0.74,1.6,0.74).translate(r*Math.sin(a),0.0037+0.0009*Math.sin(i+k),r*Math.cos(a));
			add(pollen,0xd4ad58,flower.matrix);
		}
		const leafBase=end.clone().multiplyScalar(0.58);
		leafBase.y=0.078+0.011*Math.sin(i);
		stem(root,leafBase.clone().add(new T.Vector3(0,0.005,0)),leafBase,0.001);
		for(let k=-1;k<=1;k++) lay(blade(0.06+0.013*Math.cos(k*1.5+i),0.009,true),
			leafTints[(i+k+1)%4]!,leafBase,angle+0.56*k,0.26*Math.sin(i+k),0.11*k);
	}
	const bouquet=mergeGeometries(pieces)!;
	for(const piece of pieces) piece.dispose();
	return bouquet;
}
