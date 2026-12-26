import { hingedLeaf, type HingeSound } from './house-door.js';
import { batchRigidParts } from './rigid-parts.js';
import { movableFitting } from './correspondence.js';
import { cabinetCornice } from './hearth-furniture.js';
import { shell } from './room-dimensions.js';
import { graduations } from '#root/ts/math/graduations/index.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

function swingingDoor(group:T.Group,width:number,mass:number) {
	const hinge=hingedLeaf(group,-Math.PI/2,{kind:'cupboard',material:'glazed',width,mass,pivotHeight:0});
	let open=false;
	return {
		group,
		toggle() { open=hinge.toggle(); return open; },
		advance(dt:number,reducedMotion=false,sound?:HingeSound) {
			const wasOpen=hinge.progress>0;
			if(reducedMotion) hinge.setOpen(open,true);
			hinge.advance(dt,sound);
			return wasOpen && !hinge.ajar;
		},
	};
}

export function buildClock(workshop: SceneWorkshop, logo: HTMLImageElement, veneer?: T.Texture) {
	const { scene, brass, black } = workshop;
	// A local-time clock with the site's Time Eye engraved below its hands.
	const clockFace = workshop.surface(640, 640, c => {
		c.fillStyle = '#f3eee1';
		c.fillRect(0, 0, 640, 640);
		c.translate(320, 320);
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		// Edwardian enamel dial, Worboys Antiques ref. 212758.
		const hours = [
			'XII',
			'I',
			'II',
			'III',
			'IIII',
			'V',
			'VI',
			'VII',
			'VIII',
			'IX',
			'X',
			'XI',
		];
		c.font = '66px "Times New Roman", serif';
		c.fillStyle = c.strokeStyle = '#211f20';
		for (const radius of [278, 294]) {
			c.beginPath();
			c.arc(0, 0, radius, 0, 2 * Math.PI);
			c.lineWidth = 1.8;
			c.stroke();
		}
		for (const { value: minute, major } of graduations({
			min: 0,
			max: 59,
			tick: 1,
			major: 5,
		})) {
			const angle = (minute * Math.PI) / 30;
			c.save();
			c.rotate(angle);
			const width = major ? 5 : 2;
			c.fillRect(-width / 2, -294, width, 16);
			if (major) {
				c.scale(0.78, 1);
				c.fillText(hours[minute / 5]!, 0, -235, 144);
			}
			c.restore();
		}
		c.drawImage(logo, -logo.width / 2, 57);
	}).texture;
	// Free-standing between the door switches and the chimney breast.
	const furniture = new T.Group();
	furniture.name = 'Grandfather clock';
	furniture.position.set(0.36, 0, shell.north - 0.295);
	furniture.rotation.y = Math.PI;
	scene.add(furniture);
	const timber = workshop.timber.clone(), dark = workshop.dark.clone(), trim = workshop.trim.clone();
	if (veneer) for (const member of [timber, dark, trim]) member.map = veneer;
	// A separately polished case reads against the warm architectural timber.
	timber.color.setHex(0xc5ad90);
	dark.color.setHex(0x60534b);
	trim.color.setHex(0xad916e);
	timber.roughness = 0.36;
	trim.roughness = 0.32;
	function board(x: number, y: number, z: number, width: number, height: number,
		depth: number, material = timber, parent = furniture) {
		const mesh = new T.Mesh(workshop.boardGeometry(width, height, depth), material);
		mesh.scale.set(width, height, depth);
		mesh.position.set(x, y, z);
		parent.add(mesh);
		if (parent !== furniture) mesh.position.sub(parent.position);
	}
	board(0, 0.0375, 0, 0.51, 0.075, 0.37, dark);
	board(0, 0.244, 0, 0.46, 0.338, 0.32);
	board(0, 0.244, 0.166, 0.382, 0.254, 0.018, trim);
	const polishedMoulding = trim.clone();
	polishedMoulding.vertexColors = true;
	function cornice(at: number, width: number, depth: number, height: number, projection: number) {
		const moulding = new T.Mesh(cabinetCornice(width, depth, height, projection), polishedMoulding);
		moulding.position.y = at;
		furniture.add(moulding);
	}
	cornice(0.409, 0.451, 0.315, 0.045, 0.019);
	for (const side of [-1, 1]) {
		board(side * 0.184, 0.244, 0.178, 0.012, 0.253, 0.008, dark);
		board(0, 0.244 + side * 0.122, 0.178, 0.363, 0.012, 0.008, dark);
	}
	// Boxwood stringing set into the plinth and waist of the walnut case.
	const trunk = new T.Group();
	trunk.name = 'Pendulum case door';
	trunk.position.set(-0.178, 1.03, 0.162);
	furniture.add(trunk);
	const stringing = timber.clone();
	stringing.color.setHex(0xe5ce98);
	stringing.map = null;
	for (const side of [-1, 1]) {
		board(side * 0.165, 0.244, 0.176, 0.0025, 0.208, 0.002, stringing);
		board(0, 0.244 + side * 0.103, 0.176, 0.327, 0.0025, 0.002, stringing);
		board(side * 0.16, 1.032, 0.158, 0.0023, 1.048, 0.002, stringing, trunk);
	}
	board(0, 1.036, -0.115, 0.39, 1.17, 0.047, timber);
	for (const side of [-1, 1]) {
		board(side * 0.186, 1.036, 0, 0.027, 1.17, 0.263);
		board(side * 0.165, 1.036, 0.14, 0.052, 1.12, 0.035, trim, trunk);
	}
	for (const y of [0.492, 1.563])
		board(0, y, 0.14, 0.32, 0.072, 0.035, trim, trunk);
	const glass = new T.Mesh(new T.PlaneGeometry(0.278, 1.0),
		new T.MeshPhysicalMaterial({ color: 0xc7d6cf, roughness: 0.065, metalness: 0, specularIntensity: 1, clearcoat: 1, transparent: true, opacity: 0.16, depthWrite: false }));
	glass.position.set(0, 1.03, 0.142);
	glass.position.sub(trunk.position);
	glass.material.side = T.DoubleSide;
	glass.userData.castsShadow = false;
	trunk.add(glass);

	// Glazing beads retain the pane. A pair of butt hinges and a catch
	// identify the opening through which the weights are wound.
	for (const side of [-1, 1]) {
		board(side * 0.139, 1.03, 0.146, 0.008, 1.002, 0.009, dark, trunk);
		board(0, 1.03 + side * 0.50, 0.146, 0.28, 0.009, 0.009, dark, trunk);
		const hinge = new T.Mesh(new T.CylinderGeometry(0.004, 0.004, 0.041, 12), brass);
		hinge.position.set(-0.178, 1.03 + side * 0.33, 0.162);
		furniture.add(hinge);
	}
	const latch = new T.Mesh(new T.SphereGeometry(0.009, 12, 8), brass);
	latch.position.set(0.16, 1.03, 0.163);
	latch.position.sub(trunk.position);
	trunk.add(latch);
	batchRigidParts(trunk);

	function cylinder(parent: T.Object3D, x: number, y: number, z: number, radius: number, height: number) {
		const part = new T.Mesh(new T.CylinderGeometry(radius, radius, height, 24), brass);
		part.position.set(x, y, z);
		parent.add(part);
	}
	const pendulum = new T.Group();
	pendulum.position.set(0, 1.64, -0.048);
	furniture.add(pendulum);
	cylinder(pendulum, 0, -0.49, 0, 0.004, 0.98);
	const polished = brass.clone();
	polished.color.setHex(0xe7c679);
	polished.roughness = 0.19;
	const bob = new T.Mesh(workshop.sphere, polished);
	bob.position.y = -0.99;
	bob.scale.set(0.089, 0.089, 0.019);
	pendulum.add(bob);
	const spunRing = new T.Mesh(new T.TorusGeometry(0.066, 0.0017, 6, 48), brass);
	spunRing.position.set(0, -0.99, 0.013);
	pendulum.add(spunRing);
	cylinder(pendulum, 0, -1.091, 0, 0.009, 0.011);
	batchRigidParts(pendulum);
	for (const [x, y] of [[-0.086, 1.18], [0.086, 1.29]] as const) {
		const top = y + 0.094;
		cylinder(furniture, x, (top + 1.64) / 2, 0.05, 0.002, 1.64 - top);
		cylinder(furniture, x, y, 0.05, 0.025, 0.188);
	}

	// The trunk is rigid. Keep the hood frame separate around the swinging glass.
	batchRigidParts(furniture);
	cornice(1.605, 0.407, 0.288, 0.060, 0.039);
	board(0, 1.87, 0, 0.45, 0.42, 0.30);
	cornice(2.077, 0.451, 0.301, 0.077, 0.034);
	for (const side of [-1, 1]) {
		const column = new T.Group();
		column.position.set(side * 0.196, 1.87, 0.153);
		furniture.add(column);
		cylinder(column, 0, 0, 0, 0.012, 0.389);
		for (const collar of [-0.18, 0.18]) cylinder(column, 0, collar, 0, 0.017, 0.026);
		batchRigidParts(column);
	}
	const clock = new T.Group();
	clock.position.set(0, 1.87, 0.154);
	clock.scale.setScalar(0.51);
	furniture.add(clock);
	const movementPosition = clock.getWorldPosition(new T.Vector3());
	const dial = new T.Mesh(
		new T.CircleGeometry(0.335, 72),
		workshop.mat(0xffffff, { map: clockFace })
	);
	clock.add(dial);
	// The hinge sits ahead of the column capitals and the centre pin.
	const hood = new T.Group();
	hood.name = 'Glazed dial door';
	hood.position.set(-0.19, 1.87, 0.196);
	furniture.add(hood);
	const rim = new T.Group();
	rim.position.x = 0.19;
	rim.scale.copy(clock.scale);
	hood.add(rim);
	const bezel = new T.Mesh(new T.TorusGeometry(0.34, 0.024, 12, 72), brass);
	rim.add(bezel);
	const pane = new T.Mesh(new T.CircleGeometry(0.338, 72), glass.material.clone());
	pane.material.side = T.DoubleSide;
	pane.userData.castsShadow = false;
	rim.add(pane);
	const knob = new T.Mesh(new T.SphereGeometry(0.008, 16, 8), brass);
	knob.position.set(0.364, 0, 0.014);
	hood.add(knob);
	const hinges = new T.Group();
	hinges.name = 'Dial door hinge mounts';
	furniture.add(hinges);
	for (const y of [-0.039, 0.039]) {
		// A cranked stationary leaf reaches forward from the column.
		const bracket = new T.Mesh(workshop.cube, brass);
		bracket.position.set(-0.19, 1.87 + y + 0.008, 0.177);
		bracket.scale.set(0.007, 0.006, 0.038);
		hinges.add(bracket);
		cylinder(hinges, -0.19, 1.87 + y, 0.196, 0.003, 0.018);
		const strap = new T.Mesh(workshop.cube, brass);
		strap.position.set(0.009, y, 0);
		strap.scale.set(0.018, 0.008, 0.004);
		hood.add(strap);
	}
	function hand(length: number, width: number) {
		const pivot = new T.Group();
		const blade = new T.Shape();
		blade.moveTo(0, length);
		blade.lineTo(width / 2, length * 0.33);
		blade.lineTo(width * 0.28, 0);
		blade.lineTo(0, -0.022);
		blade.lineTo(-width * 0.28, 0);
		blade.lineTo(-width / 2, length * 0.33);
		blade.closePath();
		const needle = new T.Mesh(new T.ShapeGeometry(blade), black);
		pivot.add(needle);
		pivot.position.z = 0.013 + width;
		clock.add(pivot);
		return pivot;
	}
	const hourHand = hand(0.17, 0.022),
		minuteHand = hand(0.294, 0.013);
	const pin = new T.Mesh(new T.SphereGeometry(0.009, 16, 8), brass);
	pin.position.z = 0.042;
	clock.add(pin);
	function setTime(fractionalHour: number, minute: number, milliseconds: number) {
		pendulum.rotation.z = 0.044 * Math.cos(Math.PI * ((milliseconds % 2000) / 1000));
		minuteHand.rotation.z = (-minute * Math.PI) / 30;
		hourHand.rotation.z = (-(fractionalHour % 12) * Math.PI) / 6;
	}
	// Reserve toe clearance for the case and the door swinging into the room.
	const bounds = new T.Box3().setFromObject(furniture);
	for (const leaf of [hood, trunk]) {
		leaf.rotation.y = -Math.PI / 2;
		bounds.expandByObject(leaf);
		leaf.rotation.y = 0;
		leaf.updateMatrixWorld(true);
	}
	const { min, max } = bounds;
	const clearance = 0.08;
	// Three-millimetre glass in the brass dial bezel or the framed trunk.
	const glassMassPerArea=0.003*2500;
	const hoodMass=Math.PI*(0.338*clock.scale.x)**2*glassMassPerArea+0.35;
	const frameMass=2*(0.052*1.12+0.32*0.072)*0.035*675;
	const trunkMass=0.278*1.0*glassMassPerArea+frameMass;
	return { movementPosition, setTime, hood: swingingDoor(hood,.38,hoodMass), trunk: swingingDoor(trunk,.356,trunkMass), footprint: {
		x: (min.x + max.x) / 2, z: (min.z + max.z) / 2,
		halfX: (max.x - min.x) / 2 + clearance, halfZ: (max.z - min.z) / 2 + clearance,
	} };
}

export function connectClockDoor(door: ReturnType<typeof swingingDoor>, targets: T.Object3D[], stage: HTMLElement | undefined,
	label: string, play: (point: T.Vector3, opening: boolean) => void) {
	const button = stage && document.createElement('button');
	function toggle(point: T.Vector3) {
		const open = door.toggle();
		button?.setAttribute('aria-pressed', String(open));
		play(point, open);
	}
	movableFitting(door.group, targets, point => {
		toggle(point);
		return true;
	});
	if (button && stage) {
		button.type = 'button';
		button.dataset.clockDoor = '';
		button.textContent = label;
		button.setAttribute('aria-pressed', 'false');
		button.onclick = event => {
			event.stopPropagation();
			toggle(door.group.getWorldPosition(new T.Vector3()));
		};
		stage.append(button);
	}
	return {
		setReading(reading: boolean) {
			if (button && button.disabled !== reading) button.disabled = reading;
		},
		disconnect() { button?.remove(); },
	};
}
