import { indexSurface } from './rigid-parts.js';
import { furnishStorageBay, paperLeaf } from './shelf-storage.js';
import type { DrawerMotion } from './writing-desk.js';
import { shell } from './room-dimensions.js';
import * as T from 'three';
import cad from '#root/project/me/zemn/app/experiments/freecad/modular_campaign_bookcase.json';
import type { AssemblyMesh, ModelNode } from '#root/project/me/zemn/app/experiments/freecad/scene.js';
import type { SceneWorkshop } from './scene-workshop.js';
import { soundsLike } from './contact-material.js';

const design = cad as unknown as AssemblyMesh;
const assembled = design.measurements.Assembled!;
function bounds(node: ModelNode) {
	return new T.Box3().setFromPoints(assembled[node.id]!.corners.map(p => new T.Vector3(...p)));
}
function member(node: ModelNode, name: string): ModelNode {
	const matches = (part: ModelNode): boolean => part.name.replace(/\d+$/, '').trim() === name;
	function find(part: ModelNode): ModelNode | undefined {
		if (matches(part)) return part;
		for (const child of part.children) {
			const found = find(child);
			if (found) return found;
		}
	}
	const result = find(node);
	if (!result) throw new Error(`Missing campaign bookcase part: ${name}`);
	return result;
}

const base = member(design.tree, 'Plinth'), cap = member(design.tree, 'Lift-off cap');
function boxModule(kind: string) {
	const node = design.tree.children.find(child => child.name.endsWith(kind));
	if (!node) throw new Error(`Missing campaign module: ${kind}`);
	return node;
}
const drawers = boxModule('Drawer box'), box = boxModule('Book box');
const deck = member(base, 'Plinth deck'), deckBounds = bounds(deck);
// The gallery normalizes each pose for its viewer. Restore native metres using the deck.
const scale = assembled[deck.id]!.mm[0] / 1000 / (deckBounds.max.x - deckBounds.min.x);
const leftSide = bounds(member(box, 'Left side')), rightSide = bounds(member(box, 'Right side'));
const bottom = bounds(member(box, 'Bottom')), top = bounds(member(box, 'Top'));
export const campaignBay = {
	width: (rightSide.min.x - leftSide.max.x) * scale,
	height: (top.min.y - bottom.max.y) * scale,
};

const maxColumns = 3;
// Two low storage boxes and up to three reading shelves on each drawer base.
const storageLevels = 2;
const readingLevels = 3;
export const reachableBays = (readingLevels + 1) * maxColumns;

export function buildCampaignStacks(w: SceneWorkshop, count: number, targets: T.Object3D[] = [], cabinetWood = w.timber.map) {
	const centre = shell.west - 0.93, front = shell.south + 0.56;
	const positions = design.poses.Assembled!;
	const finishes = design.colors.map(rgb => new T.Color(...rgb).convertSRGBToLinear());
	// Fold one ambient map around the four inside faces of the open box. Its
	// second tile describes the back board, shaded where all four boards meet.
	const shadePixels = new Uint8Array(264 * 128).fill(255);
	for (let row = 0; row < 128; row++) for (let col = 0; col < 256; col++) {
		const back = col >= 128, u = (col % 128 + 0.5) / 128, v = (row + 0.5) / 128;
		const side = Math.exp(-Math.min(u, 1 - u) * 22);
		const end = Math.exp(-(back ? Math.min(v, 1 - v) : v) * 18);
		shadePixels[row * 264 + col] = Math.round(255 * (back ? 0.73 : 0.64 + 0.36 * v)
			* (1 - 0.34 * side) * (1 - 0.39 * end));
	}
	const bayShade = new T.DataTexture(shadePixels, 264, 128, T.RedFormat);
	bayShade.magFilter = bayShade.minFilter = T.LinearFilter;
	bayShade.channel = 1;
	bayShade.needsUpdate = true;
	const components = design.parts.map((p, i) => ({ ...p, end: design.parts[i + 1]?.firstFace ?? design.faces.length }));
	// Two raised cheeks leave a proper driver slot in the domed screw head.
	// Work in millimetres until these details enter the normalized CAD pose.
	const screwBlank = new T.Shape();
	screwBlank.absarc(0,0,2.05,0.11,Math.PI-0.11,false);
	screwBlank.closePath();
	const cheek = new T.ExtrudeGeometry(screwBlank,{depth:0.27,bevelEnabled:true,bevelThickness:0.34,bevelSize:0.17,
		bevelSegments:2,curveSegments:8}).getAttribute('position');
	const millimetre=0.001/scale;
	// Share each module's geometry across every copy of that carrying box.
	function moduleMesh(node: ModelNode) {
		const ids = new Set<string>();
		function collect(part: ModelNode) {
			if (node === drawers && part.name.endsWith(' drawer')) {
				group.add(moduleMesh(part));
				return;
			}
			ids.add(part.id);
			part.children.forEach(collect);
		}
		const group = new T.Group();
		collect(node);
		group.name = node.name;
		for (const metal of [false, true]) {
			const vertices: number[] = [], colours: number[] = [], upright: boolean[] = [], cuts: number[] = [];
			function screw(x: number,y: number,z: number,angle: number) {
				for (const turn of [angle,angle+Math.PI]) {
					const cs=Math.cos(turn),sn=Math.sin(turn);
					for (let i=0;i<cheek.count;i++) {
						const a=cheek.getX(i),b=cheek.getY(i),h=cheek.getZ(i);
						vertices.push(x+(cs*a-sn*b)*millimetre,y+(sn*a+cs*b)*millimetre,z+(0.32+h)*millimetre);
						const wear=0.72+0.26*h;
						colours.push(wear,wear*0.62,wear*0.28);
					}
				}
			}
			for (const part of components) {
				if (!ids.has(part.id) || (part.material === 'Brass' || !part.material) !== metal) continue;
				// The shelf boards retain the native rear rebate and their full
				// bearing in the sides. Ease the exposed long arrises 1.7 mm.
				const vertical = /^(Left side|Right side|Side-length plywood|Return plywood)/.test(part.name);
				const cut = (part.firstFace * 0.61803) % 1;
				const shelf = node === box && /^(Top|Bottom)\d*$/.test(part.name);
				const extent = shelf ? new T.Box3().setFromPoints(assembled[part.id]!.corners.map(v => new T.Vector3(...v))) : undefined;
				const hardware=metal ? new T.Box3().setFromPoints(assembled[part.id]!.corners.map(v=>new T.Vector3(...v))) : undefined;
				const pan=part.name.startsWith('Recessed brass pull pan'), grip=part.name.startsWith('Folding grip');
				const pivot=part.name.startsWith('Fixed offset pivot bracket');
				if (hardware && pivot) {
					const y=(hardware.min.y+hardware.max.y)/2,z=hardware.min.z+1.5*millimetre;
					for (const inset of [17,6]) screw(hardware.max.x-inset*millimetre,y,z,inset*0.44+y);
				}
				if (hardware && pan && part.mm[2]<part.mm[0]) {
					for (const x of [hardware.min.x+3.5*millimetre,hardware.max.x-3.5*millimetre])
						for (const y of [hardware.min.y+4*millimetre,hardware.max.y-4*millimetre])
							screw(x,y,hardware.max.z,0.3+x*4+y*7);
				}
				const ease = 0.0017 / scale;
				for (let i = part.firstFace; i < part.end; i++) {
					const [colour, a, b, c] = design.faces[i]!;
					const frontFace = extent && [a,b,c].every(index => Math.abs(positions[index]![2] - extent.max.z) < 0.00002);
					for (const index of [a, b, c]) {
						let [x,y,z] = positions[index]!;
						if (extent && Math.abs(z - extent.max.z) < 0.00002) {
							const sign = Math.sign(y - (extent.max.y + extent.min.y) / 2);
							if (frontFace) y -= sign * ease;
							else z -= ease;
						}
						vertices.push(x,y,z);
						upright.push(vertical);
						cuts.push(cut);
						const tint=finishes[colour]!;
						let wear=1;
						if (hardware && pan) {
							const side=part.mm[0]<part.mm[2];
							const depth=side ? (hardware.max.x<0 ? x-hardware.min.x : hardware.max.x-x) : hardware.max.z-z;
							// The unpolished well sits eleven millimetres behind the
							// flange. Dirt gathers where the stowed grip shields it.
							const rise=(y-hardware.min.y)/(hardware.max.y-hardware.min.y);
							const well=0.33+0.14*(1-rise);
							wear=well+(0.91-well)*Math.exp(-Math.max(0,depth)/(2.2*millimetre));
						} else if (grip) wear=1.33;
						else if (hardware && pivot) {
							const forward=(z-hardware.min.z)/millimetre;
							wear=forward>2.0 ? 1.17 : 0.61;
						} else if (part.name.startsWith('Pivot shoe')) wear=0.74;
						colours.push(tint.r*wear,tint.g*wear,tint.b*wear);
					}
				}
				if (extent) {
					const { min, max } = extent, colour = finishes[design.faces[part.firstFace]![0]]!;
					for (const sign of [-1, 1]) {
						const y = sign > 0 ? max.y : min.y;
						const a = [min.x, y, max.z-ease], b = [max.x, y, max.z-ease];
						const c = [max.x, y-sign*ease, max.z], d = [min.x, y-sign*ease, max.z];
						for (const v of sign > 0 ? [a,c,b,a,d,c] : [a,b,c,a,c,d]) {
							vertices.push(...v);
							upright.push(false);
							cuts.push(cut);
							colours.push(colour.r*1.15, colour.g*1.12, colour.b*1.09);
						}
					}
				}
			}
			if (!vertices.length) continue;
			const geometry = new T.BufferGeometry();
			geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
			geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
			geometry.computeVertexNormals();
			// Project grain along the board face in physical units, including its return edges.
			if (!metal) {
				const normals = geometry.getAttribute('normal'), uvs: number[] = [];
				for (let i = 0; i < normals.count; i++) {
					const pos = geometry.getAttribute('position');
					const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
					const side = Math.abs(normals.getX(i)) > 0.7;
					const horizontal = Math.abs(normals.getY(i)) > 0.7;
					const along = upright[i] ? y : side ? z : x;
					const across = upright[i] ? (side ? z : x) : horizontal ? z : y;
					uvs.push(along * scale * 1.62 + cuts[i]!, across * scale * 1.62 + cuts[i]! * 0.4);
				}
				geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
			}
			const mesh = new T.Mesh(geometry, soundsLike(w.mat(0xffffff, {
				map: metal ? null : cabinetWood,
				vertexColors: true, roughness: metal ? 0.29 : 0.53, metalness: metal ? 0.75 : 0,
			}), metal ? 'metal' : 'wood'));
			if (!metal && node === box) {
				const pos = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
				const ao: number[] = [];
				for (let i = 0; i < pos.count; i++) {
					const x = (pos.getX(i) - leftSide.max.x) / (rightSide.min.x - leftSide.max.x);
					const y = (pos.getY(i) - bottom.max.y) / (top.min.y - bottom.max.y);
					const z = (pos.getZ(i) - bottom.min.z) / (bottom.max.z - bottom.min.z);
					const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
					const side = Math.abs(nx) > 0.9 && (x - 0.5) * nx < 0;
					const horizontal = Math.abs(ny) > 0.9 && (y - 0.5) * ny < 0;
					const back = nz > 0.9 && z < 0.25;
					const s = T.MathUtils.clamp(side ? y : x, 0, 1);
					const t = T.MathUtils.clamp(back ? y : z, 0, 1);
					ao.push(side || horizontal || back ? ((back ? 128 : 0) + 0.5 + 127 * s) / 264 : 0.99,
						(0.5 + 127 * t) / 128);
				}
				geometry.setAttribute('uv1', new T.Float32BufferAttribute(ao, 2));
				mesh.material.aoMap = bayShade;
			}
			indexSurface(geometry);
			if (!metal && cabinetWood !== w.timber.map) mesh.material.color.setRGB(1.65, 1.85, 2.05);
			mesh.castShadow = mesh.receiveShadow = true;
			group.add(mesh);
		}
		return group;
	}
	const modules = [base, drawers, box, cap].map(moduleMesh);
	const baseFloor = bounds(base).min.y, drawerSide = bounds(member(drawers, 'Left side'));
	const capBoard = bounds(member(cap, 'Cap board'));
	const columns = Math.min(maxColumns, Math.ceil(count / readingLevels));
	const envelope = bounds(design.tree);
	const pitch = (envelope.max.x - envelope.min.x) * scale + 0.012;
	const bays: { x: number; bottom: number; front: number }[] = [];
	const bookcaseBounds = new T.Box3();
	const writingCase = new T.Vector3();
	const slides: { drawer: T.Object3D; bottom: T.Mesh; open: boolean; moving: boolean }[] = [];
	// Chain lines and the faint maker's mark show through the laid quarto stock.
	const leafGeometry = paperLeaf(w.cube);
	const writingStock = w.paper.clone();
	writingStock.vertexColors = true;
	writingStock.map = w.surface(240, 304, c => {
		c.fillStyle = '#fffdf7';
		c.fillRect(0, 0, 240, 304);
		c.fillStyle = 'rgba(162,140,109,0.10)';
		for (let j = 0; j < 304; j += 3) c.fillRect(0, j, 240, 0.6);
		for (let j = 14; j < 240; j += 31) c.fillRect(j, 0, 0.8, 304);
		c.strokeStyle = 'rgba(155,132,99,0.23)';
		c.beginPath();
		c.ellipse(195, 270, 15, 11, 0, 0, 2 * Math.PI);
		c.stroke();
		c.font = 'italic 14px Georgia, serif';
		c.fillStyle = 'rgba(155,132,99,0.25)';
		c.fillText('TS', 186, 274);
	}).texture;
	function fitDrawers(copy: T.Group, column: number) {
		for (const node of drawers.children.filter(child => child.name.endsWith(' drawer'))) {
			const drawer = copy.getObjectByName(node.name)!;
			const bed = bounds(member(node, 'Drawer bottom'));
			const centre = bed.getCenter(new T.Vector3());
			const size = bed.getSize(new T.Vector3());
			const bottom = new T.Mesh(w.cube, w.cloth[1]);
			bottom.position.set(centre.x, bed.max.y + 0.0005 / scale, centre.z);
			bottom.scale.set(size.x - 0.015 / scale, 0.001 / scale, size.z - 0.015 / scale);
			drawer.add(bottom);
			if (node.name === 'Upper drawer') {
				// Keep quarto writing stock flat on the baize liner.
				for (let packet = 0; packet <= column % 2; packet++) {
					const sheets = 18;
					const stock = new T.InstancedMesh(leafGeometry, writingStock, sheets);
					const leaf = new T.Object3D();
					stock.position.set(centre.x + (packet * 0.19 - 0.092) / scale,
						bed.max.y + 0.001 / scale, centre.z);
					for (let n = 0; n < sheets; n++) {
						const offset = Math.sin(n * 3.18 + packet * 1.9);
						leaf.position.set(0.0018 * offset / scale, (n + 0.5) * 0.00062 / scale,
							0.0022 * Math.cos(n * 1.83) / scale);
						leaf.scale.set(0.176 / scale, 0.00062 / scale, 0.225 / scale);
						leaf.rotation.y = (n === sheets - 1 ? 0.036 : 0.013) * Math.cos(n + packet);
						leaf.updateMatrix();
						stock.setMatrixAt(n, leaf.matrix);
						stock.setColorAt(n, new T.Color().setScalar(0.87 + 0.12 * Math.abs(offset)));
					}
					drawer.add(stock);
				}
			}
			const record = { drawer, bottom, open: false, moving: false };
			slides.push(record);
			for (const part of drawer.children) {
				if (!(part instanceof T.Mesh)) continue;
				part.userData.chartDrawer = record;
				targets.push(part);
			}
		}
	}
	const moduleBounds = modules.map(model => new T.Box3().setFromObject(model));
	for (let column = 0; column < columns; column++) {
		const x = centre + (column - (columns - 1) / 2) * pitch;
		let y = 0;
		const shelves: T.Matrix4[] = [];
		function placement(index: number, low: number, high: number) {
			const matrix = new T.Matrix4().makeScale(scale,scale,scale);
			matrix.setPosition(x - (leftSide.max.x + rightSide.min.x) * scale / 2,
				y - low * scale, front - bottom.max.z * scale);
			bookcaseBounds.union(moduleBounds[index]!.clone().applyMatrix4(matrix));
			y += (high - low) * scale;
			return matrix;
		}
		function place(index: number, low: number, high: number) {
			const copy = modules[index]!.clone();
			copy.applyMatrix4(placement(index,low,high));
			w.scene.add(copy);
			// Drawer handles and runners can be queried before the first render.
			copy.updateWorldMatrix(true, true);
			return copy;
		}
		place(0, baseFloor, deckBounds.max.y);
		// A fourth reading shelf replaces the separate drawer pedestal.
		// Keep both open storage bays and the top titles below standing reach.
		if (Math.ceil((count - column) / columns) <= readingLevels)
			fitDrawers(place(1, drawerSide.min.y, drawerSide.max.y), column);
		for (let level = 0; level < storageLevels; level++) {
			const slot = column * storageLevels + level;
			const shelf = y + (bottom.max.y - leftSide.min.y) * scale;
			if (slot === 1) writingCase.set(x, shelf, front - 0.019);
			else furnishStorageBay(w, slot, x, shelf, front);
			shelves.push(placement(2, leftSide.min.y, leftSide.max.y));
		}
		for (let i = column; i < count; i += columns) {
			bays.push({ x, bottom: y + (bottom.max.y - leftSide.min.y) * scale, front });
			shelves.push(placement(2, leftSide.min.y, leftSide.max.y));
		}
		place(3, capBoard.min.y, capBoard.max.y);
		// The open carrying boxes have identical timber and brasswork.
		// One draw per finish in this column retains each shelf's CAD pose.
		for (const part of modules[2]!.children) {
			if (!(part instanceof T.Mesh)) continue;
			const cases = new T.InstancedMesh(part.geometry,part.material,shelves.length);
			part.updateMatrix();
			const pose = new T.Matrix4();
			shelves.forEach((shelf,i) => cases.setMatrixAt(i,pose.multiplyMatrices(shelf,part.matrix)));
			cases.castShadow = part.castShadow;
			cases.receiveShadow = part.receiveShadow;
			w.scene.add(cases);
		}
	}
	return {
		bays, bookcaseBounds, writingCase,
		advanceDrawers(dt: number, motion: DrawerMotion) {
			for (const slide of slides) {
				const position = slide.drawer.position;
				const remaining = (slide.open ? 0.183 / scale : 0) - position.z;
				const step = dt * 0.55 / scale;
				position.z += Math.sign(remaining) * Math.min(Math.abs(remaining), step);
				const moving = Math.abs(remaining) > step;
				if (moving || slide.moving) motion(slide, moving, !slide.open);
				slide.moving = moving;
			}
		},
	};
}
