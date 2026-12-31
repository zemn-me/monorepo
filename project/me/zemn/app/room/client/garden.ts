import { bakeChamberDecays } from './house-acoustics.js';
import type { ChamberPartitions } from './chamber-visibility.js';
import { type HouseBake } from './partition-bake.js';
import { estateHeight as height } from './estate-height.js';
import { diffuseTransportShader, chamberLight, locateAperture } from './house-lighting.js';
import { fromEstate, librarySite, onEstate, siteYaw, skyYaw } from './estate-site.js';
import { buildEstateLanterns, estateLamps, lanternLight, terrainShadowVertex, terrainVisibility } from './estate-lanterns.js';
import { type HearthRoom, fromStudy, placeAroundStudy, storey, toStudy, surveyGLSL, axis, gableFront, hallWidth, groundFloor, hallDepth, houseOrigin, libraryPoint } from './country-house-plan.js';
import { climateTransition } from './climate-transition.js';
import { cloudShader, nightSky as nightSkyRenderer } from './night-sky.js';
import { coverHalfSpan, fieldworkHalfSpan } from '#root/project/me/zemn/app/room/terrain/farway-relief.js';
import { grazingHerd } from './grazing-herd.js';
import { chimneySmoke, buildValleyCottages } from './valley-cottages.js';
import { valleyScale, bankShelter, fieldSurvey, meadowGate, plantValley, stockGate, stockLaneSurvey, woodlandShade } from './coly-landscape.js';
import { seededRandom } from '#root/ts/math/random/seeded.js';
import { solarGlare } from './solar-glare.js';
import { prepareAlongside, prepareReflection, warmExteriorDetails } from './prepare-view.js';
import { captureReflectionFace } from './cube-reflection.js';
import { branchWood } from './branch-wood.js';
import { fruitShootLeaves, growEspalier, growFruitTree, orchardSpan } from './orchard-growth.js';
import { fruitStore, fruitStoreYaw } from './fruit-store.js';
import { birdBath, flowerDrift, plantBayHedge, plantedBorder } from './bay-hedge.js';
import { fieldHedges } from './field-hedge.js';
import { shell, studyViewDistance, studyWindows } from './room-dimensions.js';
import { buildGardenEntrance, footOfSteps } from './garden-entrance.js';
import { gardenGate, groundMeshSurface, gravelMargin, gravelSurface, travelledGravel } from './garden-path.js';
import * as T from 'three';
import { buildRailway } from './railway.js';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import type { Wind } from './wind.js';
import type { Climate } from './weather.js';

export interface GardenSurfaces {
	washrooms?: readonly T.Object3D[];
	houseBake?: HouseBake | undefined;
	fixtureDepth?: Int32Array;
	filteredDiffuse?: boolean;
	surfaceHeight?: number;
	walnut?: T.Texture;
	wallPaper?: T.Texture;
	floorboards?: T.Texture;
	bathroomPlate?: T.Texture;
	grass: T.Texture;
	fields: T.Texture;
	hay: T.Texture;
	fieldwork: T.Texture;
	haycut: T.Texture;
	lunarAlbedo: T.Texture;
	bankStone: T.Texture;
	bankStoneNormal: T.Texture;
	grassNormal: T.Texture;
	pathNormal: T.Texture;
	path: T.Texture;
	boards: T.Texture;
	slate: T.Texture;
	stone: T.Texture;
	wood: T.Texture;
	brick: T.Texture;
	brickNormal: T.Texture;
	woodland:{bare:T.Texture;leaf:T.Texture;thorn:T.Texture};
}

export type GardenSpecimens = Partial<Record<'apple' | 'spruce' | 'birch', T.Group | undefined>> & {cattle?:Parameters<typeof grazingHerd>[1]};

export function buildGarden(scene: T.Scene, treesBySpecies: GardenSpecimens, surfaces: GardenSurfaces) {
	const grounds = new T.Group(), garden = new T.Group();
	grounds.name = 'South garden';
	grounds.add(garden);
	scene.add(grounds);
	const random = seededRandom(14281);
	const wallZ = -13,
		gateX = 0.45;
	// From the stair foot the walk turns a quarter circle into the gate.
	// Its inner shoulder still has a positive radius at the bend.
	const approach = new T.CurvePath<T.Vector2>();
	const turnRadius = gateX-footOfSteps.x, turnZ = footOfSteps.y-turnRadius;
	approach.add(new T.EllipseCurve(footOfSteps.x,turnZ,turnRadius,turnRadius,Math.PI/2,0,true));
	approach.add(new T.LineCurve(new T.Vector2(gateX,turnZ),new T.Vector2(gateX,wallZ)));
	// The main gravel walk leads through the working orchard. A cart can
	// turn off it to the raised door of the fruit store without blocking it.
	const walkEnd = -49, forkZ = -16, storeThreshold = -26, storeX = 10.8;
	const orchardPathX = (z: number) => {
		const run = Math.max(0,wallZ-z);
		if(run<=16) return gateX-0.025*run**2;
		return T.MathUtils.lerp(gateX-0.025*16**2,meadowGate.centre.x,(run-16)/(wallZ-16-meadowGate.centre.y));
	};
	function sampleOrchard(z:number) {
		const x=orchardPathX(z);
		return {centre:new T.Vector2(x,z),tangent:new T.Vector2(orchardPathX(z-0.01)-x,-0.01).normalize()};
	}
	// One third of the run puts the control points at equal depth intervals.
	// The spur leaves the existing track tangentially and ends normal to the door.
	const thirdRun = (forkZ-storeThreshold)/3, fork = sampleOrchard(forkZ);
	const storeWalk = new T.CubicBezierCurve(
		fork.centre, fork.centre.clone().addScaledVector(fork.tangent,-thirdRun/fork.tangent.y),
		new T.Vector2(storeX+Math.tan(fruitStoreYaw)*thirdRun,storeThreshold+thirdRun), new T.Vector2(storeX,storeThreshold)
	);
	function sampleWalk(section:'approach'|'orchard'|'store', t:number) {
		if (section==='orchard') return sampleOrchard(T.MathUtils.lerp(wallZ,walkEnd,t));
		const curve = section==='store' ? storeWalk : approach;
		return {centre:curve.getPoint(t),tangent:curve.getTangent(t)};
	}
	const storeWalkX = (z:number) => storeWalk.getPoint((forkZ-z)/(forkZ-storeThreshold)).x;
	const storeLane = (x: number,z: number,margin: number) =>
		z<=forkZ && z>=storeThreshold && Math.abs(x-storeWalkX(z))<margin;
	const walkWidth = (z:number,spur:boolean) => {
		if (spur) {
			const t=(forkZ-z)/(forkZ-storeThreshold);
			return 0.86 + 0.36*T.MathUtils.smoothstep(t,0,1/3) + 0.48*T.MathUtils.smoothstep(t,0.6,1);
		}
		return 0.86 + 0.36*T.MathUtils.smoothstep(-z,13,17) - 0.48*T.MathUtils.smoothstep(-z,-forkZ,35);
	};
	const building = new T.Group();
	building.position.set(librarySite.x,0,librarySite.z);
	building.rotation.y=-siteYaw;
	garden.add(building);
	const lanterns=buildEstateLanterns(building);
	const porch=libraryPoint(axis,hallDepth+8);
	const court=onEstate(porch.x,porch.z);
	const grit = gravelSurface(random);
	const grasses = surfaces.grass;
	const store = fruitStore(garden, storeX, height(storeX, storeThreshold), storeThreshold, grit, surfaces);
	const lawn = new T.MeshLambertMaterial({ vertexColors: true, map: grasses, normalMap: surfaces.grassNormal });
	// Sample both wall faces and the penumbra along the foot. The pasture's
	// ordinary one-metre spacing can otherwise miss the contact band entirely.
	const groundRows = Array.from({length:193}, (_,i) => -129+i*212/192);
	for (const inset of [-1.65,-0.75,-0.38,-0.20,-0.13,0.13,0.20,0.38,0.75,1.65])
		groundRows.push(wallZ+inset);
	groundRows.sort((a,b)=>a-b);
	const soil = new T.PlaneGeometry(220, 212, 168, groundRows.length-1);
	soil.rotateX(-Math.PI / 2);
	soil.translate(0, 0, -23);
	// Preserve the working garden's original sample spacing. Give every
	// bearing coverage of the measured rings, then take the outermost
	// strip beyond the far clip even for an eye on the last ridge.
	soil.computeBoundingBox();
	const nativeBounds=soil.boundingBox!.clone();
	const spacingX=soil.parameters.width/soil.parameters.widthSegments;
	const spacingZ=212/192;
	function extendGround(v:number,min:number,max:number,spacing:number) {
		const distance=Math.abs(v), edge=v<0 ? -min : max;
		if (distance<=55) return v;
		if (distance>edge-spacing/2) return Math.sign(v)*310;
		const innerEdge=edge-spacing;
		const t=(distance-55)/(innerEdge-55);
		return Math.sign(v)*(distance+(145-innerEdge)*t*t);
	}
	const vertices = soil.getAttribute('position'),
		colors = [], survey = [], fieldLane = [];
	const color = new T.Color();
	const pastureNoise = new ImprovedNoise();
	for (let i = 0; i < vertices.count; i++) {
		const x=extendGround(vertices.getX(i),nativeBounds.min.x,nativeBounds.max.x,spacingX);
		const z=extendGround(groundRows[Math.floor(i/(soil.parameters.widthSegments+1))]!,nativeBounds.min.z,nativeBounds.max.z,spacingZ);
		vertices.setXYZ(i,x,height(x,z),z);
		soil.getAttribute('uv').setXY(i,x/1.95+0.12*pastureNoise.noise(x*0.23,z*0.23,12),
			z/1.95+0.12*pastureNoise.noise(x*0.23,z*0.23,37));
		// Moss, dormant grass and grazing form irregular patches at several
		// scales. Large parallel swaths belong only to the summer mowing parcel.
		const thatch=0.55*pastureNoise.noise(x*0.24,z*0.24,5)+0.45*pastureNoise.noise(x*0.72,z*0.72,82);
		color.setRGB(0.92+0.26*thatch,0.98-0.08*thatch,0.86-0.11*thatch);
		survey.push(...fieldSurvey(x,z));
		fieldLane.push(...stockLaneSurvey(x,z),0);
		colors.push(color.r, color.g, color.b);
	}
	soil.setAttribute('stockLane',new T.Float32BufferAttribute(fieldLane,3));
	soil.setAttribute('survey', new T.Float32BufferAttribute(survey, 4));
	soil.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
	soil.computeBoundingBox();
	soil.computeVertexNormals();
	const turf = new T.Mesh(soil, lawn);
	turf.userData.staticLandscape = true;
	turf.name = 'Estate pasture';
	turf.receiveShadow = true;
	garden.add(turf);
	const soilCols = soil.parameters.widthSegments + 1;
	// Sample the same two triangles per grid cell that the renderer draws.
	function groundCell(value:number, count:number, coordinate:(i:number)=>number) {
		let low=0, high=count-1;
		while(high-low>1) {
			const mid=(low+high)>>>1;
			if(coordinate(mid)<=value) low=mid;
			else high=mid;
		}
		return low;
	}
	const columnX=(i:number)=>vertices.getX(i), rowZ=(i:number)=>vertices.getZ(i*soilCols);
	// Barycentric weights for the installed pasture triangles, shared by
	// ground contacts and the turf draped over the raised hedge banks.
	function locatePasture(x:number,z:number) {
		const col=groundCell(x,soilCols,columnX), row=groundCell(z,groundRows.length,rowZ);
		const u=(x-columnX(col))/(columnX(col+1)-columnX(col));
		const v=(z-rowZ(row))/(rowZ(row+1)-rowZ(row));
		const i=row*soilCols+col;
		const lower=u+v<=1;
		return {corner:lower ? i : i+soilCols+1, across:lower ? i+1 : i+soilCols, down:lower ? i+soilCols : i+1,
			u:lower ? u : 1-u,v:lower ? v : 1-v};
	}
	function pastureComponent(sample:ReturnType<typeof locatePasture>,attr:T.BufferAttribute|T.InterleavedBufferAttribute,c:number) {
		const a=attr.getComponent(sample.corner,c);
		return a+(attr.getComponent(sample.across,c)-a)*sample.u+(attr.getComponent(sample.down,c)-a)*sample.v;
	}
	function pastureHeight(x:number,z:number) {
		return pastureComponent(locatePasture(x,z),vertices,1);
	}
	const {paving,interior} = buildGardenEntrance(garden, height(footOfSteps.x, footOfSteps.y) + 0.045, building,
		(east,north)=>{
			const point=libraryPoint(east,north);
			const at=onEstate(point.x,point.z);
			return pastureHeight(at.x,at.z);
		},surfaces.walnut,surfaces.houseBake,surfaces.wallPaper,surfaces.bathroomPlate);
	if(surfaces.floorboards) {
		interior.boards.map=surfaces.floorboards;
		interior.boards.color.setHex(0xc2ac92);
	}
	// Opaque walls screen the partitions from both library windows.
	interior.visible=false;
	// Three updates matrices even under invisible groups, including during
	// shadow and reflection draws. Retain the hidden fittings' world poses
	// until their parent moves, then refresh every child on re-entry.
	const studyDoorLeaf=scene.getObjectByName('Study door');
	const updateInteriorMatrices=interior.updateMatrixWorld;
	const hiddenParentMatrix=new T.Matrix4();
	let retainedInterior=false;
	interior.updateMatrixWorld=function(force) {
		if(!this.visible && retainedInterior && this.parent && hiddenParentMatrix.equals(this.parent.matrixWorld)) return;
		updateInteriorMatrices.call(this,force || retainedInterior);
		retainedInterior=!this.visible;
		if(retainedInterior && this.parent) hiddenParentMatrix.copy(this.parent.matrixWorld);
	};
	// A straight footing and a pasture triangle are both linear. The greatest
	// clearance along the footing occurs at an end or a crossed triangle edge.
	function footClearance(a:T.Vector3,b:T.Vector3) {
		const cuts=[0,1], dx=b.x-a.x, dz=b.z-a.z, dy=b.y-a.y;
		function gridCuts(from:number,to:number,count:number,coordinate:(i:number)=>number) {
			const first=groundCell(Math.min(from,to),count,coordinate)+1;
			for(let i=first;i<count && coordinate(i)<Math.max(from,to);i++)
				cuts.push((coordinate(i)-from)/(to-from));
		}
		gridCuts(a.x,b.x,soilCols,columnX);
		gridCuts(a.z,b.z,groundRows.length,rowZ);
		cuts.sort((a,b)=>a-b);
		const gap=(t:number)=>a.y+t*dy-pastureHeight(a.x+t*dx,a.z+t*dz);
		let highest=gap(0);
		for(let i=1;i<cuts.length;i++) {
			const start=cuts[i-1]!,end=cuts[i]!,mid=(start+end)/2;
			highest=Math.max(highest,gap(end));
			const col=groundCell(a.x+mid*dx,soilCols,columnX),row=groundCell(a.z+mid*dz,groundRows.length,rowZ);
			const x=columnX(col),z=rowZ(row),width=columnX(col+1)-x,depth=rowZ(row+1)-z;
			const diagonal=(t:number)=>(a.x+t*dx-x)/width+(a.z+t*dz-z)/depth-1;
			const left=diagonal(start),right=diagonal(end);
			if(left*right<0) highest=Math.max(highest,gap(start+(end-start)*left/(left-right)));
		}
		return highest;
	}
	const {season:colourWoods,thornFoliage,bankMesh,bankTufts,groundHeight} = plantValley(garden,pastureHeight,footClearance,surfaces.woodland,lawn.clone());

	const cottages=buildValleyCottages(garden,pastureHeight,valleyScale);

	const fireSmoke=new Map<HearthRoom,ReturnType<typeof chimneySmoke>>();
	for(const [room,mouth] of interior.flueMouths) {
		const plume=chimneySmoke([{mouth,scale:1}]);
		plume.mesh.name=room+' chimney smoke';
		building.add(plume.mesh);
		fireSmoke.set(room,plume);
	}
	function advanceFireSmoke(room:HearthRoom,level:number,now:number,wind:Wind) {
		fireSmoke.get(room)!.advance(now,wind,level,transition.current.daylight);
	}
	const advanceTrain = buildRailway(garden,pastureHeight);
	const herd=treesBySpecies.cattle && grazingHerd(garden,treesBySpecies.cattle,groundHeight);

	const pathUV = [], marginUV = [];
	const crossSections = 13;
	let walked = 0;
	const lastCentre = footOfSteps.clone();
	const points = [],
		indices = [];
	const walkSegments = 64;
	const spurSegments = 30;
	const spurStart = 25+walkSegments;
	for (let i = 0; i <= spurStart + spurSegments; i++) {
		const {centre,tangent} = i>=spurStart ? sampleWalk('store',(i-spurStart)/spurSegments) :
			i>24 ? sampleWalk('orchard',(i-24)/walkSegments) : sampleWalk('approach',i/24);
		walked += centre.distanceTo(lastCentre);
		lastCentre.copy(centre);
		// A handcart needs turning space at the loading sill. The secondary
		// track narrows as it crosses the worked rows into the hedge.
		const width = walkWidth(centre.y,i>=spurStart) + 0.045*Math.sin(i*0.17) + 0.035*Math.cos(i*0.71);
		// Keep an irregular shoulder on each side of the trodden centre.
		const left = width + random() * 0.065, right = width + random() * 0.065;
		for (let lane = 0; lane < crossSections; lane++) {
			const edge = 2*lane/(crossSections-1)-1;
			const offset = edge * (edge < 0 ? left : right) * (1 + 0.74 * edge ** 4);
			const x = centre.x - tangent.y * offset,
				z = centre.y + tangent.x * offset;
			// Shallow wheel marks follow the walk, with a grassy, raised crown
			// between them. Keep the gravel bed above the underlying soil.
			const rut = Math.exp(-((Math.abs(offset) - 0.42 - 0.035*Math.sin(walked*0.92))**2)/0.018);
			const crown = (1-edge**4)*(0.065 - 0.039*rut + 0.009*Math.sin(walked*2+offset*8));
			points.push(x, pastureHeight(x,z) + 0.008 + crown, z);
			pathUV.push(x * 0.9, z * 0.9);
			marginUV.push(lane/(crossSections-1),walked/3.2);
			if (i && i !== spurStart && lane) {
				const k = i * crossSections + lane, previous = k-crossSections;
				indices.push(previous-1, previous, k-1, k-1, previous, k);
			}
		}
	}
	const gravel = new T.BufferGeometry();
	gravel.setAttribute('position', new T.Float32BufferAttribute(points, 3));
	gravel.setAttribute('uv', new T.Float32BufferAttribute(pathUV, 2));
	gravel.setAttribute('uv1',new T.Float32BufferAttribute(marginUV,2));
	gravel.setIndex(indices);
	// The pier blocks diffuse sky down to its footing even under cloud.
	function pierSky(x:number,z:number) {
		const dx=Math.max(0,Math.abs(Math.abs(x-gateX)-1.22)-0.225);
		const dz=Math.max(0,Math.abs(z-wallZ)-0.225);
		const distance=Math.hypot(dx,dz);
		return 1-0.47*Math.exp(-distance/0.32);
	}
	const snowyPath = [], wornPath = [];
	for (let i = 0; i < points.length / 3; i++) {
		const row = Math.floor(i / crossSections);
		const shoulder = Math.abs(2*(i % crossSections)/(crossSections-1)-1);
		const x = points[i * 3]!, z = points[i * 3 + 2]!;
		const mottling = 0.14 * Math.sin(0.65 * z + 2.7*x) + 0.08 * Math.sin(3.7*z + 7*x);
		const wear = row>=spurStart || z>forkZ ? 0.21 : 0.03;
		const coverage = shoulder === 1 ? 0 : 1;
		const soilAtEdge = shoulder ** 1.45 * (0.63 + 0.13 * Math.sin(z * 2.3));
		const wheel = row>=spurStart || z>forkZ ? 0.13*Math.max(0,1-3*Math.abs(shoulder-1/3)) : 0;
		wornPath.push(0.92 + wear + wheel + mottling*0.29 - soilAtEdge, 0.89 + wear + wheel + mottling*0.29 - soilAtEdge * 0.87,
			0.84 + wear + wheel + mottling*0.29 - soilAtEdge, coverage);
		const drift = shoulder ** 2 * (0.76 + 0.21 * Math.sin(row * 1.83 + i % 7));
		color.setRGB(0.30 + drift * 0.53, 0.25 + drift * 0.59, 0.20 + drift * 0.65);
		snowyPath.push(color.r, color.g, color.b, coverage);
	}
	for (let i=0;i<points.length/3;i++) {
		const contact=pierSky(points[i*3]!,points[i*3+2]!);
		for(let c=0;c<3;c++) {
			wornPath[i*4+c]!*=contact;
			snowyPath[i*4+c]!*=contact;
		}
	}
	const gravelColour = new T.Float32BufferAttribute(wornPath, 4);
	const snowOnGravel = new T.Float32BufferAttribute(snowyPath, 4);
	gravel.setAttribute('color', gravelColour);
	gravel.computeVertexNormals();
	const walk = new T.Mesh(
		gravel,
		new T.MeshLambertMaterial({ map: surfaces.path, normalMap: surfaces.pathNormal, alphaMap: gravelMargin(), vertexColors: true, transparent: true, depthWrite: false })
	);
	walk.material.customProgramCacheKey=()=> 'compacted-gravel';
	walk.material.onBeforeCompile=shader=>{
		shader.fragmentShader=shader.fragmentShader.replace('#include <alphamap_fragment>',`
			#include <alphamap_fragment>
			float edge=abs(vAlphaMapUv.x-0.5)*2.;
			float pressed=1.-smoothstep(0.22,0.48,edge);
			float grit=fract(513.92*sin(dot(floor(vMapUv*43.),vec2(45.3,28.1))))-0.5;
			diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.39,0.33,0.23),0.36*pressed);
			diffuseColor.rgb*=1.+grit*0.39*(1.-smoothstep(0.017,0.062,length(fwidth(vMapUv))));
			diffuseColor.a=mix(diffuseColor.a,1.,pressed);
		`);
	};
	walk.name = 'Orchard gravel walks';
	walk.receiveShadow = true;
	garden.add(walk);

	// Collect leaf positions for each rigid woody crown.
	const pose = new T.Object3D();
	const crowns: T.Matrix4[] = [];
	const trunks: T.Vector3[] = [];
	const birdPerches: T.Vector3[] = [];
	const specimens: T.Group[] = [], seasonal: T.Mesh[] = [];
	// The worked orchard gives way to taller standards on the field boundary.
	// Keep the crown as well as the trunk outside the occupied plan.
	function clearPlantingSite(x:number,z:number) {
		const site=fromEstate(x,z);
		const east=site.z-houseOrigin.z, north=site.x-houseOrigin.x;
		const spread=4.5;
		const local=toStudy(site.x,site.z);
		const westRun=local.x-studyWindows[1].x;
		if(westRun>0 && westRun<24 && Math.abs(local.z-studyWindows[1].z)<3.6+westRun*0.25) return false;
		const southRun=studyWindows[0].z-local.z;
		if(southRun>0 && southRun<16 && Math.abs(local.x-studyWindows[0].x)<2.9+southRun*0.22) return false;
		return !groundFloor.rooms.some(([,w,s,e,n]) =>
			east>w-spread && east<e+spread && north>s-spread && north<n+spread);
	}
	// Keep standards on the grass flanking the west approach. Project
	// to the same curved centreline used to shade the carriage drive.
	function driveVerge(x:number,z:number) {
		const c=Math.cos(siteYaw), s=Math.sin(siteYaw);
		const west=(x-court.x)*s-(z-court.z)*c;
		const north=(x-court.x)*c+(z-court.z)*s;
		const lane=16.5-4.1*T.MathUtils.smoothstep(west,5,19)-0.10*Math.max(0,west-19);
		const shift=west>5 && west<65 && Math.abs(north-lane)<2.8 ? lane+3.6-north : 0;
		return {x:x+shift*c,z:z+shift*s};
	}
	// Deciduous standards beyond the north gate frame the view out from the
	// porch. Register their trunks and seasonal crowns with the other trees.
	const gateStandards=([[-4.6,38,1.7,1.35],[3.8,42.8,-0.6,1.52],[-9.5,45.2,0.28,1.18]] as const)
		.map(([offset,north,yaw,size])=>{
			const site=libraryPoint(axis+offset,north);
			const {x,z}=onEstate(site.x,site.z);
			return [x,z,yaw,size] as const;
		});
	const plantingSites = {
		apple: [[-10.4,-19.8,1.3,0.86],[25,-2,-0.34,0.91]],
		birch: [...gateStandards,[7.3,-36,0.6,0.88],[8.0,-36.4,2.4,0.64],[-16,-47,2.4,0.62],[27,-29,1.3,0.81],[33,16,-1.5,0.74]],
		spruce: [[-28,-52,1.8,0.91],[40,-14,0.6,0.69]],
	} as const;
	for (const species of ['apple','birch','spruce'] as const) {
		const original = treesBySpecies[species];
		if (!original) continue;
		if (species === 'spruce') {
			original.traverse(part => {
				if (part instanceof T.Mesh && part.material.alphaTest > 0) {
					// Mip filtering mixes gaps with needles at the field boundary.
					part.material.alphaTest = 0.24;
					part.material.alphaToCoverage = true;
				}
			});
		}
		for (const [u,v,yaw,size] of plantingSites[species]) {
			const {x,z}=driveVerge(u,v);
			if(!clearPlantingSite(x,z)) continue;
			const tree = original.clone(true);
			tree.position.set(x, groundHeight(x, z), z);
			tree.scale.setScalar(size);
			tree.rotation.y = yaw;
			tree.traverse(node => {
				if(!(node instanceof T.Mesh)) return;
				node.castShadow=true;
				if(node.userData.orchardPart==='leaves' && species==='apple' && node.material.map) {
					node.material.alphaTest=0.53;
					node.material.userData.orchardLeaf=true;
					node.material.alphaToCoverage=true;
				}
				if(node.userData.orchardPart && node.userData.orchardPart !== 'wood') seasonal.push(node);
			});
			garden.add(tree);
			specimens.push(tree);
			trunks.push(tree.position);
		}
	}
	const driftPositions: number[] = [], driftIndices: number[] = [], driftUVs: number[] = [], driftColours: number[] = [];
	const trees: { root: T.Vector3; wood: T.BufferGeometry; crownEnd: number; closeView?: boolean; trained?: boolean }[] = [];
	// Leave the west lawn open between its widely spaced standards.
	for (let i = 0; i < 56; i++) {
		const westOrchard = i >= 46;
		const v = westOrchard ? -12 + random() * 36 : -10 - random() * 55;
		const u = westOrchard ? 11 + random() * 21 : (random() - 0.5) * (18 - v * 0.65);
		const {x,z}=driveVerge(u,v);
		if (
			(!westOrchard && z > wallZ - 3.1) || !clearPlantingSite(x,z) ||
			specimens.some(tree => Math.hypot(tree.position.x - x, tree.position.z - z) < 4.9) ||
			(z> -32 && z< -26 && x>0.8 && x<9.7) ||
			Math.abs(x - orchardPathX(z)) < 3.3 || storeLane(x,z,3.6) ||
			(Math.abs(storeX - x) < 4 && Math.abs(z - storeThreshold + 2) < 5) ||
			(z > -27 && Math.abs(x + 2) < 7)
		)
			continue;
		const root = new T.Vector3(x, groundHeight(x, z), z);
		trunks.push(root);
		const lean = new T.Vector3(
			random() * 0.38 - 0.19,
			1,
			random() * 0.38 - 0.19
		).normalize();
		// Half-standards and standards leave 1.2–2.1 m of clear trunk.
		// https://www.rhs.org.uk/fruit/apples/pruning-new-trees
		const planting = random(), girth = 0.048 + 0.15 * planting;
		const trunkLength = planting < 0.24 ? 0.72 + 0.18*random() :
			planting < 0.68 ? 1.21+0.28*random() : 1.8+0.3*random();
		const wood = branchWood(Math.hypot(x,z)<35 ? 5 : 3);
		const closeView = westOrchard && Math.abs(z) < 8;
		birdPerches.push(growFruitTree(root,lean,trunkLength,girth,i%5===0||i%5===3,random,wood,crowns,closeView));
		// A fruit tree flares into roots before the wood disappears below grade.
		for (let j = 0; j < 5; j++) {
			const angle = j * 2.4 + root.x, radius = girth * (1.6 + 0.36 * Math.cos(j + root.z));
			const foot = root.clone().add(new T.Vector3(radius * Math.cos(angle), -0.13, radius * Math.sin(angle)));
			const throat = root.clone().addScaledVector(lean, girth * 1.48);
			wood.limb(foot, throat, girth * 0.62, girth * 0.48);
		}
		// Low irregular banks of snow overlap the flared roots. The outer
		// ring passes below the terrain so there is no raised circular rim.
		const first = driftPositions.length / 3, sides = 14;
		for (let ring = 0; ring < 3; ring++) {
			for (let j = 0; j < sides; j++) {
				const angle = j * Math.PI * 2 / sides;
				const scallop = 1 + 0.16 * Math.sin(3 * angle + x) + 0.08 * Math.cos(5 * angle + z);
				const r = girth * [0.14, 1.65, 3.9][ring]! * scallop;
				const dx = x + Math.cos(angle) * r, dz = z + Math.sin(angle) * r;
				const lift = [0.14, 0.075, -0.065][ring]! + 0.027 * Math.cos(angle - 1.4);
				driftPositions.push(dx, groundHeight(dx, dz) + lift, dz);
				driftUVs.push(dx * 0.7, dz * 0.7);
				const shade = 0.47 + ring * 0.077 + 0.035 * Math.cos(angle + x);
				driftColours.push(shade * 0.97, shade, shade * 1.025);
				if (ring) {
					const a = first + (ring-1)*sides+j, b = first + (ring-1)*sides+(j+1)%sides;
					driftIndices.push(a, b, a+sides, a+sides, b, b+sides);
				}
			}
		}
		trees.push({ root, wood: wood.geometry(), crownEnd: crowns.length, closeView });
	}
	// A short line of espalier pears flanks the loading spur. The stays,
	// wires and trained arms run obliquely across the view from the house.
	const railStart=new T.Vector3(1.7,0,-27.8), railAxis=new T.Vector3(0.98,0,-0.19).normalize();
	const postMatrices: T.Matrix4[] = [], wireMatrices: T.Matrix4[] = [];
	// Hinge the leaf between two posts on the cartway. The short returns
	// follow the bank line from the posts to the surviving hedge ends.
	const across=meadowGate.right.clone().sub(meadowGate.left).normalize();
	const halfSpan=1.27;
	function gatePoint(run:number,rise:number) {
		const x=meadowGate.centre.x+across.x*run, z=meadowGate.centre.y+across.y*run;
		return new T.Vector3(x,groundHeight(x,z)+rise,z);
	}
	for(const [side,end] of [[-1,meadowGate.left],[1,meadowGate.right]] as const) {
		const bankEnd=meadowGate.centre.distanceTo(end);
		for(const run of [side*halfSpan,side*bankEnd])
			postMatrices.push(orchardSpan(gatePoint(run,-0.06),gatePoint(run,1.34),0.077));
		for(const rise of [0.57,1.02])
			postMatrices.push(orchardSpan(gatePoint(side*halfSpan,rise),gatePoint(side*bankEnd,rise),0.043));
	}
	const hinge=gatePoint(-halfSpan,0);
	const gateRails:T.Matrix4[]=[];
	function rail(from:number,to:number,radius:number) {
		gateRails.push(orchardSpan(gatePoint(-halfSpan,from).sub(hinge),gatePoint(halfSpan,to).sub(hinge),radius));
	}
	for(const rise of [0.30,0.58,0.86,1.16]) rail(rise,rise,0.043);
	rail(0.27,1.18,0.046);
	for(const run of [-halfSpan+0.09,halfSpan-0.09])
		gateRails.push(orchardSpan(gatePoint(run,0.20).sub(hinge),gatePoint(run,1.23).sub(hinge),0.049));
	const timberAt=(run: number,rise: number) => {
		const p=railStart.clone().addScaledVector(railAxis,run);
		p.y=groundHeight(p.x,p.z)+rise;
		return p;
	};

	for (const run of [0,3.3,6.6]) postMatrices.push(orchardSpan(timberAt(run,-0.08),timberAt(run,2.52),0.046));
	for (const rise of [0.68,1.21,1.74,2.27])
		wireMatrices.push(orchardSpan(timberAt(0,rise),timberAt(6.6,rise),0.0045));
	for (const [run,tiers] of [[1.65,4],[4.95,3]] as const) {
		const root=timberAt(run,0);
		root.z+=0.085;
		const wood = branchWood(4);
		growEspalier(root,railAxis,tiers,run,wood,crowns);
		trees.push({root,wood:wood.geometry(),crownEnd:crowns.length,trained:true});
		trunks.push(root);
	}
	// Contact shade anchors the trees beyond the indoor shadow map's coverage.
	const grass = soil.getAttribute('color');
	const terrainContact:number[]=[];
	const snowCover: number[] = [];
	const hayColour = grass.clone();
	// Estimate curvature from the sampled terrain itself. Interpolate the
	// chord at the middle sample so a sloping but planar field stays neutral.
	function sag(i: number, stride: number, axis: 0 | 2) {
		const lo=i-stride, hi=i+stride, a=vertices.getComponent(lo,axis), b=vertices.getComponent(hi,axis);
		return T.MathUtils.lerp(vertices.getY(lo),vertices.getY(hi),(vertices.getComponent(i,axis)-a)/(b-a))-vertices.getY(i);
	}
	for (let i = 0; i < vertices.count; i++) {
		const x = vertices.getX(i),
			z = vertices.getZ(i);
		const pastWall = Math.max(0, Math.abs(x)-22.45, 1.0-Math.abs(x-gateX));
		const wallDistance = Math.hypot(pastWall, Math.max(0,Math.abs(z-wallZ)-0.13));
		const wallHeight = Math.max(0, -height(x,wallZ));
		// View factor of a vertical obstruction above a diffuse, level receiver.
		// The narrow sod at the foot receives roughly half the open sky.
		const wallShade = 0.5 + 0.5*wallDistance/Math.hypot(wallDistance,wallHeight || 0.001);
		let shade = woodlandShade(x,z)*Math.min(wallShade,pierSky(x,z));
		for (const root of trunks) {
			const dx = x - root.x,
				dz = z - root.z;
			if (Math.abs(dx) < 4 && Math.abs(dz) < 4)
				shade = Math.min(
					shade,
					1 - 0.53 * Math.exp(-(dx * dx + dz * dz) * 0.51) - 0.29*Math.exp(-(dx*dx+dz*dz)*3.4)
				);
		}
		terrainContact.push(shade);
		const undulation = 0.73 + 0.06 * Math.sin(2.3*x + 0.8*z) + 0.03 * Math.sin(3*z - x);
		const mantle = undulation * shade * shade;
		snowCover.push(mantle * 0.97, mantle, mantle * 1.025);
		const col=i%soilCols, row=Math.floor(i/soilCols);
		const field=T.MathUtils.smoothstep(Math.hypot(x,z),15,32);
		const hollow=col>=5 && col<soilCols-5 && row>=5 && row<groundRows.length-5 ?
			T.MathUtils.clamp(0.5*(sag(i,5,0)+sag(i,5*soilCols,2)),-0.55,0.82)*field : 0;
		const verge=bankShelter(x,z);
		soil.getAttribute('stockLane').setZ(i,verge);
		// Moist bottoms and the sheltered strip beneath thorn keep a
		// greener sward than the shoulders of the same field.
		const red=grass.getX(i)*shade*(1-0.32*hollow-0.36*verge);
		const green=grass.getY(i)*shade*(1-0.19*hollow-0.24*verge);
		const blue=grass.getZ(i)*shade*(1-0.12*hollow-0.23*verge);
		grass.setXYZ(i,red,green,blue);
		// Cut grass dries in curved swaths in the mowing field. Shorter
		// grazing beside it and the uncut headland against the bank stay green.
		const ley=survey[4*i+3];
		const mowing=ley===0.35 || ley===0.75 ? 1-verge : 0;
		const cross=x*0.74+z*0.67+0.011*(z+8)**2+0.52*Math.sin(0.085*x);
		const rows=0.5+0.5*Math.cos(cross*1.46);
		hayColour.setXYZ(i,red*(1+mowing*(0.03+0.26*rows)),green*(1+mowing*(-0.08+0.11*rows)),
			blue*(1-mowing*(0.13+0.14*rows)));
	}
	soil.setAttribute('skyContact',new T.Float32BufferAttribute(terrainContact,1));
	const snowColour = new T.Float32BufferAttribute(snowCover, 3);
	// Sample the actual shaded pasture, including its surveyed field and UV
	// coordinates, beneath every bank vertex. The same cover switch can then
	// continue grass, cut hay or snow up from the foot of the bank.
	const bankGeometry=bankMesh.geometry, bankPoints=bankGeometry.getAttribute('position');
	const bankSamples=Array.from({length:bankPoints.count},(_,i)=>locatePasture(bankPoints.getX(i),bankPoints.getZ(i)));
	function bankAttribute(source:T.BufferAttribute|T.InterleavedBufferAttribute) {
		const result=new Float32Array(bankPoints.count*source.itemSize);
		for(let i=0;i<bankPoints.count;i++) {
			for(let c=0;c<source.itemSize;c++) result[i*source.itemSize+c]=pastureComponent(bankSamples[i]!,source,c);
		}
		return new T.BufferAttribute(result,source.itemSize);
	}
	for(const name of ['uv','survey','skyContact','stockLane'])
		bankGeometry.setAttribute(name,bankAttribute(soil.getAttribute(name)));
	const bankGrass=bankAttribute(grass),bankHay=bankAttribute(hayColour),bankSnow=bankAttribute(snowColour);
	bankGeometry.setAttribute('color',bankGrass);
	bankGeometry.setAttribute('cutColour',bankHay);
	soil.setAttribute('cutColour',hayColour);

	const banks = new T.BufferGeometry();
	banks.setAttribute('position', new T.Float32BufferAttribute(driftPositions, 3));
	banks.setAttribute('uv', new T.Float32BufferAttribute(driftUVs, 2));
	banks.setAttribute('color', new T.Float32BufferAttribute(driftColours, 3));
	banks.setIndex(driftIndices);
	banks.computeVertexNormals();
	const rootSnow = new T.Mesh(banks, new T.MeshLambertMaterial({color: 0xe6e8e4, vertexColors: true, map: grit}));
	rootSnow.name = 'Orchard root snow';
	rootSnow.receiveShadow = true;
	garden.add(rootSnow);
	const opening = gateX;
	gardenGate(garden, opening, wallZ, surfaces.stone);
	function instanceBatch(
		name: string,
		geo: T.BufferGeometry,
		mat: T.MeshLambertMaterial,
		matrices: T.Matrix4[], tone = random, slots?: number[]
	) {
		const mesh = new T.InstancedMesh(geo, mat, matrices.length);
		mesh.name = name;
		matrices.forEach((m, i) => {
			const slot = slots?.[i] ?? i;
			mesh.setMatrixAt(slot, m);
			mesh.setColorAt(slot, new T.Color().setScalar(0.7 + 0.3 * tone()));
		});
		mesh.castShadow = mesh.receiveShadow = true;
		garden.add(mesh);
		return mesh;
	}
	// Keep distant ground cover outside the view from contributing vertices.
	function batch(name: string, geo: T.BufferGeometry, mat: T.MeshLambertMaterial, matrices: T.Matrix4[]) {
		const cells = new Map<string,T.Matrix4[]>();
		for (const matrix of matrices) {
			const cell = Math.floor(matrix.elements[12]/10)+','+Math.floor(matrix.elements[14]/10);
			const group = cells.get(cell) ?? [];
			group.push(matrix);
			cells.set(cell,group);
		}
		const result = new T.Group();
		garden.add(result);
		for (const group of cells.values()) {
			result.add(instanceBatch(name,geo,mat,group));
		}
		return result;
	}
	// Wrap the brick courses and their matching relief around the wall ends.
	const brickwork = new T.MeshLambertMaterial({
		map: surfaces.brick, normalMap: surfaces.brickNormal, vertexColors: true,
		color: 0xe5decd,
	});
	for (const [left,right] of [[-22.45,opening-1.22],[opening+1.22,22.45]] as const) {
		const width=right-left, mid=(left+right)/2, bottom=-0.94, top=-0.015;
		const masonry=new T.BoxGeometry(width,top-bottom,0.26,Math.ceil(width/0.58),5,1);
		const pos=masonry.getAttribute('position'), norm=masonry.getAttribute('normal'), uv=masonry.getAttribute('uv');
		const colours:number[]=[];
		for (let i=0;i<pos.count;i++) {
			const x=mid+pos.getX(i), y=pos.getY(i)+(bottom+top)/2, z=pos.getZ(i);
			const along=Math.abs(norm.getX(i))>0.5?z:x;
			uv.setXY(i,along/3, (Math.abs(norm.getY(i))>0.5?z:y)/3);
			// Rain splash darkens the foot above the soil; the exposed upper
			// courses dry first. Keep the variation continuous across the joints.
			const wet=1-T.MathUtils.smoothstep(y-height(x,wallZ),0,0.36+0.06*Math.sin(x));
			colours.push(1-0.42*wet,1-0.34*wet,1-0.40*wet);
		}
		masonry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
		const bed=new T.Mesh(masonry,brickwork);
		bed.name='Garden wall';
		bed.position.set(mid,(bottom+top)/2,wallZ);
		bed.castShadow=bed.receiveShadow=true;
		garden.add(bed);
	}
	// Short, twice-weathered clay copings shed rain to both faces. The shoulder
	// projects beyond the brickwork and the bed joints show between the ridges.
	const capSection = new T.Shape();
	capSection.moveTo(-0.19, 0);
	capSection.lineTo(-0.19, 0.055);
	capSection.lineTo(-0.028, 0.123);
	capSection.lineTo(0.028, 0.123);
	capSection.lineTo(0.19, 0.055);
	capSection.lineTo(0.19, 0);
	capSection.closePath();
	const cap = new T.ExtrudeGeometry(capSection, { depth: 1, bevelEnabled: false });
	cap.translate(0, 0, -0.5).rotateY(Math.PI / 2);
	const copings: T.Matrix4[] = [];
	for (const [start, end] of [[-22.45, opening - 1.44], [opening + 1.44, 22.45]] as const) {
		const count = Math.ceil((end - start) / 0.44);
		const length = (end - start) / count;
		for (let i = 0; i < count; i++) {
			const x = start + (i + 0.5) * length;
			pose.position.set(x, -0.016 + 0.004 * Math.sin(4.7 * x), wallZ);
			pose.rotation.set(0.014 * Math.sin(2.8 * x), 0, 0);
			pose.scale.set(length - 0.008, 1, 1);
			pose.updateMatrix();
			copings.push(pose.matrix.clone());
		}
	}
	instanceBatch('Saddleback clay coping', cap,
		new T.MeshLambertMaterial({ color: 0x967a69, map: grit }), copings);
	const bark = new T.MeshLambertMaterial({color: 0x716051});
	bark.customProgramCacheKey=()=> 'orchard-bark';
	bark.onBeforeCompile=shader=>{
		shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
			vec3 p=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
			float furrow=sin(129.*p.x+103.*p.z+2.*sin(3.*p.y+14.*p.x));
			float patches=cos(17.*p.x+22.*p.z+6.*p.y);
			diffuseColor.rgb*=0.83+0.17*patches+0.22*furrow*(1.-smoothstep(0.3,1.,fwidth(furrow)));
		`);
	};
	const chestnut=new T.MeshLambertMaterial({color:0x937e60});
	const splitTimber=new T.CylinderGeometry(0.9,1,1,6);
	instanceBatch('Orchard posts and gate returns',splitTimber,chestnut,postMatrices);
	// The stock lane enters the upper hayfield at a braced timber gate.
	// Bed its posts independently on the slope and hang the rails level.
	const [hingeSide,latchSide]=stockGate;
	const stockBase=Math.max(pastureHeight(hingeSide.x,hingeSide.y),pastureHeight(latchSide.x,latchSide.y));
	const stockRails:T.Matrix4[]=[];
	function stockPoint(at:T.Vector2,rise:number) { return new T.Vector3(at.x,stockBase+rise,at.y); }
	for(const end of stockGate) {
		const base=new T.Vector3(end.x,pastureHeight(end.x,end.y)-0.08,end.y);
		stockRails.push(orchardSpan(base,stockPoint(end,1.07),0.062));
	}
	for(const rise of [0.22,0.43,0.65,0.91])
		stockRails.push(orchardSpan(stockPoint(hingeSide,rise),stockPoint(latchSide,rise),0.033));
	stockRails.push(orchardSpan(stockPoint(hingeSide,0.18),stockPoint(latchSide,0.95),0.04));
	instanceBatch('Upper hayfield gate',splitTimber,chestnut,stockRails,seededRandom(58311));
	// Three finished rolls stand in the cut upper field. The inner rings
	// of the end grain meet the rough shoulder of the bound cylinder.
	const baleRadius=0.35;
	const profile=[0,0.24,0.44,0.63,0.82,0.96,1];
	const endProfile=profile.map(f=>new T.Vector2(f*baleRadius,0.32-0.035*f*f));
	const baleShape=new T.LatheGeometry([...endProfile.map(p=>new T.Vector2(p.x,-p.y)),...endProfile.reverse()],16);
	const balePoints=baleShape.getAttribute('position'), straw:number[]=[];
	for(let i=0;i<balePoints.count;i++) {
		const x=balePoints.getX(i), y=balePoints.getY(i), z=balePoints.getZ(i);
		const ring=Math.hypot(x,z)/baleRadius, bearing=Math.atan2(z,x);
		const light=0.83+0.11*Math.cos(39*ring+bearing)+0.065*Math.sin(7*bearing+11*y);
		straw.push(light,light*(0.92+0.05*ring),light*0.78);
	}
	baleShape.setAttribute('color',new T.Float32BufferAttribute(straw,3));
	baleShape.rotateX(Math.PI/2);
	const rolled:T.Matrix4[]=[];
	for(const [x,z,yaw] of [[61.2,3.8,0.78],[62.7,9.4,-0.37],[60.6,15.4,0.18]] as const) {
		const normal=new T.Vector3(pastureHeight(x-0.25,z)-pastureHeight(x+0.25,z),0.5,
			pastureHeight(x,z-0.25)-pastureHeight(x,z+0.25)).normalize();
		pose.position.set(x,pastureHeight(x,z),z).addScaledVector(normal,baleRadius-0.015);
		pose.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),normal);
		pose.rotateY(yaw); pose.scale.setScalar(1); pose.updateMatrix();
		rolled.push(pose.matrix.clone());
	}
	const bales=instanceBatch('Rolled hay in the upper field',baleShape,
		new T.MeshLambertMaterial({color:0xc6a36e,vertexColors:true}),rolled,seededRandom(574313));

	const gateLeaf=instanceBatch('Meadow field gate',splitTimber,chestnut,gateRails);
	gateLeaf.position.copy(hinge);
	instanceBatch('Espalier wires',new T.CylinderGeometry(1,1,1,4,1,true),new T.MeshLambertMaterial({color:0x595954}),wireMatrices);

	let appleSprays:T.Texture|undefined;
	treesBySpecies.apple?.traverse(part=>{
		if(part instanceof T.Mesh && part.userData.orchardPart==='leaves' && part.material.map)
			appleSprays=part.material.map;
	});
	const leaves=new T.MeshLambertMaterial({map:appleSprays??surfaces.woodland.leaf,
		side:T.DoubleSide,alphaTest:0.45,alphaToCoverage:true});
	// Each annual shoot bends towards three sides of the bud. The Tevy
	// apple atlas supplies the individual leaves and the gaps between them.
	const blades:number[]=[], bladeUV:number[]=[], bladeFaces:number[]=[];
	for(const [j,tile] of [0,4,8].entries()) {
		const az=j*2.4, dx=Math.cos(az), dz=Math.sin(az), offset=blades.length/3;
		for(const [t,rise,width] of [[0,0,0.12],[0.50,0.78,0.24],[1,1.18,0.15]] as const) {
			for(const side of [-1,1]) {
				const reach=t*(0.16+0.20*t);
				blades.push(dx*reach-side*dz*width,rise+j*0.10,dz*reach+side*dx*width);
				const u=side<0 ? 0.02 : 0.98;
				bladeUV.push(appleSprays ? (tile%3+u)/3 : u,appleSprays ? (Math.floor(tile/3)+0.98-0.96*t)/3 : t);
			}
		}
		bladeFaces.push(offset,offset+2,offset+1,offset+1,offset+2,offset+3,
			offset+2,offset+4,offset+3,offset+3,offset+4,offset+5);
	}
	const leafGeometry=new T.BufferGeometry();
	leafGeometry.setAttribute('position',new T.Float32BufferAttribute(blades,3));
	leafGeometry.setAttribute('uv',new T.Float32BufferAttribute(bladeUV,2));
	leafGeometry.setIndex(bladeFaces);
	leafGeometry.computeVertexNormals();
	// Each woody crown and its leaf instances move together. A shear around its
	// planted root bends the whole crown without uploading every twig again.
	let crownStart = 0;
	const closeLeaves=fruitShootLeaves();
	const closeMaterial=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
	leaves.userData.orchardLeaf=closeMaterial.userData.orchardLeaf=true;
	const scatter = seededRandom(29381);
	const green = new T.Color(0xe1e8c7), russet = new T.Color(0xd8a567), bud = new T.Color(0xdbeaab);
	const tint = new T.Color();
	const orchard = trees.map(({root, wood, crownEnd, closeView, trained}) => {
		const branches = new T.Mesh(wood,bark);
		branches.name = 'Orchard branches';
		branches.castShadow = branches.receiveShadow = true;
		// A partial draw should reveal shoots across the tree, even though growth
		// generated all the shoots from each branch together.
		const shoots = crowns.slice(crownStart, crownEnd);
		const slots = Array.from(shoots.keys());
		for (let i = slots.length - 1; i > 0; i--) {
			const j = Math.floor(scatter() * (i + 1));
			[slots[i], slots[j]] = [slots[j]!, slots[i]!];
		}
		const foliage = instanceBatch('Orchard foliage', closeView ? closeLeaves : leafGeometry,
			closeView ? closeMaterial : leaves, shoots, random, slots);
		// Both the renderer and the window aperture culler need the full crown.
		foliage.computeBoundingSphere();
		foliage.computeBoundingBox();
		crownStart = crownEnd;
		const tree = new T.Group();
		garden.add(tree);
		tree.add(branches, foliage);
		tree.matrixAutoUpdate = false;
		return {root, tree, foliage, trained};
	});
	const leafWind={value:new T.Vector2()};
	let nextSway = 0, still = true;
	function sway(now: number, wind: Wind) {
		const climate=transition.current;
		cottages.advanceSmoke(now,wind,climate.temp,climate.daylight);
		herd?.advance(now);
		const calm = Math.hypot(wind.x, wind.z) < 0.01;
		if (now < nextSway || (calm && still)) return;
		still = calm;
		nextSway = now + 50;
		leafWind.value.set(wind.x,wind.z).multiplyScalar(calm ? 0 : 0.0017*(1+0.24*Math.sin(now*0.002)));
		for (const tree of specimens) {
			const gust = calm ? 0 : 0.0018 * (1 + 0.22 * Math.sin(now * 0.0018 + tree.position.x));
			tree.rotation.z = -gust * wind.x;
			tree.rotation.x = gust * wind.z;
		}
		for (const {root, tree, trained} of orchard) {
			if (trained) continue;
			const phase = root.x * 0.31 + root.z * 0.24;
			const response = calm ? 0 : 0.005 + 0.002 * Math.sin(now * 0.0018 + phase);
			const x = response * wind.x, z = response * wind.z;
			tree.matrix.set(1,x,0,-x*root.y, 0,1,0,0, 0,z,1,-z*root.y, 0,0,0,1);
			tree.matrixWorldNeedsUpdate = true;
		}
	}

	plantBayHedge(garden,gateX,wallZ,groundHeight,seededRandom(31841));
	const borders=seededRandom(12731);
	function rooted(x:number,z:number) {
		return new T.Vector3(x,pastureHeight(x,z),z);
	}
	for(const side of [-1,1]) {
		// Alternate drifts of high and low growth with breaks for maintenance.
		const groups=side<0 ? [[0,4.7,1.61],[5.1,2.2,0.89],[7.7,6.3,1.27],[15,4.5,0.79]] as const
			: [[0,2.9,0.93],[3.2,5.1,1.55],[9.6,4.9,0.84],[14.9,4.6,1.43]] as const;
		for(const [start,length,height] of groups) {
			plantedBorder(garden,length,(offset,across)=>{
				const along=start+offset+0.14*Math.sin(offset*4.1+side);
				const centre=wallZ-1.09-0.51*Math.sin(1.52*along+side)-0.32*Math.cos(along*0.61);
				return rooted(gateX+side*(1.76+along),centre+across*(0.97+0.51*Math.sin(2.4*along+side)));
			},borders,height);
		}
	}
	for(const side of [-1,1]) {
		for(const [east,north,span] of [[side>0 ? 7.18 : 6.12,1.53,2.58],[9.72,-1.33,7.76]] as const) {
			plantedBorder(garden,span,(along,across)=>{
				const p=libraryPoint(axis+side*(east+along),north+across+0.19*Math.cos(along*2.3));
				const v=onEstate(p.x,p.z);
				return rooted(v.x,v.z);
			},borders);
		}
	}
	plantedBorder(garden,14,(along,across)=>{
		const p=libraryPoint(-4.15+across-0.38*Math.cos(along*1.46),hallDepth-7+along);
		const v=onEstate(p.x,p.z);
		return rooted(v.x,v.z);
	},borders);
	// Shrubs stand behind the lower flowers in staggered bays.
	const bankGrowth=seededRandom(8126);
	const westBank=seededRandom(2885);
	for(const [start,north,span,size] of [[0.12,-0.41,3.74,1.14],[6.38,-1.04,3.28,1.52],[25.7,-1.5,4.5,1.69],[32.87,-1.48,3.5,1.22]] as const) {
		plantedBorder(garden,span,(along,across)=>{
			const p=libraryPoint(start+along,north+across+0.47*Math.sin(along*2.6));
			const site=onEstate(p.x,p.z);
			return rooted(site.x,site.z);
		},westBank,size);
	}
	for(const [offset,span,reach,vigour] of [[-7.4,2.7,1.4,1.47],[-4.4,2,0.82,1.13],[1.8,3.7,1.5,1.45],[5.2,2.6,1.12,1.71]] as const) {
		plantedBorder(garden,span,(along,across)=>{
			const p=libraryPoint(-3.6-reach*Math.sin(Math.PI*along/span)+across,hallDepth+offset+along);
			const v=onEstate(p.x,p.z);
			return rooted(v.x,v.z);
		},westBank,vigour);
	}
	for(const [centre,depth] of [[-13,1.34],[-9,1.76],[-4,1.27],[6.2,1.53],[12.8,1.21]] as const) {
		plantedBorder(garden,2.9,(along,across)=>rooted(gateX+centre+along-1.45,wallZ+depth*1.77+across+0.54*Math.cos(along*2.1)),bankGrowth,1.51+0.32*Math.sin(centre));
	}
	// Drift low herbs out from the wall around the established shrubs.
	const herbs=seededRandom(7829);
	// Bring shrubs forward in loose groups at the ends of the long beds.
	const thickets=seededRandom(7306);
	for(const [east,north,span,depth] of [[57.8,18.6,5.7,1.54],[49.2,31.8,4.1,1.45],[38.8,8.14,4.6,2.1],[51.1,8.96,3.2,1.2],[58.3,7.64,5.8,2.2],[61.6,7.12,3.3,1.43],[59.4,6.88,2.14,0.87]] as const) {
		plantedBorder(garden,span,(along,across)=>{
			const point=libraryPoint(east+along,north+0.56*Math.cos(along*1.53)+across*depth);
			const site=onEstate(point.x,point.z);
			return rooted(site.x,site.z);
		},thickets,depth);
	}
	// Kitchen herbs against the warm wall, with gaps to reach the
	// scullery and narrow grass alleys between the long beds.
	for(const [start,span,depth] of [[36.6,6.2,1.24],[43.8,3.4,0.8],[48,7.6,1.32],[57.1,5.9,1.04]] as const) {
		plantedBorder(garden,span,(along,across)=>{
			const point=libraryPoint(start+along,10.7-depth*0.58+across*depth+0.23*Math.sin(along+start));
			const site=onEstate(point.x,point.z);
			return rooted(site.x,site.z);
		},herbs);
	}
	for(const [start,span,edge] of [[-8.88,1.8,-8.48],[-6.77,2.4,-8.51],[-7.79,2.7,-0.93]] as const) {
		plantedBorder(garden,span,(along,across)=>rooted(start+along,edge+across+0.26*Math.cos(along*3.07)),herbs);
	}
	for(const [start,span,offset] of [[-15,3.2,1.8],[-6,3,1.56],[3.25,2.9,1.65],[9,4.3,1.91]] as const) {
		plantedBorder(garden,span,(along,across)=>rooted(gateX+start+along,wallZ-offset+across+0.23*Math.cos(along*2.5)),herbs);
	}
	// Clumps of perennials below the hall lights and at the garden returns.
	const drifts=seededRandom(1562);
	for(const [east,north,span] of [[9,17.4,2.9],[12.5,17.8,2.4],[21.3,17.5,3.1],[25.2,17.2,1.8],
		[9,2.15,3.1],[10.4,1.1,1.6],[24.8,1.4,2.6],[25.7,2.6,1.6]] as const) {
		plantedBorder(garden,span,(along,across)=>{
			const point=libraryPoint(east+along,north+across+0.28*Math.cos(3*along+east));
			const site=onEstate(point.x,point.z);
			return rooted(site.x,site.z);
		},drifts);
	}
	// Low planting along the fuel store, leaving the cartway open.
	for(const start of [36.8,42.7,48.9]) {
		plantedBorder(garden,4.5,(along,across)=>{
			const point=libraryPoint(start+along,31.74+across+0.12*Math.cos(2*along));
			const site=onEstate(point.x,point.z);
			return rooted(site.x,site.z);
		},herbs);
	}
	// Continue the clipped field bank as a looser hawthorn margin.
	for(let i=0;i<6;i++) {
		plantedBorder(garden,3.54,(along,across)=>{
			const point=libraryPoint(68.4+0.55*Math.sin(i+along*0.32)+across,10.5+i*3.2+along);
			const site=onEstate(point.x,point.z);
			return rooted(site.x,site.z);
		},herbs);
	}
	// Follow the three free edges of the landing. Leave the handrail
	// and the approach on its east side accessible.
	plantedBorder(garden,6.2,(along,across)=>rooted(-9.18-0.27*along+across,-7.57+along),borders);
	plantedBorder(garden,5.6,(along,across)=>rooted(-8.79+along,-7.87+across),borders);
	// Set out the near garden on the window axes without obscuring the valley.
	function lawnPoint(x:number,z:number) {
		const site=fromStudy(x,z);
		const at=onEstate(site.x,site.z);
		return rooted(at.x,at.z);
	}
	const bloomSeed=seededRandom(1903);
	const west=studyWindows[1].z+0.8;
	birdBath(garden,lawnPoint(11,west),surfaces.stone);
	const flowerBeds=[
		flowerDrift(garden,6.7,(along,across)=>{
			const theta=(along-3.35)/2.25;
			return lawnPoint(11+(2.25+across)*Math.cos(theta),west+(2.25+across)*Math.sin(theta));
		},bloomSeed),
		flowerDrift(garden,5.7,(along,across)=>lawnPoint(0.85+along,-10.3+across-0.17*along+0.25*Math.cos(along)),bloomSeed),
	];
	const updateHedges = fieldHedges(garden,groundHeight,random);

	// Fallen orchard leaves gather in the lee of the wall and along the gravel verge.
	const bedAt = groundMeshSurface(gravel);
	const pavingBounds = new T.Box3();
	for (const flag of paving) {
		flag.updateWorldMatrix(true,false);
		pavingBounds.expandByObject(flag);
	}
	const underfoot = new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
	const surveyPosition=new T.Vector3();
	function surfaceAt(localX:number,localZ:number) {
		const {x,z}=garden.worldToLocal(surveyPosition.set(localX,0,localZ));
		let surfaceY = groundHeight(x,z);
		const bed=bedAt(x,z);
		const gravelTop=bed.walkable>=surfaceY;
		if(gravelTop) surfaceY=bed.walkable;
		surfaceY+=garden.position.y;
		const deck=store.surfaceAt(localX,localZ);
		if(deck && deck.height>=surfaceY) return deck;
		if(x>=pavingBounds.min.x && x<=pavingBounds.max.x && z>=pavingBounds.min.z && z<=pavingBounds.max.z) {
			underfoot.ray.origin.set(localX,pavingBounds.max.y+1,localZ);
			const hit=underfoot.intersectObjects(paving,false).find(h=>h.face && h.face.normal.y>0);
			if(hit && hit.point.y>=surfaceY) return {height:hit.point.y, material:'stone' as const};
		}
		return {height:surfaceY,material:gravelTop ? 'gravel' as const : 'grass' as const};
	}
	// Expose one selection target to the controls. The target is outside the
	// render tree so ordinary scene traversal never triggers this extra ray.
	function floorSurfaceAt(x:number,z:number,feet:number) {
		const site=fromStudy(x,z);
		// Preserve grade-to-threshold transitions elsewhere. In the sunken
		// court a zero clamp would let a visitor skip several treads.
		const y=feet+storey;
		const surface=interior.floorSurfaceAt(site.x,site.z,site.z-houseOrigin.z<hallWidth ? Math.max(0,y) : y);
		return surface && {height:surface.height-storey,material:surface.material};
	}
	function floorAt(x:number,z:number,feet:number) {
		return floorSurfaceAt(x,z,feet)?.height;
	}
	const groundTarget=new T.Object3D();
	const surfacesToPick:T.Object3D[]=[turf,bankMesh,walk,...paving,store.groundTarget];
	groundTarget.raycast=(ray,hits)=>{
		if(interior.visible) {
			const floor=ray.intersectObject(interior,true).find(hit=>{
				const {x,y,z}=hit.point;
				return hit.face && hit.face.normal.y>0.99 && Math.abs(y-(floorAt(x,z,y) ?? Infinity))<0.001;
			});
			if(floor) hits.push({...floor,object:groundTarget});
		}
		const exposed=ray.intersectObjects(surfacesToPick,false).find(hit=>{
			if(hit.object!==store.groundTarget && !(hit.face && hit.face.normal.y>0)) return false;
			if(hit.object===walk && !(hit.uv1 && travelledGravel(hit.uv1.x))) return false;
			const {x,y,z}=hit.point;
			// A grazing ray can pass through a riser and hit a covered top.
			// Use the support under the visitor's foot at this same location.
			return Math.abs(y-surfaceAt(x,z).height)<1e-5;
		});
		if(exposed) hits.push({...exposed,object:groundTarget});
	};
	function scatterSurface(x:number,z:number) {
		const bed = bedAt(x,z);
		return {surfaceY:Math.max(groundHeight(x,z),bed.y), onWalk:Number.isFinite(bed.walkable)};
	}
	const litter: T.Matrix4[] = [];
	const tufts: T.Matrix4[] = [], pebbles: T.Matrix4[] = [];
	for (let i = 0; i < 7200; i++) {
		const t = random();
		const section = i%3===0 ? 'approach' : i%5===0 ? 'store' : 'orchard';
		const {centre:edge,tangent} = sampleWalk(section,t);
		const pebble = i % 7 === 0;
		const offset = (random() < 0.5 ? -1 : 1) * (pebble ?
			walkWidth(edge.y,section==='store')*(0.48 + random()**1.7*0.86) : random() ** 1.55 * 14);
		const x = edge.x - tangent.y * offset, z = edge.y + tangent.x * offset;
		const {surfaceY,onWalk} = scatterSurface(x,z);
		const patch = Math.sin(x * 1.3 + z * 0.7) + Math.sin(x * 2.1 - z * 1.9) * 0.52;
		if (!pebble && patch + random() < 0.24) continue;
		pose.position.set(x, surfaceY + (pebble ? 0 : 0.006), z);
		if (pebble) {
			const size = 0.008 + random() ** 2 * 0.026;
			pose.rotation.set(0, random()*6.28, 0);
			pose.scale.set(size * 1.45, size * 0.63, size);
			pose.updateMatrix();
			pebbles.push(pose.matrix.clone());
		} else if (i % 4 && !onWalk) {
			const size = 0.04 + random() ** 2 * 0.17;
			pose.rotation.set(0, random()*6.28, 0);
			pose.scale.set(size, size * (z < wallZ ? 1 : 0.58), size);
			pose.updateMatrix();
			tufts.push(pose.matrix.clone());
		} else if (!onWalk || random() < 0.22) {
			pose.rotation.set(-Math.PI / 2 + random() * 0.25, 0, random() * 6.28);
			pose.scale.set(0.015 + random() * 0.022, 0.025 + random() * 0.035, 1);
			pose.updateMatrix();
			litter.push(pose.matrix.clone());
		}
	}
	// Rough grass survives the mower around the fruit-tree roots. Vary the
	// breadth and height of each island, leaving lanes for the gardener.
	for (const root of trunks) {
		const reach = 0.7 + random() * 1.6, phase = random() * Math.PI * 2;
		for (let i = 0; i < 92; i++) {
			const a = random() * Math.PI * 2, r = reach * Math.sqrt(random());
			// Flattened leaves catch among the stems on the lee of the bole.
			const leaf = i%4===0;
			const x = root.x + (leaf ? 0.70*r*Math.cos(a)+reach*0.19 : r*Math.cos(a));
			const z = root.z + r*Math.sin(a);
			const {surfaceY,onWalk} = scatterSurface(x,z);
			if (onWalk) continue;
			const size = (0.10 + 0.20*random()) * (1.13 - 0.57*r/reach);
			pose.position.set(x,surfaceY + (leaf ? 0.014 : 0),z);
			if (leaf) {
				pose.rotation.set(-Math.PI/2 + 0.34*(random()-0.5),0,a+phase);
				pose.scale.set(size*0.16,size*0.31,1);
			} else {
				pose.rotation.set(0,a+phase,0);
				pose.scale.set(size,size*(0.75+random()),size);
			}
			pose.updateMatrix();
			(leaf ? litter : tufts).push(pose.matrix.clone());
		}
	}
	// The short turf creeps between stones in irregular colonies along the
	// moist margins. Only the centre receives enough feet to keep it bare.
	for (let patch=0;patch<86;patch++) {
		const {centre,tangent} = sampleWalk('approach',(patch+0.5)/86);
		const side=patch%2 ? 1 : -1, offset=side*(0.61+0.37*(0.5+0.5*Math.sin(patch*6.77)));
		for (let stem=0;stem<5;stem++) {
			const run=0.19*Math.sin(stem*2.5+patch), cross=offset+0.11*Math.cos(stem*3.2+patch);
			const x=centre.x+tangent.x*run-tangent.y*cross, z=centre.y+tangent.y*run+tangent.x*cross;
			const size=0.05+0.075*Math.abs(Math.sin(patch+stem*1.4));
			const {surfaceY,onWalk} = scatterSurface(x,z);
			if (onWalk) continue;
			pose.position.set(x,surfaceY,z);
			pose.rotation.set(0,2.39*(patch+stem),0);
			pose.scale.set(size*1.65,size*0.62,size*1.65);
			pose.updateMatrix(); tufts.push(pose.matrix.clone());
		}
	}
	// The mower leaves a narrow bank at the foot of the wall. Root each clump
	// outside the brick face and keep the break between the gateposts open.
	const verge = seededRandom(5913);
	for (let x=-22.38; x<22.38; x+=0.055+verge()*0.085) {
		if (Math.abs(x-gateX)<1.47) continue;
		const patch = 0.5+0.5*Math.sin(1.7*x+2*Math.sin(0.73*x));
		for (let clump=0;clump<2+4*patch;clump++) {
			const z=wallZ+0.135+0.048*verge()+0.26*verge()**3;
			const xx=x+0.09*(verge()-0.5), size=0.035+(0.027+0.11*patch)*verge();
			const {surfaceY,onWalk}=scatterSurface(xx,z);
			if(onWalk) continue;
			pose.position.set(xx,surfaceY,z);
			pose.rotation.set(0,2*Math.PI*verge(),0);
			pose.scale.set(size*0.91,size,size);
			pose.updateMatrix();
			tufts.push(pose.matrix.clone());
		}
	}
	// Short irregular groups interrupt the west lawn. The mower passes
	// farther from masonry, leaving taller leaves along the stair cheeks.
	for(let clump=0;clump<610;clump++) {
		const nearSteps=clump<62;
		const x=nearSteps ? footOfSteps.x-verge()*1.75 : 3.6+verge()*15;
		const z=nearSteps ? footOfSteps.y+(clump%2 ? -1 : 1)*(0.85+verge()*0.23) : -11+verge()*23;
		for(let shoot=0;shoot<3;shoot++) {
			const xx=x+0.15*(verge()-0.5), zz=z+0.15*(verge()-0.5);
			const {surfaceY,onWalk}=scatterSurface(xx,zz);
			if(onWalk || (nearSteps && Math.abs(zz-footOfSteps.y)<0.86)) continue;
			const size=0.07+0.095*verge();
			pose.position.set(xx,surfaceY,zz);
			pose.rotation.set(0,2*Math.PI*verge(),0);
			pose.scale.set(size*1.35,size*(nearSteps?0.86:0.42),size*1.35);
			pose.updateMatrix(); tufts.push(pose.matrix.clone());
		}
	}
	for(const [x,z,size] of bankTufts) {
		const y=groundHeight(x,z);
		pose.position.set(x,y,z);
		pose.rotation.set(0,2*Math.PI*verge(),0);
		pose.scale.set(size,size*1.35,size);
		pose.updateMatrix(); tufts.push(pose.matrix.clone());
	}
	const grassBlades: number[] = [], bladeTones: number[] = [];
	// Two older leaves bend out of each tussock; three short young blades
	// stand between them and can each use a single triangle.
	for (let i = 0; i < 5; i++) {
		const angle = i*2.4, x = Math.cos(angle), z = Math.sin(angle);
		const h = 0.48+0.40*random(), spread = 0.36+0.24*random();
		const blade = (run: number, rise: number, width: number, light: number) => {
			grassBlades.push(x*run-z*width,rise,z*run+x*width);
			bladeTones.push(light*0.96,light,light*0.87);
		};
		const base = (side: number) => blade(0.05,0,side*0.025,0.68);
		const joint = (side: number) => blade(spread*0.46,h*0.81,side*0.021,0.88);
		if (i<2) {
			base(-1); base(1); joint(-1);
			joint(-1); base(1); joint(1);
			joint(-1); joint(1); blade(spread,h*0.68,0,0.86);
		} else {
			base(-1); base(1); blade(spread*0.42,h,0,0.91);
		}
	}
	const tuftGeometry = new T.BufferGeometry();
	tuftGeometry.setAttribute('position', new T.Float32BufferAttribute(grassBlades, 3));
	tuftGeometry.setAttribute('color',new T.Float32BufferAttribute(bladeTones,3));
	tuftGeometry.computeVertexNormals();
	const grassMaterial=new T.MeshLambertMaterial({color:0x838852,vertexColors:true,side:T.DoubleSide});
	const pebbleMaterial=new T.MeshLambertMaterial({color:0x988d76});
	grassMaterial.customProgramCacheKey=()=> 'wet-meadow-grass';
	pebbleMaterial.customProgramCacheKey=()=> 'wet-verge-gravel';
	const grassTufts = batch('Meadow grasses', tuftGeometry, grassMaterial, tufts);
	batch('Verge gravel', new T.IcosahedronGeometry(1, 0), pebbleMaterial, pebbles);

	const leafShape = new T.Shape();
	leafShape.moveTo(0, -1);
	leafShape.quadraticCurveTo(-1, 0, 0, 1);
	leafShape.quadraticCurveTo(1, 0, 0, -1);
	const fallen = batch(
		'Leaves on the orchard walk',
		new T.ShapeGeometry(leafShape, 3),
		new T.MeshLambertMaterial({ color: 0x795737, side: T.DoubleSide }),
		litter
	);
	const litterCells = fallen.children.filter((part): part is T.InstancedMesh => part instanceof T.InstancedMesh);
	for (const mesh of litterCells) {
		mesh.castShadow = false;
		mesh.computeBoundingSphere();
		mesh.computeBoundingBox();
	}
	// The study sun has a tightly framed shadow map for the window muntins.
	// A zero-radiance directional light records the larger outdoor shadow field
	// without adding a second source of sunlight inside the room.
	const gardenSun = new T.DirectionalLight(0x000000, 0);
	gardenSun.name = 'Garden sun shadows';
	const focus=toStudy(-3,25);
	gardenSun.target.position.set(focus.x,3-storey,focus.z);
	gardenSun.castShadow = true;
	// Centimetre-scale ironwork at the wicket disappears into a pasture-wide
	// PCF kernel. Cover the east wing and orchard within the same shadow texture.
	gardenSun.shadow.mapSize.set(3072, 3072);
	gardenSun.shadow.radius = 0.42;
	Object.assign(gardenSun.shadow.camera, { left: -42, right: 42, top: 40, bottom: -40, near: 0.1, far: 104 });
	gardenSun.shadow.camera.updateProjectionMatrix();
	gardenSun.shadow.normalBias = 0.011;
	gardenSun.shadow.bias = -0.00009;
	gardenSun.shadow.autoUpdate = false;
	grounds.add(gardenSun, gardenSun.target);
	let shadowSeason = '', shadowLeafCover:number|undefined;
	const shadowDirection = new T.Vector3();

	const houseMaterials=new Set<T.Material>();
	building.traverse(part=>{
		if(part instanceof T.Mesh && part.material instanceof T.MeshStandardMaterial) houseMaterials.add(part.material);
	});
	const {shader:houseLighting,texture:apertureLighting,depthRow,sourcePower,primaryOffset,setOpening,setLampPower,setRoomPower}=chamberLight(interior.windows,surfaces.fixtureDepth,surfaces.filteredDiffuse,surfaces.surfaceHeight);
	interior.userData.setLampPower=setLampPower;
	interior.userData.setRoomPower=setRoomPower;
	interior.userData.setEstatePower=lanterns.setPower;
	for(const washroom of surfaces.washrooms ?? []) washroom.userData.setRoomPower=setRoomPower;
	interior.curtainLighting.update=setOpening;
	for(const [window,fraction] of interior.curtainOpenings) setOpening(window,fraction);
	// The first GPU upload must include the complete architectural light atlas.
	apertureLighting.clearUpdateRanges();
	const outdoorMaterials = new Set<T.MeshLambertMaterial | T.MeshBasicMaterial | T.MeshStandardMaterial>();
	garden.traverse(part => {
		if (
			part instanceof T.Mesh && part.material.colorWrite &&
			(part.material instanceof T.MeshLambertMaterial || part.material instanceof T.MeshBasicMaterial || (part.material instanceof T.MeshStandardMaterial && (houseMaterials.has(part.material) || part.material.userData.masonry)))
		)
			outdoorMaterials.add(part.material);
	});
	for(const room of surfaces.washrooms ?? []) room.traverse(part=>{
		if(part instanceof T.Mesh && part.material instanceof T.MeshStandardMaterial) {
			houseMaterials.add(part.material);
			outdoorMaterials.add(part.material);
		}
	});
	// Linear radiance of the moonless sky. The same hemisphere is visible
	// above the skyline, illuminates the ground and scatters through distant air.
	const rainWet = {value:0};
	const nightSky = { value: new T.Color() }, daylight = { value: 1 };
	const gardenSolar = { value: new T.Vector3() }, beamColour = { value: new T.Color() };
	const fieldImage={value:surfaces.fields}, fieldwork={value:surfaces.fieldwork}, haySeason={value:0};
	const daySky = { value: 1 }, exposedFields = {value: 1}, leyTone = {value:new T.Color()};
	lawn.customProgramCacheKey = () => 'Coly Valley pasture';
	bankMesh.material.customProgramCacheKey = () => 'Devon bank facing';
	thornFoliage.customProgramCacheKey=()=>'Hawthorn in wind';
	thornFoliage.userData.wind=true;
	for (const material of outdoorMaterials) {
		const indoors=houseMaterials.has(material);
		if(indoors) {
			const originalKey=material.customProgramCacheKey();
			material.customProgramCacheKey=()=>originalKey+'-house';
		}
		if(material.userData.exposed) {
			const key=material.customProgramCacheKey();
			material.customProgramCacheKey=()=>key+(material.userData.orchardLeaf ? '-leaf-snow' : '-snow');
		}
		const terrainShadows=material===lawn || material===bankMesh.material;
		const ground=terrainShadows || material===walk.material || material===grassMaterial || material===pebbleMaterial;
		const customize = material.onBeforeCompile.bind(material);
		material.onBeforeCompile = (shader, renderer) => {
			customize(shader, renderer);
			if (ground || material.userData.exposed) {
				shader.uniforms.rainWet=rainWet;
				shader.fragmentShader='uniform float rainWet;\n'+shader.fragmentShader;
			}
			shader.uniforms.estatePower=lanterns.power;
			shader.uniforms.roofPower=interior.userData.roofPower;
			if(material===thornFoliage) {
				shader.uniforms.leafWind=leafWind;
				shader.vertexShader='uniform vec2 leafWind;\n'+shader.vertexShader.replace('#include <begin_vertex>',
					'#include <begin_vertex>\ntransformed.xz += uv.y*uv.y*leafWind*(0.8+0.2*sin(position.z));');
			}
			shader.uniforms.nightSky = nightSky;
			shader.uniforms.daylight = daylight;
			// Three applies fog after grading. Convert the night horizon with the
			// current target's transform, including the linear reflection cubes.
			shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
				#ifdef USE_FOG
					vec3 exteriorHaze = fogColor;
					if (daylight < 1.0) {
						vec3 horizon = nightSky;
						#ifdef TONE_MAPPING
							horizon = toneMapping(horizon);
						#endif
						exteriorHaze = mix(linearToOutputTexel(vec4(horizon,1.0)).rgb,fogColor,daylight);
					}
					${T.ShaderChunk.fog_fragment.replace('fogColor','exteriorHaze')}
				#endif`);
			if (material instanceof T.MeshBasicMaterial) {
				// Contact shading under furniture and cattle is unlit.
				// Its daytime tint must not emit light against the moonless pasture.
				shader.fragmentShader = 'uniform vec3 nightSky; uniform float daylight;\n' + shader.fragmentShader.replace(
					'#include <opaque_fragment>', 'outgoingLight *= daylight;\n#include <opaque_fragment>'
				);
				return;
			}
			if(material.userData.exposed) {
				shader.uniforms.bareSurface=exposedFields;
				shader.fragmentShader='uniform float bareSurface;\n'+shader.fragmentShader;
			}
			shader.uniforms.houseApertures={value:apertureLighting};
			shader.uniforms.receiverLamps={value:apertureLighting.userData.receiverLamps};
			shader.uniforms.houseMeshBase={value:apertureLighting.userData.meshBase ?? 0};
			shader.uniforms.receiverMin={value:apertureLighting.userData.receiverMin};
			shader.uniforms.receiverMax={value:apertureLighting.userData.receiverMax};
			const visibility=diffuseTransportShader(depthRow,!!surfaces.fixtureDepth,surfaces.filteredDiffuse,!!(apertureLighting.userData.slots || apertureLighting.userData.receiverSlots));
			shader.uniforms.gardenSolar = gardenSolar;
			shader.uniforms.beamColour = beamColour;
			shader.uniforms.daySky = daySky;
			shader.vertexShader = 'varying vec3 exteriorNormal;\n' + shader.vertexShader.replace(
				'#include <defaultnormal_vertex>',
				'#include <defaultnormal_vertex>\nexteriorNormal = inverseTransformDirection(transformedNormal, viewMatrix);'
			);
			if(material instanceof T.MeshStandardMaterial) {

				shader.uniforms.houseApertures={value:apertureLighting};
				// Supply the local irradiance before Three evaluates its physical BRDF.
				// The study and the rest of the house share specular, roughness,
				// metalness, sheen and the filtered room environment.
				if(material.userData.stoneRelief) {
					shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`
						#include <normal_fragment_maps>
						normal=normalize(normal-mat3(viewMatrix)*relief);
					`);
				}
				if(material.userData.exposed) {
					shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
						#include <color_fragment>
						float snow=(1.-bareSurface)*smoothstep(0.45,0.97,normalize(exteriorNormal).y);
						diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.79,0.83,0.89),snow);
						diffuseColor.rgb*=1.-.28*rainWet*smoothstep(.5,.97,normalize(exteriorNormal).y);
					`).replace('#include <roughnessmap_fragment>',`
						#include <roughnessmap_fragment>
						roughnessFactor=mix(roughnessFactor,.22,rainWet*smoothstep(.5,.97,normalize(exteriorNormal).y));
					`);
				}
				shader.fragmentShader=visibility+lanternLight(false)+
					'varying vec3 exteriorNormal; uniform float daylight,daySky; uniform vec3 nightSky,gardenSolar,beamColour;\n'+
					shader.fragmentShader.replace('void main() {',houseLighting+'\n'+locateAperture+'void main() {')
					.replace('#include <lights_fragment_begin>', `
						vec3 world=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
						vec3 n=inverseTransformDirection(normal,viewMatrix);
							localFinish=material;
							localNormal=normal;
							localView=isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
							localClearcoat=vec3(0.);
							#ifdef USE_CLEARCOAT
								localClearcoat=clearcoatNormal;
							#endif
							float contact,windowWash,shaft;
							vec3 lamps=roomLight(${surveyGLSL("world")},vec3(-n.x,n.y,n.z),vec3(-gardenSolar.x,gardenSolar.y,gardenSolar.z),shaft,contact,windowWash);
					`+T.ShaderChunk.lights_fragment_begin
						// Most study spotlights contribute exactly zero beyond their
						// beam. Skip their BRDF, including fully shadowed fragments.
						.replaceAll('RE_Direct( directLight,','if(any(notEqual(directLight.color,vec3(0.)))) RE_Direct( directLight,')
						.replace(
						'getDirectionalLightInfo( directionalLight, directLight );',
						'getDirectionalLightInfo( directionalLight, directLight ); if(lamps.r>0.) directLight.color*=reededAperture ? shaft : min(1.,shaft);'
					).replace(
						'rectAreaLight = rectAreaLights[ i ];',
						'rectAreaLight = rectAreaLights[ i ]; if(roofInterior) rectAreaLight.color=vec3(0.); else locateAperture(rectAreaLight,UNROLLED_LOOP_INDEX,-vViewPosition,n);'
					).replace('RE_Direct_RectArea( rectAreaLight,',
						'if(any(greaterThan(rectAreaLight.color,vec3(0.)))) RE_Direct_RectArea( rectAreaLight,'
					)).replace('#include <lights_fragment_maps>', `
						vec3 beforeEnvironment=irradiance;
						#include <lights_fragment_maps>

						if(daylight<0.45) irradiance+=estateLight(${surveyGLSL("world")},vec3(n.z,n.y,-n.x))*(1.-smoothstep(0.02,0.45,daylight));
						{

							if(lamps.r>0.) {
								// Catalogue output is constant while the fitting is switched on.
								vec3 sky=(roofInterior ? 0. : daySky)*vec3(0.87,0.94,1.)*(0.13*roomExposure*mix(.18,1.,roomSkyFraction)+windowWash/(1.+0.22*windowWash));
								if(hallInterior || furnishedInterior || hearthShade<1.) {
									reflectedLight.directDiffuse*=contact;
									reflectedLight.directSpecular*=contact;
								}
								reflectedLight.directSpecular+=localHighlights;
								// The environment probe includes open sky. Reduce its diffuse
								// and specular fill by the solid angle of sky visible locally.
								{
									float exposure=contact*(0.10+0.60*windowWash/(0.62+windowWash));
									irradiance=contact*PI*sky+lamps+(irradiance-beforeEnvironment)*exposure;
									radiance*=0.12+0.88*exposure;
								}
							} else {
								vec3 site=${surveyGLSL("world")};
								irradiance+=roomTransport(vec3(site.z-(${houseOrigin.z.toFixed(4)}),site.y,site.x-(${houseOrigin.x.toFixed(4)}))).rgb;
							}
						}
						totalEmissiveRadiance*=roofInterior ? 1. : 1.-daylight;
					`);
				return;
			}
			if(material instanceof T.MeshLambertMaterial) {
				// The pasture and exterior finishes evaluate their own outgoing
				// radiance below. Avoid compiling a complete second lighting
				// path whose result was overwritten before writing the pixel.
				for(const chunk of ['lights_lambert_fragment','lights_fragment_begin','lights_fragment_maps',
					'lights_fragment_end','aomap_fragment','envmap_fragment'])
					shader.fragmentShader=shader.fragmentShader.replace('#include <'+chunk+'>','');
				shader.fragmentShader=shader.fragmentShader.replace(
					'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
					'vec3 outgoingLight;'
				);
			}
			if(terrainShadows) {
				shader.vertexShader=visibility+'\nvarying vec3 terrainReturn;\n'+terrainVisibility+shader.vertexShader.replace('#include <project_vertex>',`
						#include <project_vertex>
						vec3 site=${surveyGLSL('(modelMatrix*vec4(transformed,1.)).xyz')};
						${terrainShadowVertex}
						terrainReturn=roomTransport(vec3(site.z-(${houseOrigin.z}),site.y,site.x-(${houseOrigin.x}))).rgb;
					`);
			}
			shader.fragmentShader = (terrainShadows ? 'varying vec3 terrainReturn;\n'+terrainVisibility+lanternLight(true) : visibility+lanternLight(false))+'varying vec3 exteriorNormal; uniform float daylight, daySky; uniform vec3 nightSky, gardenSolar, beamColour;\n' + shader.fragmentShader.replace(
				'#include <opaque_fragment>',
				`float sunVisibility = 1.0;
				#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
				#pragma unroll_loop_start
				for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
					if (${material.userData.reflectingPane ? "false" : "receiveShadow"} && dot(directionalLights[ i ].color, vec3(1.0)) == 0.0) {
						DirectionalLightShadow shade = directionalLightShadows[ i ];
						vec4 coord = vDirectionalShadowCoord[ i ];
						vec2 uv = coord.xy / coord.w;
						float border = min(min(uv.x, uv.y), min(1.0-uv.x, 1.0-uv.y));
						sunVisibility = mix(1.0, getShadow(directionalShadowMap[ i ], shade.shadowMapSize,
							shade.shadowIntensity, shade.shadowBias, shade.shadowRadius, coord), smoothstep(0.0,0.06,border));
					}
				}
				#pragma unroll_loop_end
				#endif
				#if defined(FLAT_SHADED) || defined(USE_NORMALMAP_TANGENTSPACE)
				vec3 n = inverseTransformDirection(normal * faceDirection, viewMatrix);
				${material===lawn ? 'n=normalize(mix(n,exteriorNormal,0.72*turfBlend));' : ''}
				#else
				vec3 n = normalize(exteriorNormal);
				#endif
				${material.userData.exposed ? `
					float snow=(1.0-bareSurface)*smoothstep(0.45,0.97,n.y);
					diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.79,0.83,0.89),snow);
				` : ''}
				// Cosine-weighted fraction of the upper hemisphere seen by this face.
				float skyView = 0.5 + 0.5 * clamp(n.y,-1.0,1.0);
				outgoingLight = diffuseColor.rgb * (daySky * mix(vec3(0.30,0.28,0.23),vec3(0.80,0.89,1.0),0.5+0.5*n.y) + sunVisibility * beamColour * max(dot(n,gardenSolar),0.0) * ${material.userData.leadedPane ? '0.12' : '1.0'});
				${material.userData.orchardLeaf ? 'outgoingLight+=diffuseColor.rgb*daySky*vec3(0.19,0.25,0.14)*skyView;' : ''}
				${!ground && material.userData.exposed && !material.userData.orchardLeaf ? `
				float film=rainWet*smoothstep(.50,.97,n.y);
				float grazing=1.-abs(dot(normalize(vViewPosition),normal));
				outgoingLight=outgoingLight*(1.-.37*film)+vec3(.71,.78,.83)*daySky*film*(.021+.979*pow(grazing,5.));
				` : ''}
				// Downward-facing surfaces receive the weaker ground bounce.
				outgoingLight += clamp(diffuseColor.rgb,0.0,1.0) * nightSky * (1.0-daylight) * mix(0.14,1.0,skyView);
				outgoingLight += totalEmissiveRadiance * (1.0-daylight);
				${material instanceof T.MeshLambertMaterial ? `
					vec3 sitePoint=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
					vec3 bounceSite=${surveyGLSL("sitePoint")};
					vec3 electricReturn=${terrainShadows ? 'terrainReturn' : `roomTransport(vec3(bounceSite.z-(${houseOrigin.z}),bounceSite.y,bounceSite.x-(${houseOrigin.x}))).rgb`};
					outgoingLight+=(diffuseColor.rgb/PI)*electricReturn;
					if(daylight<.45) outgoingLight+=(diffuseColor.rgb/PI)*estateLight(${surveyGLSL("sitePoint")},vec3(n.z,n.y,-n.x))*(1.-smoothstep(0.02,0.45,daylight));
				` : ''}
				${ground ? `
				// Darken the porous substrate under every source, including
				// lanterns. Reflect the sky and sun using the fine surface normal.
				if(rainWet>0.) {
					vec2 water=${terrainShadows ? 'groundWater' : material===grassMaterial ? 'vec2(.67,.28)' : 'vec2(.83,.39)'};
					float saturation=rainWet*water.x*${material===grassMaterial ? '1.' : 'smoothstep(-.15,.8,normalize(exteriorNormal).y)'};
					vec3 sight=normalize(vViewPosition);
					vec3 reflectedSky=inverseTransformDirection(reflect(-sight,normal),viewMatrix);
					float rim=1.-clamp(abs(dot(sight,normal)),0.,1.);
					float fresnel=.021+.979*rim*rim*rim*rim*rim;
					float polish=water.y;
					float skyWeight=smoothstep(-.35,.24,reflectedSky.y);
					vec3 skyLight=vec3(.71,.78,.83)*daySky+nightSky*(1.-daylight);
					float glint=pow(max(0.,dot(reflectedSky,gardenSolar)),mix(12.,92.,polish));
					vec3 sheen=skyLight*skyWeight+sunVisibility*beamColour*glint*max(n.y,0.);
					outgoingLight*=1.-.42*saturation;
					outgoingLight+=sheen*saturation*mix(.14,1.,polish)*mix(.032,fresnel,polish);
				}
				` : ''}
				#include <opaque_fragment>`
			);
			if (material===lawn || material===bankMesh.material) {
				shader.uniforms.fieldImage = fieldImage;
				shader.uniforms.fieldwork = fieldwork;
				shader.uniforms.hayImage = {value:surfaces.hay};
				shader.uniforms.hayWork = {value:surfaces.haycut};
				shader.uniforms.haySeason = haySeason;
				shader.uniforms.exposedFields = exposedFields;
				shader.uniforms.leyTone = leyTone;
				shader.vertexShader = 'attribute vec3 cutColour; uniform float haySeason, exposedFields; attribute float skyContact; varying float fieldContact; attribute vec4 survey; attribute vec3 stockLane; varying float fieldVerge; varying vec4 fieldSurvey, meadowGround;\n'+shader.vertexShader.replace(
					'#include <begin_vertex>','#include <begin_vertex>\nfieldSurvey=survey; fieldContact=skyContact; meadowGround=vec4(position.xz,stockLane.xy); fieldVerge=stockLane.z;').replace(
					'#include <color_vertex>', '#include <color_vertex>\nif (haySeason > 0.0 && haySeason < 1.0) vColor.rgb = mix(vColor.rgb,cutColour,haySeason*exposedFields);');
				shader.fragmentShader = `
					float cartTrack(vec2 p,vec2 start,vec2 end) {
						vec2 line=end-start;
						float t=clamp(dot(p-start,line)/dot(line,line),0.,1.);
						return length(p-start-t*line)-1.22;
					}
					float driveJunction(float a,float b) {
						float shoulder=max(1.0-abs(a-b),0.0);
						return min(a,b)-0.25*shoulder*shoulder;
					}
					float gravelNoise(vec2 uv) {
						vec2 cell=floor(uv),f=fract(uv);
						f=f*f*(3.0-2.0*f);
						vec4 h=dot(cell,vec2(127.1,311.7))+vec4(0.0,127.1,311.7,438.8);
						vec4 grit=fract(sin(h)*43758.5453);
						return mix(mix(grit.x,grit.y,f.x),mix(grit.z,grit.w,f.x),f.y)-0.5;
					}
				`+'vec2 groundWater=vec2(.68,.19); float turfBlend=0.0; varying float fieldContact, fieldVerge; varying vec4 fieldSurvey, meadowGround; uniform vec3 leyTone; uniform sampler2D fieldImage, fieldwork, hayImage, hayWork; uniform float exposedFields, haySeason;\n'+shader.fragmentShader.replace(
					'#include <map_fragment>', `#include <map_fragment>
					// A midspring observation retains field boundaries without long winter
					// shadows. Unlit turf in shaded pixels still returns diffuse skylight.
					if(exposedFields>0.0 && fieldSurvey.z>0.0) {
						vec4 field = texture2D(fieldImage, fieldSurvey.xy);
						// The detailed 1.8 km survey uses the same centre and axes as
						// the full Sentinel observation. Fade out before its outer rim.
						vec2 closeUV=(fieldSurvey.xy-0.5)*vec2(${coverHalfSpan[0]/fieldworkHalfSpan},${coverHalfSpan[1]/fieldworkHalfSpan})+0.5;
						float reach=max(abs(closeUV.x-0.5),abs(closeUV.y-0.5));
						vec2 parcelUV=clamp(closeUV,0.0,1.0);
						vec3 parcels=texture2D(fieldwork,parcelUV).rgb;
						if(haySeason>0.0 && haySeason<1.0) {
							field=mix(field,texture2D(hayImage,fieldSurvey.xy),haySeason);
							parcels=mix(parcels,texture2D(hayWork,parcelUV).rgb,haySeason);
						}
						field.rgb=mix(field.rgb,parcels,1.0-smoothstep(0.43,0.49,reach));
						vec3 albedo = vec3(0.019,0.029,0.015) + 3.7 * field.rgb;
						float sward=dot(diffuseColor.rgb,vec3(0.21,0.72,0.07));
						albedo *= 0.78 + 0.58*smoothstep(0.045,0.48,sward);
						// Interpolated weights on a triangle straddling the imagery edge
						// may still be positive outside the surveyed rectangle.
						vec2 edge = min(fieldSurvey.xy, vec2(1.0)-fieldSurvey.xy);
						float inside = step(0.0,min(edge.x,edge.y));
						diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * albedo * fieldContact, 0.91 * inside * field.a * fieldSurvey.z * exposedFields);
						// The cattle graze one sward, while hay lies in windrows on
						// the neighbouring plot.
						float localField=smoothstep(0.06,0.13,fieldSurvey.w)*smoothstep(0.0,0.53,fieldSurvey.z);
						float upperHay=1.0-smoothstep(0.015,0.11,abs(fieldSurvey.w-0.75));
						float lowerHay=1.0-smoothstep(0.015,0.11,abs(fieldSurvey.w-0.35));
						float hayfield=max(lowerHay,upperHay)*haySeason*(1.0-smoothstep(0.2,0.82,fieldVerge));
						float localGrain=clamp(2.85*sward+0.67,0.71,1.31);
						float across=dot(meadowGround.xy,vec2(0.74,0.67))+0.011*pow(abs(meadowGround.y+8.0),2.0)+0.52*sin(meadowGround.x*0.085);
						across=mix(across,meadowGround.x-0.33*meadowGround.y+0.009*meadowGround.y*meadowGround.y,upperHay);
						float passes=across/mix(0.96,0.71,upperHay);
						float ridge=0.5+0.5*cos(6.283*passes);
						float rowContrast=1.0-smoothstep(0.23,0.77,fwidth(passes));
						float turned=0.5+0.5*cos(6.283*passes/3.0);
						vec3 meadow=mix(vec3(0.105,0.154,0.054),vec3(0.234,0.197,0.090),hayfield);
						meadow*=localGrain*(1.0+hayfield*(rowContrast*(0.56*pow(ridge,3.0)-0.16)+0.15*(turned-0.5)));
						diffuseColor.rgb=mix(diffuseColor.rgb,meadow*fieldContact,localField*0.54);
						// Two wheel marks follow the downhill side of the bank.
						// The grass remains between the wheels and at the field gate.
						float wheel=abs(abs(meadowGround.z-1.24)-0.36);
						float worn=(1.0-smoothstep(0.055,0.18+0.04*localGrain,wheel))*smoothstep(0.45,1.8,meadowGround.w);
						diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.161,0.129,0.080)*localGrain*fieldContact,0.80*worn);
					}
					if(abs(meadowGround.x)<26.0 && abs(meadowGround.y)<32.0) {
						float growth=gravelNoise(meadowGround.xy*0.43)+0.42*gravelNoise(meadowGround.xy*2.3);
						float edgeFade=1.-smoothstep(0.77,1.,max(abs(meadowGround.x)/26.,abs(meadowGround.y)/32.));
						diffuseColor.rgb*=1.+edgeFade*exposedFields*growth*vec3(0.45,0.32,0.17);
					}
					// Carry the gravel drive over the same triangles as the lawn so it
					// follows the contours all the way from the drive to the gate.
					if (meadowGround.y>-32.0 && meadowGround.y<62.0) {
						vec2 court=mat2(${Math.sin(siteYaw)},${Math.cos(siteYaw)},-${Math.cos(siteYaw)},${Math.sin(siteYaw)})*(meadowGround.xy-vec2(${court.x},${court.z}));
						// The yard opens eastward onto a gravel return. Preserve the
						// original turf inside the bench instead of the distant hay rows.
						vec2 office=vec2(18.-court.x,24.+court.y);
						vec2 limits=abs(office-vec2(50.,21.))-vec2(15.,13.);
						float yardGrass=1.-smoothstep(0.,24.,length(max(vec2(0.),limits))+0.82*gravelNoise(office*0.54));
						vec2 turf=office*mat2(0.37,0.51,-0.51,0.37);
						vec2 warp=vec2(gravelNoise(turf),gravelNoise(turf.yx+2.7));
						turfBlend=yardGrass;
						float lawnTone=0.89+0.12*warp.x+0.17*gravelNoise(6.7*turf+1.9*warp)
							+0.23*gravelNoise(office*mat2(8.7,-5.4,5.4,8.7)+warp);
						float grassGrain=gravelNoise(office*vec2(25.,16.)+2.7*warp);
						lawnTone*=0.92+0.17*grassGrain+0.11*gravelNoise(office*4.8);
						float meadow=gravelNoise(office*0.21+warp*0.29);
						lawnTone*=1.+0.31*meadow+0.16*gravelNoise(office*1.6+0.68*warp);
						float shoulder=1.-smoothstep(8.,31.,length(max(vec2(0.),limits)));
						diffuseColor.rgb*=1.+shoulder*(0.37*grassGrain+0.075*warp.x);
						diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.09,0.132,0.046)*lawnTone*fieldContact,yardGrass*exposedFields);
						// Pass through the central gate before turning west.
						// Measure across one continuous centreline so verge and wheel
						// wear never cross the joins between the straights and arc.
						vec2 elbow=court-vec2(5.0,11.5);
						float lane=court.y-16.5+4.1*smoothstep(5.0,19.0,court.x)+0.10*max(0.0,court.x-19.0);
						float across=elbow.y<0. && elbow.x<0. ? -court.x :
							(elbow.x<0. ? length(elbow)-5.0 : lane);
						float approach=max(abs(across)-1.58,max(10.5-court.y,court.x-65.0));
						float spur=max(abs(court.y+0.14*court.x)-1.35,max(-20.0-court.x,court.x+6.0));
						float yard=max(abs(court.x+21.0)-2.8,abs(court.y-1.1)-2.4);
						float edge=driveJunction(approach,driveJunction(spur,yard));
						// Keep stone positions on the ground. Fade subpixel grains to their
						// mean before they can sparkle as the viewer moves.
						vec2 courtMouth=vec2(55.95,27.);
						vec2 turnOut=vec2(57.6,28.2);
						vec2 eastBend=vec2(57.45,33.97);
						vec2 westBend=vec2(36.3,34.7);
						float returnLane=cartTrack(office,turnOut,eastBend);
						float crossLane=cartTrack(office,eastBend,westBend);
						// Join the approach beyond the gate. The turnout curves
						// clear of the coping before running along the north lawn.
						vec2 fork=vec2(34.8,39.7);
						float junction=cartTrack(office,westBend,fork);
						float northLane=cartTrack(office,fork,vec2(12.95,40.5));
						junction=driveJunction(junction,northLane);
						float entry=cartTrack(office,courtMouth,turnOut);
						edge=driveJunction(edge,driveJunction(driveJunction(entry,returnLane),driveJunction(crossLane,junction)));
						// A narrow gravel walk from the west terrace steps,
						// along the inside of the garden wall to the wicket.
						// The garden wall runs on the orchard axes, oblique to the house.
						vec2 wicket=vec2(${gateX},${wallZ+1.14});
						vec2 bend=vec2(15.49,wicket.y);
						float westWalk=min(cartTrack(meadowGround.xy,vec2(17.47,-2.99),bend),
							cartTrack(meadowGround.xy,bend,wicket));
						edge=min(edge,westWalk+0.59);
						// Fan the orchard walk out to the straight steps beside the bay.
						float apron=cartTrack(office,vec2(13.73,1.71),vec2(15.94,1.18));
						edge=min(edge,apron);
						float footprint=length(fwidth(court));
						float fine=gravelNoise(court*31.0)*(1.0-smoothstep(0.012,0.058,footprint));
						float coarse=gravelNoise(court*16.0)*(1.0-smoothstep(0.05,0.18,footprint));
						float drift=gravelNoise(court*1.8);
						float wheel=min(abs(approach+0.86),abs(spur+0.68));
						wheel=min(wheel,abs(min(min(crossLane,returnLane),junction)+0.61));
						edge+=0.083*warp.x+0.13*coarse;
						float worn=(1.0-smoothstep(0.05,0.32,wheel+drift*0.12))*smoothstep(0.0,0.55,-edge);
						float value=0.47+0.36*fine+0.21*coarse+0.09*drift-0.075*worn;
						float verge=smoothstep(-0.55,-0.04,edge+0.14*drift);
						vec3 grit=vec3(max(0.09,value*0.78+0.04*coarse+0.025*drift))*(1.-0.46*verge);
						float cover=1.0-smoothstep(-0.13,0.12,edge+0.21*coarse+0.13*drift);
						diffuseColor.rgb=mix(diffuseColor.rgb,grit*vec3(0.77,0.65,0.52)*fieldContact,cover*exposedFields);
						// The axial flag walk continues across the lawn to the gate.
						float axial=max(abs(court.x)-1.06,abs(court.y-2.85)-7.85);
						float crossWalk=max(abs(court.y-2.6)-0.87,abs(court.x)-15.9);
						float path=min(axial,crossWalk);
						vec2 course=vec2(court.x/0.71,court.y/0.58);
						course.x+=0.5*mod(floor(course.y),2.);
						vec2 flag=fract(course+0.013*coarse);
						float ageing=fract(413.71*sin(dot(floor(course),vec2(5.72,13.36))));
						// Filter each mortar bed separately at grazing angles. Derive
						// the footprint before the discontinuous half-bond offset.
						vec2 widthUV=fwidth(vec2(court.x/0.71,court.y/0.58));
						vec2 gapUV=min(flag,1.-flag);
						vec2 mortar=mix(1.-smoothstep(vec2(0.014),vec2(0.053),gapUV),vec2(0.067),
							smoothstep(vec2(0.022),vec2(0.17),widthUV));
						float joint=(1.-mortar.x)*(1.-mortar.y);
						// Damp gravel scatters the reflection. Water on the flags
						// retains a smoother sky image, broken at mortar joints.
						// Reuse the turf grain and wheel ruts so highlights stay
						// registered to the ground without a separate wetness map.
						groundWater=vec2(.58+.21*meadow+.12*drift,.13+.14*grassGrain);
						groundWater=mix(groundWater,vec2(.80+.16*worn,.30+.26*worn),cover);
						groundWater=mix(groundWater,vec2(.95,joint*(.71+.15*drift+.12*ageing)),1.-smoothstep(-.025,.025,path));
						vec3 paving=vec3(0.42,0.37,0.30)*(0.38+0.45*joint+0.19*coarse+0.13*fine+0.18*drift+0.21*ageing);
						diffuseColor.rgb=mix(diffuseColor.rgb,paving*(0.79-0.31*smoothstep(-0.24,0.,path))*fieldContact,exposedFields*(1.0-smoothstep(-0.025,0.025,path)));
						vec2 tree=abs(court-vec2(13.775,5.07))-vec2(3.625,1.95);
						// The library shadow map covers the orchard. Bake the
						// blocked skylight along the more distant court footings.
						float gate=max(abs(abs(court.x)-9.1)-6.9,abs(court.y-10.2)-0.6);
						float wing=max(abs(abs(court.x)-13.84)-4.16,max(court.y+1.08,-office.y));
						float bed=max(abs(abs(court.x)-13.8)-4.12,abs(office.y+1.)-0.43);
						wing=min(wing,bed+0.31+0.38*drift);
						float border=abs(abs(court.x)-9.1)-6.9;
						float hedge=max(border,abs(court.y-11.0)-0.65);
						vec2 pierEdge=abs(vec2(abs(court.x)-2.21,court.y-10.6))-0.505;
						float pier=max(pierEdge.x,pierEdge.y);
						diffuseColor.rgb*=mix(0.27,1.,smoothstep(-0.05,0.63,pier));
						float offset=abs(court.x);
						float cluster=min(abs(offset-3.6),min(abs(offset-7.9),abs(offset-13.8)));
						float roots=length(vec2(max(0.,cluster-1.12),court.y-11.36))-0.24;
						vec2 bank=meadowGround.xy-vec2(${gateX},${wallZ});
						float shrubs=max(abs(abs(bank.x)-11.2)-9.58,abs(bank.y+0.62+0.17*sin(bank.x*1.52))-0.72);
						float wallBase=max(abs(bank.x)-22.45,max(1.04-abs(bank.x),abs(bank.y)-0.14));
						diffuseColor.rgb*=mix(0.31,1.,smoothstep(-0.03,0.93,wallBase+0.13*drift));
						float vergeShade=max(abs(abs(office.x-18.)-13.96)-4.06,abs(office.y+1.12)-0.84);
						float frontBed=max(abs(abs(office.x-18.)-13.96)-4.06,abs(office.y-${(gableFront+0.91).toFixed(3)})-0.72);
						shrubs=min(shrubs,min(frontBed,vergeShade)+0.24*drift);
						float bedOffset=abs(office.x-18.);
						float clump=min(abs(bedOffset-10.9),min(abs(bedOffset-13.4),abs(bedOffset-16.7)));
						shrubs=min(shrubs,length(vec2(clump,office.y-24.8))-0.98+0.19*drift);
						vec2 landing=abs(meadowGround.xy-vec2(-6.06,-5.36))-vec2(2.55,2.14);
						float terraceEdge=max(landing.x,landing.y);
						float westPaving=max(abs(office.x+1.72)-1.72,abs(office.y-16.)-6.85);
						float marginBed=min(min(terraceEdge,westPaving),min(max(abs(office.x-50.)-14.38,abs(office.y-14.6)-3.75),abs(office.x+0.55)+max(0.,abs(office.y-4.3)-4.)));
						float hedgeBed=max(abs(abs(bank.x)-11.3)-9.25,abs(bank.y+0.37)-1.43-0.54*sin(bank.x*1.22));
						marginBed=min(marginBed,hedgeBed+0.28*warp.x);
						// Sweep the kitchen border out beneath both outer shrub groups.
						vec2 herbBed=(office-vec2(61.8,8.7))/vec2(3.43,3.01);
						vec2 herbReturn=(office-vec2(41.,9.5))/vec2(3.54,3.87);
						float kitchenBed=max(abs(office.x-50.)-14.2,abs(office.y-10.9)-2.79-0.52*cos(office.x*0.49));
						marginBed=min(marginBed,kitchenBed);
						marginBed=min(marginBed,2.6*(min(length(herbBed),length(herbReturn))-1.));
						float soilBand=(1.-smoothstep(-0.33,1.04,marginBed+0.64*drift+0.29*grassGrain-0.17*coarse))*smoothstep(-0.79,-0.47,westWalk);
						diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.113,0.084,0.046)*(0.73+0.38*coarse+0.29*fine),soilBand*0.73*exposedFields);
						terraceEdge=min(terraceEdge,westPaving);
						float stores=max(abs(office.x-45.)-9.,abs(office.y-29.5)-1.5);
						float kitchen=max(abs(office.x-50.)-14.,abs(office.y-14.6)-3.4);
						float margin=0.43+0.18*sin(office.x*1.16)+0.19*gravelNoise(office*2.3);
						float ironFoot=1.;
						${estateLamps.filter(lamp=>!lamp.projection).map(lamp=>{
							const base=onEstate(lamp.x,lamp.z);
							return `ironFoot=min(ironFoot,length(meadowGround.xy-vec2(${base.x.toFixed(4)},${base.z.toFixed(4)})));`;
						}).join('\n')}
						diffuseColor.rgb*=mix(0.42,1.,smoothstep(0.06,0.53,ironFoot+0.04*drift));
						float dampSoil=1.-smoothstep(-0.21,0.79,min(roots,shrubs)+0.32*drift);
						diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.054,0.064,0.024)*(0.87+0.38*coarse),0.55*dampSoil*exposedFields);
						groundWater=mix(groundWater,vec2(.92,.08),max(soilBand,dampSoil));
						float shadow=min(min(stores,kitchen)-1.42*margin,min(min(terraceEdge,shrubs),min(min(pier,roots),min(length(tree)-0.66,min(hedge,min(gate,wing))))));
						diffuseColor.rgb*=mix(0.37,1.0,smoothstep(-0.21,1.23,shadow+0.09*coarse));
					}
					diffuseColor.rgb *= mix(vec3(1.0),leyTone,(0.42+0.58*fieldSurvey.w)*exposedFields);`);
			}
			if(material===bankMesh.material) {
				shader.uniforms.bankStone={value:surfaces.bankStone};
				shader.uniforms.bankStoneNormal={value:surfaces.bankStoneNormal};
				shader.vertexShader='attribute vec2 stoneUV; attribute vec4 stoneFacing; varying vec2 rockUV; varying vec4 facing;\n'+shader.vertexShader.replace(
					'#include <begin_vertex>','#include <begin_vertex>\nrockUV=stoneUV; facing=stoneFacing;');
				shader.fragmentShader='varying vec2 rockUV; varying vec4 facing; uniform sampler2D bankStone,bankStoneNormal;\n'+shader.fragmentShader.replace(
					'#include <color_fragment>',`#include <color_fragment>
					float mantle=(1.0-exposedFields)*smoothstep(0.37,0.88,normalize(exteriorNormal).y);
					float rockWeight=facing.w*(1.0-mantle);
					vec3 stone=texture2D(bankStone,rockUV).rgb*diffuse*facing.rgb;
					diffuseColor.rgb=mix(diffuseColor.rgb,stone,rockWeight);`).replace(
					'#include <normal_fragment_maps>',`#include <normal_fragment_maps>
					#ifdef USE_NORMALMAP_TANGENTSPACE
						vec3 rockNormal=texture2D(bankStoneNormal,rockUV).xyz*2.0-1.0;
						rockNormal.xy*=0.53;
						mat3 rockFrame=getTangentFrame(-vViewPosition,nonPerturbedNormal,rockUV);
						normal=normalize(mix(normal,normalize(rockFrame*rockNormal),rockWeight));
					#endif`);
			}
		};
	}
	const celestial = nightSkyRenderer(skyYaw);
	const transition = climateTransition(celestial);
	const uniforms = {
		...celestial.uniforms,
		lunarAlbedo: {value: surfaces.lunarAlbedo},
		sunColor: {value:new T.Color()},
		day: daylight,
		nightSky,
		warm: { value: 0 },
		beam: { value: 1 },
	};
	const glare=solarGlare(uniforms);
	scene.add(glare.glare);
	const sky = new T.Mesh(
		new T.SphereGeometry(1, 40, 20),
		new T.ShaderMaterial({
			side: T.BackSide,
			depthWrite: false,
			uniforms,
			vertexShader: `varying vec3 sight; void main(){sight=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position=p.xyww;}`,
			fragmentShader: `varying vec3 sight;uniform vec3 solar,nightSky,sunColor;uniform float day,warm,beam,night,solarRadius,solarVisibility,moonRadius,lunarLux,meteorLight;
		uniform vec3 moon,moonSun,moonNorth,meteorHead,meteorTail;
		uniform sampler2D lunarAlbedo;
		${cloudShader}
		void main(){vec3 d=normalize(sight);float alt=max(d.y,0.);vec3 sky=mix(vec3(.61,.74,.84),vec3(.105,.32,.68),sqrt(alt));
		float towardsSun=dot(normalize(d.xz+vec2(.0001)),normalize(solar.xz+vec2(.0001)))*.5+.5;
		sky=mix(sky,sunColor,warm*exp(-5.*alt)*(.12+.8*towardsSun*towardsSun));float field=cloudField(d);
		// Reserve display headroom around the solar disc on clear days.
		// Keep the diffuse exposure of an overcast sky and the twilight colours.
		// Rayleigh phase and the forward aerosol lobe vary across the whole
		// vault. Optical depth along the view and sunlight paths increases at low elevations.
		float cosine=clamp(dot(d,solar),-1.,1.);
		float air=1./max(.10,solar.y+.035);
		float viewAir=1./max(.12,alt+.07);
		float hazePath=1.-exp(-.105*min(air,viewAir));
		float forward=pow(max(0.,cosine),5.);
		vec3 zenith=vec3(.052,.19,.54)*(.70+.30*cosine*cosine);
		vec3 horizon=mix(vec3(.35,.56,.86),vec3(.96,.77,.54),hazePath*forward);
		vec3 clear=mix(zenith,horizon,exp(-4.25*alt));
		clear+=sunColor*pow(forward,3.)*(.045+.26*hazePath);
		sky=mix(sky,clear,(1.-cloud)*day*(1.-warm));
		float cover=cloudCover(field);
		sky=mix(sky,mix(vec3(.32,.39,.46),vec3(.9,.89,.84),field),cover);
		// Chord distance on the celestial sphere. Both apparent radii vary with observer distance.
		float angle=length(d-solar), radius=solarRadius;
		float pixel=max(length(fwidth(d)),.00001);
		float disc=1.-smoothstep(radius-.5*pixel,radius+.5*pixel,angle);
		float mu=sqrt(max(0.,1.-angle*angle/(radius*radius)));
		// Forward scattering by aerosols has a narrow peak and a broader tail.
		// The longer path towards the horizon and thin cloud broaden the aureole.
		float haze=.55*(1.-smoothstep(.02,.45,solar.y))+.45*cloud;
		float inner=angle/mix(.006,.015,haze), outer=angle/mix(.055,.095,haze);
		float wing=1./(1.+outer*outer);
		float aureole=mix(.85,2.2,haze)/(1.+inner*inner)+(.34+.28*haze)*wing*sqrt(wing);
		// A high radiance source has a short overexposed shoulder just outside
		// the limb; keep its scale tied to the apparent solar radius.
		float limbDistance=max(0.,angle/radius-1.);
		float clearNoon=smoothstep(.09,.24,solar.y)*(1.-cloud);
		aureole*=1.-.58*clearNoon;
		aureole+=5.*(1.-smoothstep(.08,.58,limbDistance))*clearNoon;
		float clearSky=1.-cover;
		// The near sides of clouds scatter ambient and lunar light. Use the
		// same patch of cloud that attenuates each star behind it.
		float moonlight=max(0.,moon.y)*lunarLux/.27;
		vec3 cloudGlow=vec3(.012,.013,.015)*(.6+.8*field+2.*moonlight);
		vec3 light=mix(nightSky+cover*cloudGlow,sky,day);
		// Project the visible lunar hemisphere and light its surface from the Sun.
		vec3 offset=d-moon;
		float lunarAngle=length(offset);
		float lunarDisc=1.-smoothstep(moonRadius-.5*pixel,moonRadius+.5*pixel,lunarAngle);
		// At totality the subpixel edges can overlap in a wide-angle view.
		float visibleDisc=solarVisibility>0. ? max(disc-lunarDisc,0.) : 0.;
		light+=beam*sunColor*(36.*visibleDisc*(.42+.58*mu)*clearSky*clearSky+
			aureole*clearSky*solarVisibility);
		// During totality the faint outer corona remains beyond the lunar limb.
		if(solarVisibility<1.) light+=beam*sunColor*.18*(1.-solarVisibility)*(1.-lunarDisc)*clearSky*exp(-max(0.,angle/radius-1.)*2.);
		float above=smoothstep(-.002,.025,d.y);
		if(lunarDisc>0.){
			vec3 radial=(offset-moon*dot(offset,moon))/max(.0001,moonRadius);
			vec3 normal=normalize(radial-moon*sqrt(max(0.,1.-dot(radial,radial))));
			float lit=max(0.,dot(normal,moonSun));
			// NASA LROC equirectangular colour, centred on the near side.
			vec3 east=normalize(cross(moon,moonNorth));
			vec3 north=cross(east,moon);
			vec2 uv=vec2(.5+atan(dot(normal,east),-dot(normal,moon))/6.2831853,
				.5+asin(clamp(dot(normal,north),-1.,1.))/3.14159265);
			float lod=log2(max(1.,float(textureSize(lunarAlbedo,0).x)*pixel/(6.2831853*moonRadius)));
			// Divide by the projected near-side mean in linear RGB to retain
			// the disc's existing exposure and tint across phases.
			vec3 albedo=textureLod(lunarAlbedo,uv,lod).rgb/vec3(.413,.391,.383);
			light+=above*lunarDisc*clearSky*albedo*vec3(1.,.95,.84)*(.014*night+2.8*pow(lit,.62));
		}
		if(meteorLight>0.){
			vec3 trail=meteorHead-meteorTail;
			float along=clamp(dot(d-meteorTail,trail)/max(dot(trail,trail),1.e-8),0.,1.);
			float dist=length(d-mix(meteorTail,meteorHead,along));
			float width=max(.0006,.65*fwidth(dist));
			light+=above*clearSky*meteorLight*along*exp(-dist/width)*vec3(2.2,2.0,1.8);
		}
		gl_FragColor=vec4(light,1.);
		#include <tonemapping_fragment>
		#include <colorspace_fragment>
		}`,
		})
	);
	sky.name = 'Solar sky';
	sky.frustumCulled = false;
	// The sky projects to the far plane. Shade it after opaque surfaces
	// have filled the depth buffer and before transparency is composited.
	sky.renderOrder = 1e6;
	sky.raycast = () => {};
	garden.add(sky, celestial.points);
	prepareAlongside(sky, celestial.points);
	const origin=fromEstate(0,0);
	garden.position.set(origin.x,0,origin.z);
	garden.rotation.y=siteYaw;
	placeAroundStudy(garden);
	// A ray leaving either study window must stay beyond that window's
	// plane. Group fixed bays on the blind side of both planes. They remain
	// available to shadows, reflection probes and the open study door.
	const courtSide=new T.Group();
	const house=interior.rainGlazing.house;
	house.updateWorldMatrix(true,true);
	const bounds=new T.Box3();
	function fixedExterior(mesh:T.Object3D) {
		return mesh instanceof T.Mesh && !mesh.children.length && !(mesh instanceof T.SkinnedMesh) &&
			!mesh.morphTargetInfluences && mesh.frustumCulled && mesh.visible &&
			!Array.isArray(mesh.material) && !mesh.material.userData.wind && !(mesh.material instanceof T.ShaderMaterial);
	}
	for(const bay of [...house.children]) {
		if(bay instanceof T.Group) {
			if(bay===interior || !bay.visible || !bay.children.length || !bay.children.every(fixedExterior)) continue;
		} else if(!(bay instanceof T.InstancedMesh) || !fixedExterior(bay)) continue;
		bounds.setFromObject(bay);
		if(bounds.max.x<shell.west-.4 && bounds.min.z>shell.south+.4) courtSide.add(bay);
	}
	house.add(courtSide);
	courtSide.visible=false;
	courtSide.name = "Screened courtyard elevations";
	const fog = new T.Fog(new T.Color(), 14, 76);
	scene.fog = fog;
	// A window-height probe captures the same garden for refraction and polished fittings.
	const probeScene = new T.Scene();
	probeScene.fog = fog;
	// A first-bounce capture samples zero incident radiance. Give it the
	// same environment-map layout as the completed reflection probes.
	const blackFace=new T.DataTexture(new Uint8Array([0,0,0,255]),1,1);
	const firstBounce=new T.CubeTexture(Array(6).fill(blackFace));
	firstBounce.needsUpdate=true;
	probeScene.environment=firstBounce;
	const probeSun = new T.DirectionalLight(),
		probeSky = new T.HemisphereLight();
	probeScene.add(probeSun, probeSky);
	const target = new T.WebGLCubeRenderTarget(128, {
		type: T.HalfFloatType,
		generateMipmaps: true,
		minFilter: T.LinearMipmapLinearFilter,
	});
	const probe = new T.CubeCamera(0.05, studyViewDistance, target);
	probe.position.set(studyWindows[0].x, 1.8, -3.5);
	let previousProbe = '', nextFace = 6;
	function beginProbe() {
		const occupied=interior.visible,showCourt=courtSide.visible;
		// The fixed outdoor camera sees the same house regardless of where
		// the visitor stands. Its casements retain their current positions.
		interior.visible=true;
		courtSide.visible=true;
		probeScene.add(grounds);
		return () => {
			scene.add(grounds);
			interior.visible=occupied;
			courtSide.visible=showCourt;
		};
	}
	async function prepareGardenReflection(renderer:T.WebGLRenderer,signal:AbortSignal) {
		if(nextFace>=6 || !renderer.extensions.has('KHR_parallel_shader_compile')) return;
		const restore=beginProbe();
		try {
			await prepareReflection(renderer,probeScene,probe,signal);
		} finally { restore(); }
	}
	function advanceReflection(renderer: T.WebGLRenderer) {
		if(nextFace>=6) return false;
		const restore=beginProbe();
		try {
			captureReflectionFace(renderer,probeScene,probe,nextFace++);
		} finally { restore(); }
		return true;
	}
	return {
		prepareGardenReflection,probeScene,
		prepareExteriorDetails(renderer:T.WebGLRenderer,details:Iterable<T.Object3D>,camera:T.Camera) {
			// The shadow-casting sun travels with the grounds. Drawing with
			// the probe lights alone would compile a shadowless variant.
			const restore=beginProbe();
			const list=renderer.renderLists.get(probeScene,0),finish=list.finish;
			try {
				warmExteriorDetails(probeScene,details,samples=>{
					// Collect every light as usual, then retain only the unseen
					// vertex layouts. Hiding the garden would also hide its lamps.
					list.finish=function(){
						finish.call(this);
						for(const items of [this.opaque,this.transparent,this.transmissive]){
							let length=0;
							for(const item of items) {
								const mesh=item.object;
								if(mesh.parent===samples || (mesh instanceof T.InstancedMesh &&
									mesh.geometry.hasAttribute('windowUV'))) items[length++]=item;
							}
							items.length=length;
						}
					};
					renderer.render(probeScene,camera);
				});
			} finally {
				list.finish=finish;
				restore();
			}
		},
		target,firstBounce,rainGlazing:interior.rainGlazing,
		fixturePower(index:number):number {
			if(index<estateLamps.length) return lanterns.power.value*(1-T.MathUtils.smoothstep(daylight.value,.02,.45));
			if(index<primaryOffset) return interior.userData.roofPower.value;
			return sourcePower[index]!;
		},
		apertureLighting,
		glare,
		setHouseReflection(texture:T.Texture) {
			for(const material of houseMaterials) if(material instanceof T.MeshStandardMaterial)
				material.envMap=texture;
		},
		advanceTrain,
		estatePower:lanterns.power,
		advanceSky:celestial.advance,
		transition,
		acousticRooms:surfaces.houseBake?.acoustics ?? bakeChamberDecays(interior),
		wallLoss:(interior.userData.chamberPartitions as ChamberPartitions).acousticLoss(studyDoorLeaf && (()=>Math.abs(studyDoorLeaf.rotation.y)<.08)),
		fires:interior.fires,advanceFireSmoke,
		birdPerches:birdPerches.map(point=>garden.localToWorld(point.clone())),
		terrainHeight(x:number,z:number) {
			const point=garden.worldToLocal(surveyPosition.set(x,0,z));
			return groundHeight(point.x,point.z)+garden.position.y;
		},
		groundTarget,
		floorAt,floorSurfaceAt,
		prepareFurnishings:interior.weaveCarpets,
		setPassage(open:boolean,gateOpen=open, eye?:T.Vector3) {

			garden.userData.houseVisible=open;
			courtSide.visible=open;
			if(interior.visible!==open) interior.setOccupied(open);
			if(open && eye) interior.showCasements(open,eye);
			const angle=gateOpen ? -Math.PI/2 : 0;
			if(gateLeaf.rotation.y===angle) return;
			gateLeaf.rotation.y=angle;
			nextFace=0;
			// A change in darkness will be included in the next sunlit map.
			gardenSun.shadow.needsUpdate = !gardenSun.shadow.map || shadowLeafCover !== undefined;
		},
		restoreLighting(renderer: T.WebGLRenderer) {
			// Context loss freed the old handles. Disposing this target would pass
			// those handles to the restored context through Three’s dispose listeners.
			gardenSun.shadow.map = null;
			gardenSun.shadow.needsUpdate = true;
			if (previousProbe) {
				nextFace = 0;
				while (nextFace < 6) advanceReflection(renderer);
			}
		},
		surfaceAt,
		sway,
		advanceReflection,
		objects: garden,
		sunShadow: gardenSun.shadow,
		// The curtains limit the indoor fill. Outdoor diffuse light comes directly from the sky.
		setWindowLight(light: T.HemisphereLight, diffuse: number, uncovered: number) {
			light.intensity = diffuse * (0.18 + 0.82 * uncovered);
			probeSky.intensity = light.intensity;
		},
		update(
			date: Date,
			renderer: T.WebGLRenderer,
			sun: T.DirectionalLight,
			skyLight: T.HemisphereLight,
			refreshProbe: boolean,
			deferFirstProbe=false
		) {
			const {current: w, sun: direction} = transition;
			cottages.lightWindows(w.day*1440+w.localHour*60+Math.floor(w.localMinute));
			const darkness = 1 - T.MathUtils.smoothstep(direction.y, -.22, -.025);
			const totality = 1 - T.MathUtils.smoothstep(uniforms.solarVisibility.value, 0, .02);
			uniforms.night.value = Math.max(darkness, .35 * totality) * (1-.9*w.mist);
			celestial.points.visible = uniforms.night.value > .002;
			uniforms.day.value = w.daylight;
			uniforms.cloud.value = w.cloud;
			rainWet.value = w.kind==='rain' ? w.wet : 0;
			uniforms.warm.value = w.twilight;
			uniforms.sunColor.value.copy(sun.color);
			uniforms.beam.value =
				w.direct * T.MathUtils.smoothstep(direction.y, 0, 0.012);
			uniforms.drift.value = ((date.getTime() / 3600000) % 4096) * 0.09;
			// Reuse the shadowed directional light after sunset. Keep the Sun's
			// true position and colour on the sky dome throughout twilight.
			const moonlit=direction.y<=0 && uniforms.lunarLux.value>0;
			const beamDirection=moonlit ? uniforms.moon.value : direction;
			sun.position.copy(sun.target.position).addScaledVector(beamDirection,14);
			if(moonlit) {
				const transmission=1-T.MathUtils.smoothstep(w.cloud,.23,.78);
				const twilight=1-T.MathUtils.smoothstep(direction.y,-.10,0);
				sun.intensity=uniforms.lunarLux.value*transmission*twilight;
				sun.color.setRGB(1,1,1);
			} else sun.intensity=4*uniforms.beam.value*uniforms.solarVisibility.value;
			glare.update(uniforms.beam.value*uniforms.solarVisibility.value);
			// The registered light needs a complete comparison texture even in
			// darkness. Once allocated, its depth only matters under direct sun.
			if (sun.intensity === 0 && gardenSun.shadow.map) {
				gardenSun.shadow.needsUpdate = false;
				shadowLeafCover = undefined;
			} else if (shadowDirection.distanceToSquared(beamDirection) > 0.000004 || shadowSeason !== w.season || shadowLeafCover!==w.leafCover) {
				gardenSun.position.copy(gardenSun.target.position).addScaledVector(beamDirection, 52);
				gardenSun.shadow.needsUpdate = true;
				shadowSeason = w.season;
				shadowLeafCover=w.leafCover;
				shadowDirection.copy(beamDirection);
			}
			// A broad sun behind thin cloud softens the penumbra on the
			// drive and lawn alike. Sample the same stored depth map.
			const haze=T.MathUtils.smoothstep(w.cloud,0.08,0.72);
			gardenSun.shadow.radius=0.42+7.3*haze;
			gardenSun.shadow.intensity=1-0.48*haze;
			gardenSolar.value.copy(beamDirection);
			beamColour.value.copy(sun.color).multiplyScalar(sun.intensity / Math.PI);
			daySky.value = w.daylight * (0.50 + 0.28 * w.cloud);
			nightSky.value.setRGB(0.012, 0.018, 0.032).multiplyScalar(1 - 0.35 * w.cloud);
			lawn.color.set(w.kind === 'snow' ? 0xe6e8e4 : 0xffffff);
			const snowy = w.kind === 'snow';
			for(const bed of flowerBeds) bed.visible=!snowy && (w.season==='Spring' || w.season==='Summer');
			bales.visible=w.season==='Summer' && !snowy;
			herd?.turnOut(!snowy && !(w.season==='Winter' && w.kind==='rain'));
			exposedFields.value = snowy ? 0 : 1;
			haySeason.value=Math.min(1,w.summer+w.autumn);
			fieldImage.value=haySeason.value===1 ? surfaces.hay : surfaces.fields;
			fieldwork.value=haySeason.value===1 ? surfaces.haycut : surfaces.fieldwork;
			// Spring pasture greens before the hayfield ripens and is cut in summer.
			const dormant=w.winter+w.autumn;
			leyTone.value.setRGB(
				0.84*w.spring+1.23*w.summer+1.19*dormant,
				1.42*w.spring+1.32*w.summer+1.06*dormant,
				0.73*w.spring+0.79*w.summer+0.85*dormant
			);
			lawn.map = snowy ? grit : grasses;
			lawn.normalScale.setScalar(snowy ? 0.15 : 0.66);
			bankMesh.material.map=lawn.map;
			bankMesh.material.color.copy(lawn.color);
			bankMesh.material.normalScale.copy(lawn.normalScale);
			walk.material.normalScale.setScalar(snowy ? 0.24 : 1);
			rootSnow.visible = snowy;
			grassTufts.visible = !snowy;
			const cover = snowy ? snowColour : haySeason.value===1 ? hayColour : grass;
			if (soil.getAttribute('color') !== cover) {
				soil.setAttribute('color',cover);
				bankGeometry.setAttribute('color',cover===snowColour ? bankSnow : cover===hayColour ? bankHay : bankGrass);
			}
			const pathCover = snowy ? snowOnGravel : gravelColour;
			if (gravel.getAttribute('color') !== pathCover) gravel.setAttribute('color', pathCover);
			walk.material.map = snowy ? grit : surfaces.path;
			updateHedges(w);
			colourWoods(w);
			for (const {foliage} of orchard) {
				foliage.count = Math.round(foliage.instanceMatrix.count * w.leafCover);
				foliage.visible = foliage.count > 0;
			}
			for (const mesh of seasonal) {
				const cover = mesh.userData.orchardPart === 'fruit' ? w.autumn : w.leafCover;
				mesh.visible = cover > 0;
				if(mesh instanceof T.InstancedMesh) {
					mesh.count=Math.round(mesh.instanceMatrix.count*cover);
					continue;
				}
				const geometry = mesh.geometry;
				const vertices = geometry.index?.count ?? geometry.getAttribute('position').count;
				geometry.setDrawRange(0, 3 * Math.round(vertices * cover / 3));
			}
			for (const mesh of litterCells) mesh.count = Math.round(mesh.instanceMatrix.count * w.fallenLeafCover);
			fallen.visible = w.fallenLeafCover > 0;
			leaves.color.copy(green).multiplyScalar(w.winter + w.summer)
				.add(tint.copy(bud).multiplyScalar(w.spring))
				.add(tint.copy(russet).multiplyScalar(w.autumn));
			closeMaterial.color.copy(leaves.color);
			fog.color.setRGB(
				0.001 + w.daylight * (0.39 + 0.17*w.mist),
				0.002 + w.daylight * (0.50 + 0.15*w.mist),
				0.004 + w.daylight * (0.60 + 0.11*w.mist)
			);
			// Keep relief across the working orchard on a clear day. Rain
			// and mist progressively close down visibility across the far fields.
			fog.near = 21 - 11*w.mist - 6*w.wet;
			fog.far = 153 - 86*w.mist - 26*w.wet;
			const key = [
				Math.floor(date.getTime() / 900000),
				w.zone,
				w.season,
				w.latitude,
				w.longitude,
				w.kind,
				Math.round(w.daylight * 40),
				Math.round(w.cloud * 30),
			].join('/');
			if (refreshProbe && previousProbe !== key) {
				probeSun.position.copy(beamDirection);
				probeSun.intensity = sun.intensity;
				probeSun.color.copy(sun.color);
				probeSky.color.copy(skyLight.color);
				probeSky.groundColor.copy(skyLight.groundColor);
				probeSky.intensity = skyLight.intensity;
				nextFace = 0;
				// Put a complete exterior in the window glass before the first frame.
				if (!previousProbe && !deferFirstProbe) while (nextFace < 6) advanceReflection(renderer);
				previousProbe = key;
			}
		},
	};
}
