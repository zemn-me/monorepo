import { seededRandom } from '#root/ts/math/random/seeded.js';
import { branchWood } from './branch-wood.js';
import { fruitShootLeaves, lastYearsWood } from './orchard-growth.js';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as assets from '../assets.js';

const publicAssets: Readonly<Record<string, string>> = assets;

// The source is a fruiting summer tree. At the outside of each woody
// fork, grow the finer extensions that normally sit among its leaf clusters.
function extendAppleSpurs(tree:T.Group, scaffold:T.Mesh[]) {
	tree.updateMatrixWorld(true);
	const tips:T.Vector3[] = [];
	const shoots:T.Matrix4[]=[];
	function leafOut(start:T.Vector3,end:T.Vector3) {
		const growth=end.clone().sub(start);
		const pose=new T.Object3D();
		pose.position.copy(start);
		pose.scale.set(0.61,growth.length(),0.61);
		pose.quaternion.setFromUnitVectors(up,growth.normalize());
		pose.rotateY(shoots.length*2.4);
		pose.updateMatrix();
		shoots.push(pose.matrix);
	}
	const wood=branchWood(4), random=seededRandom(3307);
	const crownOrigin=new T.Vector3(0,0.7,0), up=new T.Vector3(0,1,0);
	for(const branch of scaffold) {
		const pos=branch.geometry.getAttribute('position'), index=branch.geometry.index;
		if(!index) continue;
		const points=Array.from({length:pos.count},(_,i)=>branch.localToWorld(
			new T.Vector3().fromBufferAttribute(pos,i)));
		const radii=points.map(p=>p.distanceToSquared(crownOrigin));
		const outer=new Uint8Array(points.length).fill(1);
		for(let i=0;i<index.count;i+=3) for(let k=0;k<3;k++) {
			const a=index.getX(i+k), b=index.getX(i+(k+1)%3);
			if(radii[a]!<radii[b]!) outer[a]=0;
			else if(radii[b]!<radii[a]!) outer[b]=0;
		}
		const ends=points.filter((p,i)=>outer[i] && p.y>0.95)
			.sort((a,b)=>b.distanceToSquared(crownOrigin)-a.distanceToSquared(crownOrigin));
		for(const root of ends) {
			if (tips.some(other=>other.distanceToSquared(root)<0.15**2)) continue;
			tips.push(root);
			const direction=root.clone().sub(crownOrigin).normalize();
			direction.y=0.05+0.72*random();
			direction.applyAxisAngle(up,0.62*(random()-0.5)).normalize();
			const {elbow,tip}=lastYearsWood(wood,root,direction,0.017+0.012*random(),random);
			leafOut(elbow,tip);
			for(let j=0;j<2;j++) {
				const side=direction.clone().applyAxisAngle(up,(j?1:-1)*(0.44+random()));
				side.y+=0.32*random();
				const at=root.clone().lerp(elbow,0.35+0.5*random());
				const twig=lastYearsWood(wood,at,side.normalize(),0.007+0.004*random(),random);
				leafOut(twig.elbow,twig.tip);
			}
		}
	}
	const growth=new T.Mesh(wood.geometry(),new T.MeshLambertMaterial({color:0x655240}));
	growth.castShadow=growth.receiveShadow=true;
	tree.add(growth);
	const leaf=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
	leaf.userData.orchardLeaf=true;
	const foliage=new T.InstancedMesh(fruitShootLeaves(),leaf,shoots.length);
	shoots.forEach((matrix,i)=>foliage.setMatrixAt(i,matrix));
	foliage.userData.orchardPart='leaves';
	foliage.receiveShadow=true;
	tree.add(foliage);
}

// A leaf card carries several leaves facing different directions. Shade them
// against the crown volume so a single flat card cannot light up as a patch.
function shadeAppleLeaves(geometry: T.BufferGeometry) {
	geometry.computeBoundingBox();
	const box = geometry.boundingBox!;
	const centre = box.getCenter(new T.Vector3()), half = box.getSize(new T.Vector3()).multiplyScalar(0.5);
	const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
	const normal = new T.Vector3(), outward = new T.Vector3();
	const shaded = new T.Float32BufferAttribute(new Float32Array(3 * positions.count), 3);
	for (let i = 0; i < positions.count; i++) {
		outward.fromBufferAttribute(positions, i).sub(centre);
		outward.set(outward.x / Math.max(half.x, 0.001), outward.y / Math.max(half.y, 0.001) + 0.2,
			outward.z / Math.max(half.z, 0.001)).normalize();
		normal.fromBufferAttribute(normals, i).multiplyScalar(0.22).add(outward).normalize();
		shaded.setXYZ(i, normal.x, normal.y, normal.z);
	}
	geometry.setAttribute('normal', shaded);
}

function loadModel(url: string) {
	const manager = new T.LoadingManager();
	// External WebP textures use browser-owned images throughout the specimen collection.
	manager.addHandler(/\.webp$/i, new T.TextureLoader(manager));
	manager.setURLModifier(uri => {
		const image = /(?:^|\/)([a-z0-9_]+)\.webp$/.exec(uri)?.[1];
		return image ? publicAssets[image] ?? uri : uri;
	});
	return new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
}

export function prepareTree(scene:T.Group) {
	// Preserve bark and leaf masks under the same changing outdoor sky
	// as the estate grounds. The source separates wood, foliage and fruit.
	const fruitWood:T.Mesh[]=[];
	scene.traverse(node => {
		if (!(node instanceof T.Mesh)) return;
		const original = node.material as T.MeshStandardMaterial;
		if (original.name === 'apple_twig') fruitWood.push(node);
		if (original.name === 'apple_leaves') shadeAppleLeaves(node.geometry);
		node.material = new T.MeshLambertMaterial({
			color: original.color, map: original.map, vertexColors: original.vertexColors,
			side: original.side, alphaTest: original.alphaTest, transparent: original.transparent,
			alphaToCoverage: original.alphaTest > 0,
		});
		node.userData.orchardPart = original.name.includes('leaves') ? 'leaves' :
			original.name === 'apple' ? 'fruit' : 'wood';
		node.castShadow = node.receiveShadow = true;
		original.dispose();
	});
	if (fruitWood.length) extendAppleSpurs(scene,fruitWood);
	return scene;
}

export async function loadGardenSpecimens() {
	const cattle = Promise.all([loadModel(assets.dairyCowNear), loadModel(assets.dairyCowFar)] as const).catch(() => undefined);
	const [apple, spruce, birch] = await Promise.all(
		[assets.appleTree, assets.norwaySpruce, assets.silverBirch].map(url =>
			loadModel(url).then(model=>prepareTree(model.scene)).catch(() => undefined)
		)
	);
	return {apple, spruce, birch, cattle: await cattle};
}
