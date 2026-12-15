import * as T from 'three';
import { shell, writingDeskCentre } from './room-dimensions.js';
import type { SceneWorkshop } from './scene-workshop.js';
import type { cabinetInstruments } from './cabinet-instruments.js';

type Point = [number, number, number];
const dz = writingDeskCentre.z;
const terminal: Point = [0.37, 0.65, dz - 0.19];

function lead(parent: T.Object3D, material: T.Material, points: Point[], radius: number) {
	const bends = points.map(p => new T.Vector3(...p));
	const route = new T.CurvePath<T.Vector3>();
	let start = bends[0]!;
	for (let i = 1; i < bends.length - 1; i++) {
		const corner = bends[i]!, next = bends[i + 1]!;
		const turn = Math.min(3 * radius, start.distanceTo(corner) / 2, corner.distanceTo(next) / 2);
		const before = corner.clone().lerp(start, turn / corner.distanceTo(start));
		const after = corner.clone().lerp(next, turn / corner.distanceTo(next));
		route.add(new T.LineCurve3(start, before));
		route.add(new T.QuadraticBezierCurve3(before, corner, after));
		start = after;
	}
	route.add(new T.LineCurve3(start, bends[bends.length - 1]!));
	parent.add(new T.Mesh(new T.TubeGeometry(route, points.length * 5, radius, 8), material));
}

// A brass shoe slides along each insulated conductor as the drawer travels.
// The flex on the moving side is laced to the tray and needs no loose loop.
export function fitCabinetCircuit(w: SceneWorkshop, drawer: T.Group, panel: T.Group) {
	const bed = new T.Mesh(new T.BoxGeometry(0.438, 0.012, 0.164), w.dark);
	bed.position.y = -0.006;
	panel.position.y = -0.039;
	panel.add(bed);
	for (const x of [-0.21, 0.21]) for (const z of [-0.073, 0.073]) {
		const screw = new T.Mesh(new T.CylinderGeometry(0.003, 0.003, 0.002, 12), w.brass);
		screw.position.set(x, 0.005, z);
		panel.add(screw);
	}
	for (const [i, height] of [-0.019, 0.002].entries()) {
		const z = -0.373 + 0.009 * i;
		const pin = new T.Mesh(new T.CylinderGeometry(0.004, 0.004, 0.009, 12), w.brass);
		pin.position.set(0.29 - i * 0.014, -0.033, -0.181);
		drawer.add(pin);
		lead(drawer, i ? w.black : w.leather, [
			[pin.position.x, -0.031, -0.181], [0.311 - i * 0.006, -0.044, -0.197],
			[0.322, -0.044, -0.25], [0.322, -0.04, z + 0.025],
			[0.326, height, z], [0.349, height, z],
		], 0.0025);
		const eyelet = new T.Mesh(new T.TorusGeometry(0.005, 0.0014, 8, 20), w.brass);
		eyelet.rotation.y = Math.PI / 2;
		eyelet.position.set(0.3308, height, z);
		drawer.add(eyelet);
		const shoe = new T.Mesh(new T.BoxGeometry(0.021, 0.007, 0.016), w.brass);
		shoe.position.set(0.3595, height, z);
		shoe.name = 'Drawer contact shoe';
		drawer.add(shoe);
		const rail = new T.Mesh(new T.BoxGeometry(0.004, 0.009, 0.627), w.brass);
		rail.position.set(0.372, 0.66 + height, dz + 0.1185);
		rail.name = 'Cabinet contact rail';
		w.scene.add(rail);
		w.box(w.black, 0.37575, rail.position.y, rail.position.z, 0.0035, 0.017, 0.627);
	}
}

// The same pilot line emerges under the desk, follows the skirting, and
// terminates at a three-flag annunciator beside the room instruments.
export function hangCabinetAnnunciator(w: SceneWorkshop, controls: ReturnType<typeof cabinetInstruments>, z: number) {
	const board = new T.Group();
	board.position.set(shell.west - 0.055, 0.94, z);
	board.rotation.y = -Math.PI / 2;
	w.scene.add(board);
	const casework = new T.Mesh(new T.BoxGeometry(0.47, 0.16, 0.067), w.dark);
	board.add(casework);
	const flags = (['Time', 'Weather', 'Passage'] as const).map((name, i) => {
		const x = (i - 1) * 0.148;
		const face = w.surface(240, 160, (c, width) => {
			c.fillStyle = '#dacdaa'; c.fillRect(0, 0, width, 160);
			c.fillStyle = '#302920'; c.font = 'bold 38px Georgia'; c.textAlign = 'center';
			c.fillText(w.text(name), width / 2, 54);
			c.fillRect(48, 80, 144, 42);
		});
		const dial = new T.Mesh(new T.PlaneGeometry(0.139, 0.103), w.mat(0xffffff, { map: face.texture }));
		dial.position.set(x, 0.003, 0.034);
		const flag = new T.Mesh(new T.BoxGeometry(0.074, 0.021, 0.0015), w.brass);
		flag.position.set(x, -0.012, 0.036);
		board.add(dial, flag);
		return flag;
	});
	const trunk = new T.Mesh(new T.BoxGeometry(0.04, 0.046, 0.036), w.black);
	trunk.position.set(...terminal);
	w.scene.add(trunk);
	const wx = shell.west - 0.07, leg = 1.12, back = dz - 0.38;
	lead(w.scene, w.black, [terminal, [0.41, 0.63, back], [0.99, 0.63, back],
		[leg, 0.58, back], [leg, 0.07, back], [leg + 0.04, 0.012, back],
		[leg + 0.2, 0.012, back], [wx - 0.07, 0.012, back], [wx, 0.04, back + 0.06],
		[wx, 0.06, back + 0.20], [wx, 0.06, z - 0.09], [wx, 0.11, z], [wx, 0.86, z]], 0.005);
	return () => {
		flags[0]!.visible = controls.time.value !== 'Local';
		flags[1]!.visible = controls.sky.value !== 'Local';
		flags[2]!.visible = controls.travel.value !== 'Study';
	};
}
