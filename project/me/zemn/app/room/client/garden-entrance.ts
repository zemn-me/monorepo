import { buildCountryHouse } from './country-house.js';
import * as T from 'three';
import { batchRigidParts } from './rigid-parts.js';
import { flue, masonryDepth, shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';

// The study is on the raised ground floor. A projecting entrance wing to its
// east turns its garden door towards the study, across the forecourt.
const doorX = shell.east - 0.57;
const doorZ = shell.south - 3.18;
const wingSpan = 3.4;
export const wingServiceWallX = doorX - wingSpan;
export const serviceLineZ = shell.south + 1.35;
const landingDepth = 0.92;
const tread = 0.31;
const risers = 4;
export const footOfSteps = new T.Vector2(
	doorX + landingDepth + tread * (risers - 1),
	doorZ
);

export function buildGardenEntrance(garden: T.Group, grade: number, sandstone?: T.Texture) {
	const wing = new T.Group();
	wing.name = 'Garden entrance';
	garden.add(wing);
	const brick = new T.MeshLambertMaterial({ color: 0x92634f });
	const stone = new T.MeshLambertMaterial({ color: 0xb5aa93 });
	const joinery = new T.MeshLambertMaterial({ color: 0x3f5149 });
	const slate = new T.MeshLambertMaterial({ color: 0xffffff });
	const unit = new T.BoxGeometry();
	// Mottled gritstone with pale quartz flecks. The path and tread use
	// different aggregate scales so the masonry remains legible at the sash.
	const grit = new Uint8Array(128 * 128 * 4);
	for (let y = 0; y < 128; y++)
		for (let x = 0; x < 128; x++) {
			const grain = Math.sin(x * 39.37 + y * 17.41) * 43758.5453;
			const v =
				184 +
				33 * (grain - Math.floor(grain)) +
				10 * Math.sin(x * 0.147 + 2 * Math.sin(y * 0.098)) +
				7 * Math.cos((x + y) * 0.245);
			grit.set([v, v, v, 255], (128 * y + x) * 4);
		}
	const gritstone = new T.DataTexture(grit, 128, 128);
	gritstone.wrapS = gritstone.wrapT = T.RepeatWrapping;
	gritstone.minFilter = T.LinearMipmapLinearFilter;
	gritstone.magFilter = T.LinearFilter;
	gritstone.generateMipmaps = true;
	gritstone.needsUpdate = true;
	stone.map = gritstone;
	const pixels = new Uint8Array(256 * 128 * 4);
	for (let y = 0; y < 128; y++) {
		const course = Math.floor(y / 32);
		for (let x = 0; x < 256; x++) {
			const offset = (x + (course % 2) * 32) % 256;
			const mortar = y % 32 < 3 || offset % 64 < 3;
			const variation =
				9 * Math.sin(course * 141 + Math.floor(offset / 64) * 7.3) +
				5 * Math.sin(x * 117 + y * 59);
			const i = (x + y * 256) * 4;
			pixels[i] = (mortar ? 159 : 153) + variation;
			pixels[i + 1] = (mortar ? 148 : 98) + variation;
			pixels[i + 2] = (mortar ? 129 : 75) + variation;
			pixels[i + 3] = 255;
		}
	}
	const brickwork = new T.DataTexture(pixels, 256, 128);
	brickwork.generateMipmaps = true;
	brickwork.minFilter = T.LinearMipmapLinearFilter;
	brickwork.magFilter = T.LinearFilter;
	brickwork.needsUpdate = true;
	brickwork.colorSpace = T.SRGBColorSpace;
	brickwork.wrapS = brickwork.wrapT = T.RepeatWrapping;
	brick.map = brickwork;
	brick.color.set(0xffffff);

	// Half-lapped slates, with narrow bed joints and a darker exposed tail.
	const slates = new Uint8Array(256 * 128 * 4);
	for (let y = 0; y < 128; y++) {
		const row = Math.floor(y / 32);
		for (let x = 0; x < 256; x++) {
			const stagger = (x + 32 * (row % 2)) % 256;
			const joint = stagger % 64 < 2 || y % 32 < 2;
			const tone = joint ? 43 : 81 +
				5 * Math.sin(15 * row + 217 * Math.floor(stagger / 64)) +
				3 * Math.sin(0.37 * x + 0.78 * y) + 4 * (y % 32) / 32;
			slates.set([tone - 3, tone + 1, tone + 5, 255], 4 * (y * 256 + x));
		}
	}
	const slateMap = new T.DataTexture(slates, 256, 128);
	slateMap.wrapS = slateMap.wrapT = T.RepeatWrapping;
	slateMap.generateMipmaps = true;
	slateMap.minFilter = T.LinearMipmapLinearFilter;
	slateMap.magFilter = T.LinearFilter;
	slateMap.colorSpace = T.SRGBColorSpace;
	slateMap.needsUpdate = true;
	slate.map = slateMap;

	function block(
		material: T.Material,
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number
	) {
		const geometry = material === brick ? unit.clone() : unit;
		if (material === brick) {
			const uv = geometry.getAttribute('uv'),
				normal = geometry.getAttribute('normal');
			const positions = geometry.getAttribute('position');
			for (let i = 0; i < uv.count; i++) {
				const u =
					Math.abs(normal.getX(i)) > 0.5
						? z + positions.getZ(i) * d
						: x + positions.getX(i) * w;
				uv.setXY(i, u / 0.88, (y + positions.getY(i) * h) / 0.3);
			}
		}
		const part = new T.Mesh(geometry, material);
		part.position.set(x, y, z);
		part.scale.set(w, h, d);
		part.castShadow = part.receiveShadow = true;
		wing.add(part);
		return part;
	}
	const south = doorZ - 1.55,
		north = shell.north + masonryDepth;
	const span = wingSpan,
		centreX = (doorX + wingServiceWallX) / 2,
		depth = north - south;
	const eaves = Math.max(2.4, shell.ceiling - 0.4),
		base = -1.1;
	// The garden lobby runs through to the gallery behind the study.
	const leaf = 0.28;
	for (const [from,to] of [[south,doorZ-0.56],[doorZ+0.56,north]] as const)
		block(brick,doorX-leaf/2,eaves/2,(from+to)/2,leaf,eaves,to-from);
	block(brick,doorX-leaf/2,(2.19+eaves)/2,doorZ,leaf,eaves-2.19,1.12);
	const lobbyX = wingServiceWallX+leaf/2;
	const lobbyGlass = new T.MeshLambertMaterial({color:0x394b4f});
	block(brick,lobbyX,0.46,(south+north)/2,leaf,0.92,depth);
	block(brick,lobbyX,2.29,(south+north)/2,leaf,0.22,depth);
	let jamb = south;
	for (const centre of [south+1.7,south+4.1,north-3.9,north-1.5]) {
		const width = centre-0.76-jamb;
		block(brick,lobbyX,1.55,jamb+width/2,leaf,1.26,width);
		block(lobbyGlass,lobbyX,1.55,centre,0.035,1.26,1.52);
		block(stone,lobbyX-0.046,0.89,centre,0.33,0.096,1.74);
		block(stone,lobbyX-0.022,2.24,centre,0.31,0.12,1.74);
		for (let i=-3; i<=3; i++) block(joinery,lobbyX-0.067,1.55,centre+i*0.25,0.092,i%2 ? 1.26 : 1.2,i%2 ? 0.065 : 0.019);
		for (let i=-2; i<=2; i++) block(joinery,lobbyX-0.077,1.55+i*0.3,centre,0.088,i===1 ? 0.061 : 0.02,1.52);
		jamb=centre+0.76;
	}
	block(brick,lobbyX,1.55,(jamb+north)/2,leaf,1.26,north-jamb);
	block(brick,centreX,eaves/2,south+leaf/2,span-2*leaf,eaves,leaf);
	block(brick,centreX,base/2,(south+north)/2,span,-base,depth);
	block(
		brick,
		(shell.east - masonryDepth + doorX) / 2,
		(base + shell.ceiling) / 2,
		(shell.north + shell.south) / 2,
		shell.east - masonryDepth - doorX,
		shell.ceiling - base,
		shell.north - shell.south
	);
	// The return elevation meets the projecting entrance wing at the garden corner.
	const outerRight = shell.west + masonryDepth;
	const outerSouth = shell.south - masonryDepth;
	// Brick backs onto the plaster shell; exposed jambs show the entire reveal.
	const skin = masonryDepth - 0.14, front = outerSouth + skin / 2;
	const breast = windowSill - 0.028, head = windowHead + 0.027, plate = shell.ceiling + 0.12;
	const plinthTop = -0.071;
	// Projecting brick plinth and a weathered stone water table at floor level.
	block(brick, (doorX + outerRight) / 2, (base + plinthTop) / 2, front - 0.021,
		outerRight - doorX, plinthTop - base, skin + 0.042);
	block(stone, (doorX + outerRight) / 2, -0.058, outerSouth - 0.012,
		outerRight - doorX, 0.037, 0.117).rotation.x = -0.11;
	for (const window of studyWindows) {
		const frontWall = window.wall === 'south';
		const centre = frontWall ? window.x : window.z;
		const left = frontWall ? doorX : front + skin / 2;
		const right = frontWall ? outerRight : north;
		function facade(start: number, end: number, low: number, high: number) {
			const mid = (start + end) / 2, span = end - start;
			block(brick, frontWall ? mid : outerRight - skin / 2, (low + high) / 2,
				frontWall ? front : mid, frontWall ? span : skin, high - low, frontWall ? skin : span);
		}
		facade(left, right, frontWall ? -0.058 : base, breast);
		facade(left, centre - (window.width + 0.06) / 2, breast, head);
		facade(centre + (window.width + 0.06) / 2, right, breast, head);
		facade(left, right, head, plate);
		for (const [y, projection, width, height, tilt] of [
			[windowSill - 0.067, 0.065, window.width + 0.24, 0.085, 0.034],
			[windowHead + 0.104, 0.024, window.width + 0.26, 0.15, 0],
		] as const) {
			const depth = masonryDepth + projection - 0.11;
			const outset = 0.11 + depth / 2;
			const stonework = block(stone, window.x + (frontWall ? 0 : outset), y,
				window.z - (frontWall ? outset : 0), frontWall ? width : depth, height,
				frontWall ? depth : width);
			if (frontWall) stonework.rotation.x = -tilt;
			else stonework.rotation.z = -tilt;
		}
	}
	block(brick, (doorX + centreX) / 2, (eaves + plate) / 2, front - 0.001,
		doorX - centreX, plate - eaves, skin);
	block(stone, doorX - 0.045, 2.26, doorZ, 0.2, 0.14, 1.38);
	block(joinery, doorX - 0.1, 1.09, doorZ, 0.09, 2.18, 1.12);
	for (const z of [doorZ - 0.25, doorZ + 0.25])
		for (const [y, h] of [
			[0.52, 0.72],
			[1.57, 0.92],
		] as const)
			block(joinery, doorX - 0.04, y, z, 0.045, h, 0.4);
	block(stone, doorX - 0.005, 1.04, doorZ + 0.42, 0.055, 0.05, 0.105);
	const flags = new T.MeshLambertMaterial({color: 0xd3c7ae, map: sandstone ?? gritstone, vertexColors: true});
	const iron = new T.MeshLambertMaterial({color: 0x454b44});
	const collars = new T.MeshLambertMaterial({color: 0x646557});
	// The exposed chase and condenser share the service wall's outdoor light.
	const serviceX = wingServiceWallX - 0.055, condenserZ = serviceLineZ + 0.28;
	const grille = new T.Mesh(new T.CircleGeometry(0.22, 48), iron);
	grille.name = 'Service garden condenser grille';
	grille.position.set(wingServiceWallX - 0.411, 0.64, condenserZ - 0.095);
	grille.rotation.y = -Math.PI / 2;
	wing.add(grille);
	const boxes: { matrix: T.Matrix4; colour: T.Color }[] = [];
	const piece = new T.Object3D();
	function casing(colour: number, x: number, y: number, z: number, w: number, h: number, d: number) {
		piece.position.set(x, y, z);
		piece.scale.set(w, h, d);
		piece.updateMatrix();
		boxes.push({ matrix: piece.matrix.clone(), colour: new T.Color(colour) });
	}
	casing(0x6f6354, wingServiceWallX - 0.0275, 2.18, serviceLineZ, 0.055, 0.044, 0.044);
	casing(0x6f6354, serviceX, 1.44, serviceLineZ, 0.044, 1.48, 0.044);
	casing(0x6f6354, serviceX - 0.0925, 0.70, serviceLineZ, 0.185, 0.044, 0.044);
	casing(0xd7d3c5, wingServiceWallX - 0.255, 0.64, condenserZ, 0.31, 0.56, 0.79);
	for (const offset of [-0.25, 0.25]) {
		casing(0x676964, wingServiceWallX - 0.22, 0.337, condenserZ + offset, 0.44, 0.046, 0.042);
		casing(0x676964, wingServiceWallX - 0.02, 0.43, condenserZ + offset, 0.04, 0.23, 0.042);
	}
	for (let i = -7; i <= 7; i++) {
		const dy = i * 0.028;
		casing(0x676964, grille.position.x - 0.004, grille.position.y + dy, grille.position.z,
			0.01, 0.009, 2 * Math.sqrt(0.22 ** 2 - dy ** 2));
	}
	const condenser = new T.InstancedMesh(unit, new T.MeshLambertMaterial(), boxes.length);
	boxes.forEach(({ matrix, colour }, i) => {
		condenser.setMatrixAt(i, matrix);
		condenser.setColorAt(i, colour);
	});
	condenser.castShadow = condenser.receiveShadow = true;
	wing.add(condenser);
	// A cross roof covers the study and dies into the existing gable above the wing.
	const ridgeZ = (shell.north + shell.south) / 2;
	const gableRun = (north - outerSouth) / 2;
	const roofRun = gableRun + 0.265, roofRise = roofRun / 2, roofEdge = plate + 0.055;
	const roofEnd = outerRight + 0.165;
	const stackHalfWidth = 0.315, stackHalfDepth = 0.27;
	for (const side of [-1, 1]) {
		// Draw each pitch in plan, leaving the stack footprint open on the north slope.
		const plan = new T.Shape();
		plan.moveTo(centreX, 0);
		plan.lineTo(roofEnd, 0);
		plan.lineTo(roofEnd, side * roofRun);
		plan.lineTo(centreX, side * roofRun);
		plan.closePath();
		if (side === -1) {
			const opening = new T.Path();
			const v = ridgeZ - flue.z;
			opening.moveTo(flue.x - stackHalfWidth, v - stackHalfDepth);
			opening.lineTo(flue.x + stackHalfWidth, v - stackHalfDepth);
			opening.lineTo(flue.x + stackHalfWidth, v + stackHalfDepth);
			opening.lineTo(flue.x - stackHalfWidth, v + stackHalfDepth);
			opening.closePath();
			plan.holes.push(opening);
		}
		const geometry = new T.ExtrudeGeometry(plan, { depth: 0.075, bevelEnabled: false });
		const positions = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
		for (let i = 0; i < positions.count; i++) {
			const x = positions.getX(i), v = positions.getY(i);
			const y = roofEdge + roofRise - Math.abs(v) / 2 + positions.getZ(i);
			uv.setXY(i, (x - centreX) / 1.12, Math.abs(v) / 0.68);
			positions.setXYZ(i, x, y, ridgeZ - v);
		}
		geometry.computeVertexNormals();
		const roof = new T.Mesh(geometry, slate);
		roof.name = 'Study slate roof';
		roof.castShadow = roof.receiveShadow = true;
		wing.add(roof);
	}
	const gableShape = new T.Shape();
	gableShape.moveTo(-gableRun, 0);
	gableShape.lineTo(gableRun, 0);
	gableShape.lineTo(gableRun, roofEdge - plate + 0.1325);
	gableShape.lineTo(0, roofEdge - plate + roofRise);
	gableShape.lineTo(-gableRun, roofEdge - plate + 0.1325);
	gableShape.closePath();
	for (const x of [centreX, outerRight]) {
		const geometry = new T.ShapeGeometry(gableShape);
		const pos = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
		for (let i = 0; i < pos.count; i++)
			uv.setXY(i, pos.getX(i) / 0.88, (pos.getY(i) + plate) / 0.3);
		const end = new T.Mesh(geometry, brick);
		end.rotation.y = x === outerRight ? Math.PI / 2 : -Math.PI / 2;
		end.position.set(x, plate, ridgeZ);
		wing.add(end);
	}
	const barge = new T.MeshLambertMaterial({ color: 0x493e34 });
	const eavesLength = roofEnd - centreX;
	block(barge, (roofEnd + centreX) / 2, roofEdge - 0.053, outerSouth - 0.225, eavesLength, 0.13, 0.085);
	block(barge, (roofEnd + centreX) / 2, roofEdge - 0.075, outerSouth - 0.098, eavesLength, 0.04, 0.18);
	// An open half-round iron gutter with a slight fall to the rainwater head.
	const trough = new T.Shape(), radius = 0.064;
	trough.absarc(0, 0, radius, Math.PI, 2 * Math.PI, false);
	trough.absarc(0, 0, radius - 0.006, 0, -Math.PI, true);
	trough.closePath();
	const gutter = new T.Mesh(new T.ExtrudeGeometry(trough, {
		depth: eavesLength, bevelEnabled: false,
	}), iron);
	gutter.rotation.set(0, Math.PI / 2, 0);
	gutter.position.set(centreX, roofEdge - 0.046, outerSouth - 0.309);
	gutter.rotateX(0.0018);
	wing.add(gutter);
	const pipeX = outerRight - 0.41;
	const pipe = new T.CurvePath<T.Vector3>();
	const points = [
		new T.Vector3(pipeX, roofEdge - 0.086, outerSouth - 0.305),
		new T.Vector3(pipeX, roofEdge - 0.211, outerSouth - 0.305),
		new T.Vector3(pipeX, roofEdge - 0.394, outerSouth - 0.085),
		new T.Vector3(pipeX, grade + 0.19, outerSouth - 0.085),
		new T.Vector3(pipeX, grade + 0.1, outerSouth - 0.156),
	];
	for (let i = 1; i < points.length; i++)
		pipe.add(new T.LineCurve3(points[i - 1]!, points[i]!));
	const downpipe = new T.Mesh(new T.TubeGeometry(pipe, 144, 0.044, 10, false), iron);
	downpipe.castShadow = true;
	wing.add(downpipe);
	for (const y of [0.17, plate / 2, plate - 0.58])
		block(iron, pipeX, y, outerSouth - 0.042, 0.13, 0.028, 0.064);
	// The chimney stack rises above the north-wall fireplace.
	const flaunching = 7.42;
	const stackHeight = flaunching - plate, stackY = plate + stackHeight / 2;
	for (const side of [-1, 1]) {
		const cheek = stackHalfWidth - flue.halfWidth, face = stackHalfDepth - flue.halfDepth;
		block(brick, flue.x + side * (flue.halfWidth + cheek / 2), stackY, flue.z,
			cheek, stackHeight, 2 * stackHalfDepth);
		block(brick, flue.x, stackY, flue.z + side * (flue.halfDepth + face / 2),
			2 * flue.halfWidth, stackHeight, face);
	}
	const crown = new T.Shape();
	crown.moveTo(-0.355, -0.31);
	crown.lineTo(0.355, -0.31);
	crown.lineTo(0.355, 0.31);
	crown.lineTo(-0.355, 0.31);
	crown.closePath();
	const bore = new T.Path();
	bore.absarc(0, 0, 0.085, 0, 2 * Math.PI, true);
	crown.holes.push(bore);
	const cap = new T.Mesh(new T.ExtrudeGeometry(crown, { depth: 0.11, bevelEnabled: false }), brick);
	cap.rotation.x = -Math.PI / 2;
	cap.position.set(flue.x, flaunching, flue.z);
	cap.castShadow = cap.receiveShadow = true;
	wing.add(cap);
	const pot = new T.Mesh(new T.LatheGeometry([
		new T.Vector2(0.131, -0.185), new T.Vector2(0.105, 0.15),
		new T.Vector2(0.12, 0.16), new T.Vector2(0.12, 0.185),
		new T.Vector2(0.085, 0.185), new T.Vector2(0.085, -0.185),
	], 24),
		new T.MeshLambertMaterial({ color: 0xa66246 }));
	pot.position.set(flue.x, flaunching + 0.11 + 0.185, flue.z);
	pot.castShadow = true;
	wing.add(pot);
	// Cull each facade independently through the study windows. Combining
	// perpendicular walls would give the masonry a bound enclosing the room.
	const elevations = { east: new T.Group(), west: new T.Group(), south: new T.Group(),
		north: new T.Group(), roof: new T.Group() };
	const bounds = new T.Box3();
	for (const part of [...wing.children]) {
		bounds.setFromObject(part);
		const elevation = bounds.max.x < shell.east ? elevations.east
			: bounds.min.x > shell.west ? elevations.west
			: bounds.max.z < shell.south ? elevations.south
			: bounds.min.z > shell.north ? elevations.north
			: bounds.min.y > shell.ceiling ? elevations.roof : undefined;
		elevation?.add(part);
	}
	for (const elevation of Object.values(elevations)) {
		batchRigidParts(elevation);
		wing.add(elevation);
	}
	const paving: T.Mesh[] = [];
	const mortarTop:number[]=[], mortarFaces:number[]=[];
	const rise = -grade / risers;
	for (let i = 0; i < risers; i++) {
		const length = i === 0 ? landingDepth : tread;
		const start = i === 0 ? doorX : doorX + landingDepth + (i - 1) * tread;
		const top = -i * rise;
		const bed = top - 0.092;
		block(stone, start + length/2, (bed+base)/2, doorZ, length, bed-base, 1.68);
		// Each flag’s eased nose projects beyond its bed joint. Winter
		// damp hangs in the joints while boots hollow the centre of the tread.
		const cuts = [-0.853, i % 2 ? -0.247 : 0.132, 0.853];
		const depth = length + 0.019;
		function flagSurface(x:number,cross:number) {
			const walking=Math.exp(-(((cross+0.10)/0.47)**2));
			const weather=0.5+0.5*Math.sin(8.5*cross+3*i+Math.cos(17*x));
			return {weather,walking,wear:0.0024*weather+walking*0.009*T.MathUtils.smoothstep(x,-depth/2,depth/2)};
		}
		// Point the joint along the entire tread, including the projecting
		// nose. Its recessed mortar follows the worn top of the adjacent flags.
		const first=mortarTop.length/3;
		for(let col=0;col<=12;col++) {
			const x=depth*(col/12-0.5), nose=Math.max(0,0.009-(depth/2-Math.abs(x)));
			for(const side of [-1,1]) {
				const cross=cuts[1]!+side*0.012;
				mortarTop.push(start+depth/2+x,top-0.005-nose-flagSurface(x,cross).wear,doorZ+cross);
			}
			if(col) {
				const k=first+col*2;
				mortarFaces.push(k-2,k-1,k,k,k-1,k+1);
			}
		}
		for (let j = 1; j < cuts.length; j++) {
			const left = cuts[j-1]! + 0.0016, right = cuts[j]! - 0.0016;
			const width = right-left, mid = (left+right)/2;
			const geometry = new T.BoxGeometry(depth, 0.09, width, 12, 4, 18);
			const pos = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
			const normal = geometry.getAttribute('normal'), tint: number[] = [];
			const inner = new T.Vector3(), corner = new T.Vector3();
			for (let k=0; k<pos.count; k++) {
				let x=pos.getX(k), y=pos.getY(k), z=pos.getZ(k);
				inner.set(T.MathUtils.clamp(x, -depth/2+0.011, depth/2-0.011),
					T.MathUtils.clamp(y, -0.034,0.034), T.MathUtils.clamp(z,-width/2+0.011,width/2-0.011));
				corner.set(x,y,z).sub(inner).setLength(0.011).add(inner);
				x=corner.x; y=corner.y; z=corner.z;
				const cross = mid+z;
				const topFace = T.MathUtils.smoothstep(y, 0.014,0.043);
				const {weather,walking,wear}=flagSurface(x,cross);
				pos.setXYZ(k,x,y-topFace*wear,z);
				const end = Math.abs(normal.getX(k)) > 0.5, up = Math.abs(normal.getY(k)) > 0.5;
				uv.setXY(k,(end ? cross : x+start)*1.65+i*0.21,
					(up ? cross : y)*1.65+j*0.23);
				const shade = 0.65 + 0.20*topFace + 0.16*walking*topFace + 0.065*weather;
				tint.push(shade,shade*(0.97+0.03*walking),shade*0.95);
			}
			geometry.setAttribute('color', new T.Float32BufferAttribute(tint,3));
			geometry.computeVertexNormals();
			const flag = new T.Mesh(geometry,flags);
			flag.position.set(start+depth/2,top-0.045,doorZ+mid);
			flag.castShadow=flag.receiveShadow=true;
			wing.add(flag);
			paving.push(flag);
		}
	}
	const joints=new T.BufferGeometry();
	joints.setAttribute('position',new T.Float32BufferAttribute(mortarTop,3));
	joints.setIndex(mortarFaces);
	joints.computeVertexNormals();
	const mortar=new T.Mesh(joints,new T.MeshLambertMaterial({color:0x817d6b}));
	mortar.name='Pointed joints between entrance flags';
	mortar.receiveShadow=true;
	wing.add(mortar);
	paving.push(mortar);
	const lowerX = doorX+landingDepth+(risers-1)*tread-0.12;
	const upperX = doorX+landingDepth-0.12, railZ = doorZ-0.77;
	const high = 0.86, low = high-(risers-1)*rise;
	const rails = new T.Group();
	wing.add(rails);
	function roundIron(x:number, y:number, radius:number, length:number, material:T.Material) {
		const post = new T.Mesh(new T.CylinderGeometry(radius,radius,length,16),material);
		post.position.set(x,y,railZ);
		post.castShadow=post.receiveShadow=true;
		rails.add(post);
	}
	for (const i of [0,risers-1]) {
		const x = upperX + i*tread, ground = -i*rise;
		roundIron(x,ground+0.426,0.018,0.85,iron);
		roundIron(x,ground+0.005,0.039,0.014,collars);
		roundIron(x,ground+0.022,0.027,0.022,iron);
		roundIron(x,ground+0.817,0.024,0.021,collars);
	}
	// A smith bends the ends back towards the stair. The horizontal grip
	// extends over the landing before it returns, leaving no sharp cut end.
	const bends = [[upperX-0.26,high-0.058],[upperX-0.268,high-0.027],
		[upperX-0.243,high],[upperX-0.18,high+0.004],[upperX-0.03,high+0.004],
		[upperX+0.025,high-0.012],[lowerX-0.037,low+0.022],[lowerX+0.012,low],
		[lowerX+0.069,low-0.002],[lowerX+0.093,low-0.024],[lowerX+0.085,low-0.052]];
	const handrail = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(
		bends.map(([x,y])=>new T.Vector3(x,y,railZ))),64,0.022,12,false),iron);
	handrail.castShadow=handrail.receiveShadow=true;
	rails.add(handrail);
	batchRigidParts(rails);
	// Extrude the complete slate section so the two pitches share one ridge
	// and each verge has a single face.
	const run = span / 2 + 0.18,
		pitch = 0.46,
		riseToRidge = Math.tan(pitch) * run;
	const halfThickness = 0.055 / Math.cos(pitch);
	const section = new T.Shape();
	section.moveTo(-run, -halfThickness);
	section.lineTo(0, riseToRidge - halfThickness);
	section.lineTo(run, -halfThickness);
	section.lineTo(run, halfThickness);
	section.lineTo(0, riseToRidge + halfThickness);
	section.lineTo(-run, halfThickness);
	section.closePath();
	const roof = new T.Mesh(
		new T.ExtrudeGeometry(section, {
			depth: depth + 0.36,
			bevelEnabled: false,
		}),
		slate
	);
	roof.position.set(centreX, eaves, south - 0.18);
	roof.castShadow = roof.receiveShadow = true;
	wing.add(roof);
	{
		const gable = new T.Shape();
		gable.moveTo(-span / 2, 0);
		gable.lineTo(span / 2, 0);
		gable.lineTo(0, (Math.tan(pitch) * span) / 2);
		gable.closePath();
		const end = new T.Mesh(new T.ShapeGeometry(gable), brick);
		end.rotation.y = Math.PI;
		end.position.set(centreX, eaves, south);
		wing.add(end);
	}
	buildCountryHouse(garden, { slate, stone, joinery, iron });
	return paving;
}
