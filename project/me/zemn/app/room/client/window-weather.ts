import { createSillRain } from './sill-rain.js';
import type { Wind } from './wind.js';
import type { buildSashWindow } from './sash-window.js';
import { climateTransition } from './climate-transition.js';
import type { Climate, LocalEnvironment } from './weather.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { buildGarden } from './garden.js';
import { studyClimate } from './weather.js';
import { createWindowRain } from './window-rain.js';

export function buildWindowWeather(
	workshop: SceneWorkshop,
	renderer: T.WebGLRenderer,
	lights: readonly [T.Light, T.Light, T.Light, T.Light],
	setWeatherInstruments: (climate: Climate) => void,
	sun: T.DirectionalLight,
	skyLight: T.HemisphereLight,
	skyColour: T.Color,
	windows: readonly ReturnType<typeof buildSashWindow>[],
	targets: T.Object3D[]
) {
	const { scene, mesh } = workshop;
	function snowflakes(window: (typeof windows)[number], index: number) {
		const vertices = [],
			indices = [];
		let seed = 131 + 71 * index;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		for (let i = 0; i < 125; i++) {
			const x = (random() - 0.5) * (window.opening.width + 1.2),
				y = random() * 3.2,
				z = -random() * 0.78;
			const radius = 0.004 + random() * 0.006,
				length = radius * 1.7;
			const k = vertices.length / 3;
			vertices.push(
				x - radius,
				y,
				z,
				x + radius,
				y,
				z,
				x + radius,
				y + length,
				z,
				x - radius,
				y + length,
				z
			);
			indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
		}
		const geo = new T.BufferGeometry();
		geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		const material = new T.MeshBasicMaterial({
			color: 0xc6d5dd,
			side: T.DoubleSide,
		});
		return [0, 1].map(() => {
			const o = mesh(geo, material, 0, 0, 0);
			o.rotation.y = window.opening.yaw;
			o.visible = false;
			o.castShadow = o.receiveShadow = false;
			return o;
		});
	}
	const snow = windows.map(snowflakes);
	// Capture each wall's view of the room before either pane is glazed.
	const probes = windows.map(({ opening }) => {
		const normal = new T.Vector3(Math.sin(opening.yaw), 0, Math.cos(opening.yaw));
		const camera = new T.PerspectiveCamera(100, 4 / 3, 0.04, 30);
		camera.position.set(opening.x, 1.8, opening.z).addScaledVector(normal, 0.07);
		camera.lookAt(camera.position.clone().add(normal));
		const target = new T.WebGLRenderTarget(1024, 768, { samples: 2 });
		renderer.setRenderTarget(target);
		renderer.render(scene, camera);
		return { camera, normal, target };
	});
	renderer.setRenderTarget(null);
	const garden = buildGarden(scene);
	const rain = windows.flatMap((window, index) => {
		const { target, camera, normal } = probes[index]!;
		return window.lights.map(light =>
			createWindowRain(
				light, garden.target.texture, target.texture,
				camera.position, normal, lights, targets
			)
		);
	});
	const sillRain = windows.map(window => createSillRain(window));
	const transition = climateTransition();
	let climate: Climate, climateDate: Date;
	let progress = 1;
	function updateClimate(
		date: Date,
		environment: LocalEnvironment,
		now: number,
		time: Parameters<typeof studyClimate.state>[2],
		sky: Parameters<typeof studyClimate.state>[3],
		season: Parameters<typeof studyClimate.state>[4] = 'Local'
	) {
		climate = studyClimate.state(date, environment, time, sky, season);
		climateDate = date;
		transition.set(climate, now);
		scene.userData.climate = climate;
		if (!transition.moving) applyClimate();
	}
	let diffuseSky = skyLight.intensity, uncovered = 1;
	function applyClimate() {
		const w = transition.current;
		setWeatherInstruments(w);
		// The hemisphere light represents diffuse sky through the window.
		diffuseSky = 0.14 + w.daylight * (0.52 + 0.34 * w.cloud);
		garden.setWindowLight(skyLight, diffuseSky, uncovered);
		skyColour.setRGB(
			0.001 + 0.22 * w.daylight,
			0.0015 + 0.27 * w.daylight,
			0.003 + 0.34 * w.daylight
		);
		scene.environmentIntensity = 0.12 + 0.26 * w.daylight;
		sun.color.setRGB(1, 0.91 - 0.29 * w.twilight, 0.79 - 0.34 * w.twilight);
		garden.update(
			w,
			climateDate,
			renderer,
			sun,
			skyLight,
			transition.sun,
			!transition.moving
		);
	}
	function falling(now: number, elapsed: number, wind: Wind) {
		const w = transition.current;
		const lamp = Math.min(1, lights.reduce((sum, light) => sum + light.intensity, 0));
		for (const update of sillRain) update(elapsed, w.kind === 'rain' ? w.wet : 0, w.daylight, lamp, wind);
		for (const pane of rain) pane.update(elapsed, transition.current, wind);
		snow.forEach((flakes, index) => {
			const { opening } = windows[index]!;
			const { normal } = probes[index]!;
			for (const [i, o] of flakes.entries()) {
				o.visible = climate.kind === 'snow';
				o.position.set(opening.x, 0.9 - ((now * 0.00041) % 3.2) + i * 3.2, opening.z);
				o.position.addScaledVector(normal, -0.49);
				o.translateX(0.075 * Math.sin(now * 0.0008 + i + index));
			}
		});
	}
	return {
		updateClimate,
		advance(now: number, openFraction: number) {
			const curtainsMoved = uncovered !== openFraction;
			uncovered = openFraction;
			if (transition.moving) {
				progress = transition.sample(now);
				applyClimate();
			} else if (curtainsMoved) garden.setWindowLight(skyLight, diffuseSky, uncovered);
			return transition.current;
		},
		falling,
		exterior: garden.target,
		ground: garden.turf,
		reflections: probes.map(probe => probe.target),
		get progress() {
			return progress;
		},
		get climate() {
			return climate;
		},
	};
}
