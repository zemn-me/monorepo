import { seededRandom } from '#root/ts/math/random/seeded.js';
import { chimneyBreast, flue, masonryDepth, shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';
import { buildWainscoting } from './wainscoting.js';
import { buildPictureRail } from './picture-rail.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import { buildDoorway, doorway } from './doorway.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildArchitecture(
	workshop: SceneWorkshop,
	floorMap: T.Texture,
	targets: T.Object3D[],
	doorWood = workshop.timber.map
) {
	const { mat, timber, trim, green, cream, box } = workshop;
	const { east, west, south, north, ceiling } = shell;
	const width = west - east, depth = north - south;
	const cx = (east + west) / 2, cz = (south + north) / 2;
	const thickness = 0.14;
	// The two end walls close the corners. Each side wall butts up to their interior faces.
	const boards = soundsLike(mat(0xc2ac92, { map: floorMap, vertexColors: true, roughness: 0.57 }), 'wood');
	workshop.scene.add(flooring(east - thickness, west + thickness, south - thickness, north + thickness, boards));

	function ceilingPanel(left: number, right: number, near: number, far: number) {
		box(cream, (left + right) / 2, ceiling + 0.06, (near + far) / 2,
			right - left, 0.12, far - near);
	}
	const flueLeft = flue.x - flue.halfWidth, flueRight = flue.x + flue.halfWidth;
	ceilingPanel(east - thickness, flueLeft, south - thickness, north + thickness);
	ceilingPanel(flueRight, west + thickness, south - thickness, north + thickness);
	ceilingPanel(flueLeft, flueRight, south - thickness, flue.z - flue.halfDepth);
	ceilingPanel(flueLeft, flueRight, flue.z + flue.halfDepth, north + thickness);
	box(green, east - thickness / 2, ceiling / 2, cz, thickness, ceiling, depth);
	const left = doorway.x - doorway.openingWidth / 2,
		right = doorway.x + doorway.openingWidth / 2;
	for (const [start, end] of [[east - thickness, left], [right, west + thickness]] as const)
		box(green, (start + end) / 2, ceiling / 2, north + thickness / 2,
			end - start, ceiling, thickness);
	box(green, doorway.x, (ceiling + doorway.openingHeight) / 2, north + thickness / 2,
		doorway.openingWidth, ceiling - doorway.openingHeight, thickness);
	const wainscoting = buildWainscoting(workshop);
	const breastLeft = chimneyBreast.x - chimneyBreast.width / 2;
	const breastRight = chimneyBreast.x + chimneyBreast.width / 2;
	const face = north - chimneyBreast.projection;
	for (const [y, height, projection] of [
		[ceiling - 0.065, 0.13, 0.18],
		[ceiling - 0.143, 0.026, 0.13],
	] as const) {
		box(cream, cx, y, south + projection / 2, width, height, projection);
		// The front spans both outside corners. Each cheek then butts up to
		// the front and the north-wall run, just as the side walls do below.
		box(cream, chimneyBreast.x, y, face - projection / 2,
			chimneyBreast.width + 2 * projection, height, projection);
		const returnDepth = chimneyBreast.projection - projection;
		for (const x of [breastLeft - projection / 2, breastRight + projection / 2])
			box(cream, x, y, face + returnDepth / 2, projection, height, returnDepth);
		for (const [start, end] of [[east, breastLeft], [breastRight, west]] as const)
			box(cream, (start + end) / 2, y, north - projection / 2, end - start, height, projection);
		for (const wall of [east, west])
			box(cream, wall + (wall === east ? 1 : -1) * projection / 2,
				y, cz, projection, height, depth - 2 * projection);
	}
	buildPictureRail(workshop);
	const liningPaint = mat(0xd6c6a7, { roughness: 0.54, vertexColors: true });
	const sillFinish = timber.clone();
	sillFinish.onBeforeCompile = shader => {
		// boardGeometry retains the oak's metre-scaled UVs. Its unscaled
		// position runs from -0.5 to +0.5 on each axis, +Z into the room.
		shader.vertexShader = 'varying vec3 sillPoint;\n' + shader.vertexShader.replace(
			'#include <begin_vertex>', '#include <begin_vertex>\n sillPoint = position;');
		shader.fragmentShader = 'varying vec3 sillPoint;\n' + shader.fragmentShader
			.replace('#include <map_fragment>', `#include <map_fragment>
				float top = smoothstep(0.28, 0.49, sillPoint.y);
				float along = sillPoint.x + 0.024 * sin(9.0 * sillPoint.z);
				float rubbed = top * smoothstep(0.04, 0.47, sillPoint.z)
					* (0.22 + 0.78 * exp(-72.0 * (along + 0.09) * (along + 0.09))
						+ 0.39 * exp(-140.0 * (along - 0.29) * (along - 0.29)));
				float weathered = top * (1.0 - smoothstep(-0.48, -0.14,
					sillPoint.z + 0.032 * sin(18.0 * along)));
				diffuseColor.rgb *= vec3(1.0) + rubbed * vec3(0.09, 0.12, 0.10)
					+ weathered * vec3(-0.045, 0.016, 0.07);`)
			.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
				roughnessFactor += 0.12 * weathered - 0.14 * rubbed;`);
	};
	for (const window of studyWindows) {
		const front = window.wall === 'south';
		const centre = front ? window.x : window.z;
		const start = front ? east - thickness : south;
		const end = front ? west + thickness : north;
		const opening = (window.width + 0.06) / 2;
		// Along is measured from the sash centre, inset from the interior plaster.
		function board(material: T.MeshStandardMaterial, along: number, y: number,
			inset: number, width: number, height: number, depth: number) {
			box(material, window.x + (front ? along : -inset), y,
				window.z + (front ? inset : along), width, height, depth, 0, window.yaw);
		}
		const breast = windowSill - 0.055;
		const head = windowHead + 0.013;
		const mid = (start + end) / 2 - centre;
		board(green, mid, breast / 2, -thickness / 2, end - start, breast, thickness);
		board(green, mid, (ceiling + head) / 2, -thickness / 2,
			end - start, ceiling - head, thickness);
		for (const [a, b] of [[start - centre, -opening], [opening, end - centre]] as const)
			board(green, (a + b) / 2, (breast + head) / 2, -thickness / 2,
				b - a, head - breast, thickness);
		// Painted reveals meet the stone mullions at the far end of the wall,
		// as in the panelled recess behind the curtains at Bateman’s.
		const revealDepth = masonryDepth - 0.095;
		const lining = new T.Mesh(windowLining(opening, revealDepth, window.lights), liningPaint);
		lining.position.set(window.x, windowSill, window.z);
		lining.rotation.y = window.yaw;
		workshop.scene.add(lining);
		// Oak architraves return to the projecting stool and apron.

		const halfCasing = window.width / 2 + 0.052;
		const casingTop = windowHead + 0.026;
		const casingHeight = casingTop - windowSill;
		const jambY = (casingTop + windowSill) / 2;
		for (const side of [-1, 1]) {
			board(timber, side * halfCasing, jambY, 0.038, 0.068, casingHeight, 0.06);
			board(trim, side * (halfCasing + 0.026), jambY, 0.075, 0.014, casingHeight, 0.017);
		}
		board(timber, 0, casingTop + 0.019, 0.038, 2 * halfCasing + 0.068, 0.038, 0.06);
		board(timber, 0, casingTop + 0.043, 0.06, 2 * halfCasing + 0.085, 0.015, 0.034);
		const sillWidth = window.width + 0.24, sillDepth = 0.265 + revealDepth;
		const sill = new T.Mesh(workshop.boardGeometry(sillWidth, 0.09, sillDepth), sillFinish);
		sill.scale.set(sillWidth, 0.09, sillDepth);
		sill.rotation.y = window.yaw;
		sill.position.set(window.x, windowSill - 0.045, window.z);
		sill.translateZ((0.265 - revealDepth) / 2);
		workshop.scene.add(sill);
		board(trim, 0, windowSill - 0.127, 0.128, window.width + 0.126, 0.074, 0.078);
		board(trim, 0, windowSill - 0.161, 0.174, window.width + 0.144, 0.019, 0.024);
	}
	buildDoorway(workshop, targets, doorWood);
	return { boards, wainscoting };
}

// The lining is framed in two panels on each jamb, with one panel over
// each light in the soffit. All measurements are cuts in the joinery stock.
function windowLining(halfWidth: number, depth: number, lights: number) {
	const positions: number[] = [], colours: number[] = [];
	type Point = [number,number,number];
	const face = 0.024, height = windowHead - windowSill;
	function panel(width: number, tall: number, place: (u:number,v:number,rise:number)=>Point) {
		function corners(margin:number,rise:number) {
			return [place(margin,margin,rise),place(width-margin,margin,rise),
				place(width-margin,tall-margin,rise),place(margin,tall-margin,rise)];
		}
		function corner(point:Point,tone:number) {
			positions.push(...point);
			colours.push(tone,tone,tone);
		}
		let outer=corners(0,face), outerTone=1;
		// Flat stiles and rails, a small rounded bead, then the quirk and
		// broad planed shoulder of the floating field. The quirk is sheltered.
		for (const [margin,rise,tone] of [[0.039,face,1],[0.041,0.027,1],
			[0.045,0.028,1],[0.049,0.026,0.96],[0.053,0.018,0.86],
			[0.054,0.006,0.60],[0.063,0.006,0.76],[0.085,0.016,0.98]] as const) {
			const inner=corners(margin,rise);
			for (let i=0;i<4;i++) {
				const j=(i+1)%4;
				corner(outer[i]!,outerTone); corner(outer[j]!,outerTone); corner(inner[j]!,tone);
				corner(outer[i]!,outerTone); corner(inner[j]!,tone); corner(inner[i]!,tone);
			}
			outer=inner; outerTone=tone;
		}
		for (const i of [0,1,2,0,2,3]) corner(outer[i]!,outerTone);
	}
	const head = height+0.013-face;
	for (const side of [-1,1]) for (const start of [0,head/2]) {
		panel(depth,head/2,(u,v,rise)=>[side*(halfWidth-rise),start+v,side===-1?-u:u-depth]);
	}
	const bay=(2*halfWidth)/lights;
	for(let light=0;light<lights;light++)
		panel(bay,depth,(u,v,rise)=>[-halfWidth+light*bay+u,height+0.013-rise,v-depth]);
	// The edge of the lining turns onto the plaster and slips under the
	// oak architrave. Its eased arris follows the two mitred upper corners.
	function lip(outset: number, z: number): Point[] {
		const x = halfWidth - face + outset;
		return [[-x,0,z],[-x,head+outset,z],[x,head+outset,z],[x,0,z]];
	}
	let previous = lip(0,0);
	for (const [outset,z] of [[0,0.004],[0.002,0.007],[0.045,0.007]] as const) {
		const next = lip(outset,z);
		for (let i=0;i<3;i++) {
			for (const point of [previous[i]!,previous[i+1]!,next[i+1]!,previous[i]!,next[i+1]!,next[i]!]) {
				positions.push(...point);
				colours.push(1,1,1);
			}
		}
		previous = next;
	}
	const geometry=new T.BufferGeometry();
	geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
	geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
	geometry.computeVertexNormals();
	return geometry;
}

// A narrow eased arris catches a real highlight at the board joints. Each
// length has its own grain offset and a top which meets the adjoining board.
function flooring(left: number, right: number, near: number, far: number, material: T.Material) {
	const positions: number[] = [], uv: number[] = [], colours: number[] = [], index: number[] = [];
	const courses = Math.ceil((far - near) / 0.153);
	const breadth = (far - near) / courses;
	const random = seededRandom(7049);
	for (let row = 0; row < courses; row++) {
		const z = near + row * breadth;
		for (let x = left; x < right;) {
			const joint = x + (x === left ? 0.45 : 1.2) + random() * 1.8;
			const end = right - joint < 0.18 ? right : joint;
			const origin = positions.length / 3, offsetU = random(), offsetV = random();
			const tint = 0.85 + 0.14 * random(), red = tint * (0.98 + 0.04 * random());
			for (const [bevel, y, value] of [[0, -0.0018, 0.53], [0.0013, 0, 1]] as const) {
				for (const [xx, zz] of [[x + bevel, z + bevel], [x + bevel, z + breadth - bevel],
					[end - bevel, z + breadth - bevel], [end - bevel, z + bevel]] as const) {
					positions.push(xx, y, zz);
					uv.push(offsetU + (xx - x) * 0.57, offsetV + (zz - z) * 0.78);
					colours.push(red * value, tint * value, tint * value);
				}
			}
			index.push(origin+4, origin+5, origin+6, origin+4, origin+6, origin+7);
			for (let edge = 0; edge < 4; edge++) {
				const a = origin + edge, b = origin + (edge + 1) % 4;
				index.push(a, b, b+4, a, b+4, a+4);
			}
			x = end;
		}
	}
	const surface = new T.BufferGeometry();
	surface.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
	surface.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
	surface.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
	surface.setIndex(index);
	surface.computeVertexNormals();
	const floor = new T.Mesh(surface, material);
	floor.name = 'Laid floorboards';
	return floor;
}
