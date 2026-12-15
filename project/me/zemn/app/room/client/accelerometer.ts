import { shell } from './room-dimensions.js';
import { graduations } from '#root/ts/math/graduations/index.js';
import { hangFromRail } from './picture-rail.js';
import { buildPanelLight } from './panel-light.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

const axes = ['x', 'y', 'z'] as const;
const gravity = 9.80665;
const halfSweep = Math.PI * 0.38;

function instrument(workshop: SceneWorkshop) {
	const { scene, brass, dark, black } = workshop;
	const casework = new T.Group();
	casework.name = 'Three-axis accelerometer';
	casework.position.set(shell.west - 0.03, 1.55, shell.north - 0.42);
	casework.rotation.y = -Math.PI / 2;
	scene.add(casework);
	const back = new T.Mesh(new T.BoxGeometry(0.386, 1.04, 0.06), dark);
	casework.add(back);
	for (const x of [-0.155, 0.155])
		hangFromRail(workshop, casework, 'west', [new T.Vector3(x, 0.523, 0)]);

	const plate = workshop.surface(720, 114, c => {
		c.fillStyle = '#c1a478';
		c.fillRect(0, 0, 720, 114);
		c.strokeStyle = c.fillStyle = '#352c20';
		c.strokeRect(9, 9, 702, 96);
		c.font = 'bold 66px Georgia';
		c.textAlign = 'center';
		c.fillText(workshop.text('Accelerometer'), 360, 78);
	}).texture;
	const title = new T.Mesh(
		new T.PlaneGeometry(0.344, 0.055),
		workshop.mat(0xffffff, { map: plate })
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
		const face = workshop.surface(512, 512, c => {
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
			c.fillText(axis.toUpperCase() + workshop.text(' AXIS'), 0, 77);
			c.font = 'italic 34px Georgia';
			c.fillText('g', 0, 134);
		}).texture;
		const dial = new T.Group();
		dial.position.set(0, 0.279 - 0.31 * i, 0.038);
		casework.add(dial);
		dial.add(
			new T.Mesh(faceGeometry, workshop.mat(0xffffff, { map: face })),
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
	targets: T.Object3D[],
	permission: Promise<boolean>
) {
	const events = new AbortController();
	let meter: ReturnType<typeof instrument> | undefined;
	let fixture: T.Group | undefined;
	function lightPanel(visible: boolean) {
		if (visible && !fixture)
			fixture = buildPanelLight(workshop, targets, shell.north - 0.42, 'accelerometer', 2.18, 1.57);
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

	void permission.then(granted => {
		if (granted && !events.signal.aborted) listen();
	});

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
