import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { soundsLike } from './contact-material.js';
import { masonryDepth, windowHead, windowSill, type StudyWindow } from './room-dimensions.js';

export const quarryColumns = 3;
export const quarryRows = 8;

export function buildSashWindow(
	{ scene, mat, brass, cube }: SceneWorkshop,
	targets: T.Object3D[],
	opening: StudyWindow
) {
	const frame = new T.Group();
	frame.name = `${opening.wall} mullioned window`;
	frame.position.set(opening.x, windowSill, opening.z);
	frame.rotation.y = opening.yaw;
	scene.add(frame);
	const stone = mat(0xb6a387, { roughness: 0.91 });
	const iron = soundsLike(mat(0x393831, { metalness: 0.52, roughness: 0.61 }), 'metal');
	const lead = soundsLike(mat(0x5b5953, { metalness: 0.42, roughness: 0.7 }), 'metal');
	const height = windowHead - windowSill;
	const hingeDepth = -masonryDepth + 0.025;
	const stoneDepth = hingeDepth + 0.052;
	function bar(parent: T.Object3D, material: T.Material, x: number, y: number,
		z: number, width: number, tall: number, depth: number) {
		const part = new T.Mesh(cube, material);
		part.position.set(x, y, z);
		part.scale.set(width, tall, depth);
		parent.add(part);
		return part;
	}
	const pitch = opening.width / opening.lights;
	const mullion = 0.064;
	// The narrow face and broader shoulders give the stone mullion a bevel on both sides.
	const section = new T.Shape();
	const half = mullion / 2;
	section.moveTo(-half, -0.052);
	section.lineTo(-half * 0.55, -0.078);
	section.lineTo(half * 0.55, -0.078);
	section.lineTo(half, -0.052);
	section.lineTo(half, 0.05);
	section.lineTo(half * 0.55, 0.075);
	section.lineTo(-half * 0.55, 0.075);
	section.lineTo(-half, 0.05);
	section.closePath();
	const upright = new T.ExtrudeGeometry(section, { depth: height, bevelEnabled: false });
	upright.rotateX(-Math.PI / 2);
	for (let i = 0; i <= opening.lights; i++) {
		const pier = new T.Mesh(upright, stone);
		pier.position.set(-opening.width / 2 + i * pitch, 0, stoneDepth);
		frame.add(pier);
	}
	for (const y of [0.015, height - 0.015])
		bar(frame, stone, 0, y, stoneDepth, opening.width + mullion, 0.03, 0.16);

	const passageShape = new T.PlaneGeometry(1, 1);
	const invisible = new T.MeshBasicMaterial({ visible: false, side: T.DoubleSide });
	const leafWidth = pitch - mullion - 0.006;
	const leafHeight = height - 0.066;
	const lights = Array.from({ length: opening.lights }, (_, i) => {
		const direction = i % 2 === 0 ? 1 : -1;
		const centre = -opening.width / 2 + (i + 0.5) * pitch;
		const hinge = new T.Group();
		hinge.position.set(centre - direction * leafWidth / 2, 0.033, hingeDepth);
		frame.add(hinge);
		const leaf = new T.Group();
		leaf.name = `${opening.wall} casement ${i + 1}`;
		leaf.position.x = direction * leafWidth / 2;
		hinge.add(leaf);
		let open = false;
		const toggle = () => { open = !open; };
		for (const side of [-1, 1])
			bar(leaf, iron, side * (leafWidth - 0.021) / 2, leafHeight / 2, 0,
				0.021, leafHeight, 0.024);
		for (const y of [0.011, leafHeight - 0.011])
			bar(leaf, iron, 0, y, 0, leafWidth - 0.042, 0.022, 0.024);
		for (const y of [0.18, leafHeight - 0.18])
			bar(leaf, iron, -direction * (leafWidth / 2 - 0.012), y, -0.015,
				0.025, 0.064, 0.024);
		const handleX = direction * (leafWidth / 2 - 0.014);
		bar(leaf, brass, handleX, leafHeight * 0.42, 0.02, 0.018, 0.034, 0.033);
		bar(leaf, brass, handleX, leafHeight * 0.42 - 0.028, 0.04, 0.012, 0.076, 0.011);
		// All rectangular lead cames in a moving light share one draw call.
		const cames = new T.InstancedMesh(cube, lead, quarryColumns + quarryRows - 2);
		const pose = new T.Object3D();
		let next = 0;
		function came(x: number, y: number, z: number, width: number, tall: number) {
			pose.position.set(x, y, z);
			pose.scale.set(width, tall, 0.006);
			pose.updateMatrix();
			cames.setMatrixAt(next++, pose.matrix);
		}
		for (let c = 1; c < quarryColumns; c++)
			came(leafWidth * (c / quarryColumns - 0.5), leafHeight / 2, 0, 0.006, leafHeight - 0.044);
		for (let row = 1; row < quarryRows; row++)
			came(0, leafHeight * row / quarryRows, -0.0008, leafWidth - 0.042, 0.006);
		leaf.add(cames);
		leaf.traverse(part => {
			if (part instanceof T.Mesh) {
				part.userData.toggleSash = toggle;
				targets.push(part);
			}
		});
		const passage = new T.Mesh(passageShape, invisible);
		passage.name = `Open ${opening.wall} casement ${i + 1}`;
		passage.position.set(centre, height / 2, hingeDepth + 0.025);
		passage.scale.y = leafHeight;
		passage.visible = false;
		passage.userData.action = 'window-passage';
		passage.userData.window = opening;
		frame.add(passage);
		targets.push(passage);
		return {
			hinge, leaf, width: leafWidth, height: leafHeight, toggle,
			advance(dt: number) {
				// Opening outwards keeps the moving ironwork clear of the inner sill and curtains.
				const angle = direction * (open ? Math.PI * 0.485 : 0);
				hinge.rotation.y = T.MathUtils.damp(hinge.rotation.y, angle, 5.6, dt);
				const clear = Math.max(0, leafWidth * (1 - Math.cos(hinge.rotation.y)) - 0.026);
				passage.visible = clear >= 0.37;
				passage.scale.x = clear;
				passage.position.x = centre + direction * (leafWidth - clear) / 2;
			},
		};
	});
	return {
		frame, opening,
		get openArea() {
			return lights.reduce((area, light) => area + light.width * light.height
				* (1 - Math.cos(light.hinge.rotation.y)), 0);
		},
		lights,
		advance(dt: number) {
			for (const light of lights) light.advance(dt);
		},
	};
}
