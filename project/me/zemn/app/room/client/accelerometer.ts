import { graduations } from '#root/ts/math/graduations/index.js';
import { hangFromRail } from './picture-rail.js';
import { buildPanelLight } from './panel-light.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

const axes = ['x', 'y', 'z'] as const;
const gravity = 9.80665;
const halfSweep = Math.PI * 0.38;

function instrument(workshop: SceneWorkshop) {
	const { scene, brass, dark, black, surface, mat } = workshop;
	const casework = new T.Group();
	casework.name = 'Three-axis accelerometer';
	casework.position.set(3.8, 1.55, 3.0);
	casework.rotation.y = -Math.PI / 2;
	scene.add(casework);
	const back = new T.Mesh(new T.BoxGeometry(0.386, 1.04, 0.06), dark);
	casework.add(back);
	for (const x of [-0.155, 0.155])
		hangFromRail(workshop, casework, 'east', [new T.Vector3(x, 0.523, 0)]);

	const plate = surface(720, 114, c => {
		c.fillStyle = '#c1a478';
		c.fillRect(0, 0, 720, 114);
		c.strokeStyle = c.fillStyle = '#352c20';
		c.strokeRect(9, 9, 702, 96);
		c.font = 'bold 66px Georgia';
		c.textAlign = 'center';
		c.fillText('Accelerometer', 360, 78);
	});
	const title = new T.Mesh(
		new T.PlaneGeometry(0.344, 0.055),
		mat(0xffffff, { map: plate.texture })
	);
	title.position.set(0, 0.47, 0.032);
	casework.add(title);

	const bezel = new T.TorusGeometry(0.141, 0.006, 10, 64);
	const faceGeometry = new T.CircleGeometry(0.14, 64);
	const needleShape = new T.Shape();
	needleShape.moveTo(-0.004, -0.013);
	needleShape.lineTo(-0.002, 0.074);
	needleShape.lineTo(0, 0.092);
	needleShape.lineTo(0.002, 0.074);
	needleShape.lineTo(0.004, -0.013);
	needleShape.closePath();
	const needleGeometry = new T.ShapeGeometry(needleShape);
	const cap = new T.SphereGeometry(0.009, 16, 8);
	const needles = axes.map((axis, i) => {
		const face = surface(512, 512, c => {
			c.fillStyle = '#f3e5c5';
			c.fillRect(0, 0, 512, 512);
			c.translate(256, 256);
			c.fillStyle = '#29251e';
			c.textAlign = 'center';
			c.textBaseline = 'middle';
			for (const { value: g, major } of graduations({
				min: -2,
				max: 2,
				tick: 0.25,
				major: 1,
			})) {
				const angle = (g * halfSweep) / 2;
				c.save();
				c.rotate(angle);
				c.fillRect(
					major ? -3 : -1.5,
					-174,
					major ? 6 : 3,
					major ? 20 : 10
				);
				c.restore();
				if (major) {
					c.font = 'bold 33px Georgia';
					c.fillText(
						g > 0 ? '+' + g : String(g).replace('-', '−'),
						205 * Math.sin(angle),
						-205 * Math.cos(angle)
					);
				}
			}
			c.font = 'bold 56px Georgia';
			c.fillText(axis.toUpperCase() + ' AXIS', 0, 77);
			c.font = 'italic 34px Georgia';
			c.fillText('g', 0, 134);
		});
		const dial = new T.Group();
		dial.position.set(0, 0.279 - 0.31 * i, 0.038);
		casework.add(dial);
		dial.add(
			new T.Mesh(faceGeometry, mat(0xffffff, { map: face.texture })),
			new T.Mesh(bezel, brass)
		);
		const needle = new T.Mesh(needleGeometry, black);
		needle.name = axis.toUpperCase() + ' acceleration needle';
		needle.position.z = 0.004;
		const hub = new T.Mesh(cap, brass);
		hub.position.z = 0.006;
		dial.add(needle, hub);
		return needle;
	});
	return { casework, needles };
}

export function connectAccelerometer(
	workshop: SceneWorkshop,
	targets: T.Object3D[]
) {
	const motion = window.DeviceMotionEvent as
		| (typeof DeviceMotionEvent & {
				requestPermission?: () => Promise<PermissionState>;
		  })
		| undefined;
	if (!motion || !window.isSecureContext) return;
	const events = new AbortController();
	let meter: ReturnType<typeof instrument> | undefined;
	let fixture: T.Group | undefined;
	function lightPanel(visible: boolean) {
		if (visible && !fixture)
			fixture = buildPanelLight(workshop, targets, 3.0, 3.25, 2.18, 1.57);
		if (fixture) fixture.visible = visible;
	}
	const angles: (number | null)[] = [null, null, null];
	const listen = () =>
		window.addEventListener(
			'devicemotion',
			event => {
				const sample = event.accelerationIncludingGravity;
				for (const [i, axis] of axes.entries()) {
					const value = sample?.[axis];
					angles[i] =
						typeof value === 'number' && Number.isFinite(value)
							? (-T.MathUtils.clamp(value / gravity, -2, 2) *
									halfSweep) /
								2
							: null;
				}
				const available = angles.some(angle => angle !== null);
				if (available && !meter) meter = instrument(workshop);
				if (meter) meter.casework.visible = available;
				lightPanel(available);
			},
			{ signal: events.signal }
		);

	if (motion.requestPermission) {
		lightPanel(true);
		// The permission prompt needs a user gesture. Make the engraved pushbutton
		// itself the raycast target so a tap on its label operates the instrument.
		const dial = workshop.surface(512, 512, c => {
			c.fillStyle = '#d3b682';
			c.fillRect(0, 0, 512, 512);
			c.textAlign = 'center';
			c.fillStyle = '#302618';
			c.font = 'bold 49px Georgia';
			c.fillText('Accelerometer', 256, 229);
			c.font = '35px Georgia';
			c.fillText('PRESS TO ENGAGE', 256, 310);
		});
		const housing = new T.Mesh(
			new T.CylinderGeometry(0.13, 0.143, 0.047, 64),
			workshop.brass
		);
		housing.rotation.z = Math.PI / 2;
		housing.position.set(3.805, 1.55, 3.0);
		const button = new T.Mesh(
			new T.CircleGeometry(0.128, 64),
			workshop.mat(0xffffff, { map: dial.texture })
		);
		button.name = 'Engage accelerometer';
		button.rotation.y = -Math.PI / 2;
		button.position.set(3.7805, 1.55, 3.0);
		workshop.scene.add(housing, button);
		targets.push(button);
		let pending = false;
		const enable = async () => {
			if (pending || !button.visible) return;
			pending = true;
			try {
				const granted = await motion.requestPermission!();
				if (granted === 'granted' && !events.signal.aborted) listen();
				button.visible = housing.visible = false;
				lightPanel(false);
			} catch {
				// A browser may refuse a transient activation; the button can be retried.
			} finally {
				pending = false;
			}
		};
		button.userData.engageAccelerometer = enable;
	} else {
		listen();
	}
	return {
		animate(dt: number) {
			if (!meter?.casework.visible) return;
			const mix = -Math.expm1(-12 * dt);
			for (const [i, needle] of meter.needles.entries()) {
				const angle = angles[i];
				needle.visible = angle != null;
				if (angle != null)
					needle.rotation.z += mix * (angle - needle.rotation.z);
			}
		},
		disconnect() {
			events.abort();
		},
	};
}
