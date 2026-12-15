import type { Wind } from './wind.js';
import { sashHeight, type buildSashWindow } from './sash-window.js';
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
	window: ReturnType<typeof buildSashWindow>,
	targets: T.Object3D[]
) {
	const { scene, mesh } = workshop;
	// Rain and snow fall just outside the casement.
	function snowflakes() {
		const vertices = [],
			indices = [];
		let seed = 131;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		for (let i = 0; i < 125; i++) {
			const x = (random() - 0.5) * 3.8,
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
			const o = mesh(geo, material, -2.04, 0, -3.82);
			o.visible = false;
			o.castShadow = o.receiveShadow = false;
			return o;
		});
	}
	const snow = snowflakes();
	// Capture the room from the glass before adding the glass itself.
	const reflection = new T.WebGLRenderTarget(512, 384);
	const reflectionCamera = new T.PerspectiveCamera(100, 4 / 3, 0.04, 30);
	reflectionCamera.position.set(-2.05, 1.8, -3.26);
	reflectionCamera.lookAt(-2.05, 1.8, 0);
	renderer.setRenderTarget(reflection);
	renderer.render(scene, reflectionCamera);
	renderer.setRenderTarget(null);
	const garden = buildGarden(scene);
	const rain = window.sashes.map((sash, i) =>
		createWindowRain(
			sash,
			garden.target.texture,
			reflection.texture,
			lights,
			targets,
			() => window.toggle(i),
			y =>
				i === 1 ||
				sash.position.y + y < window.sashes[1]!.position.y ||
				sash.position.y + y > window.sashes[1]!.position.y + sashHeight
		)
	);
	const transition = climateTransition();
	let climate: Climate, climateDate: Date;
	let progress = 1;
	function updateClimate(
		date: Date,
		environment: LocalEnvironment,
		now: number,
		time: Parameters<typeof studyClimate.state>[2],
		sky: Parameters<typeof studyClimate.state>[3]
	) {
		climate = studyClimate.state(date, environment, time, sky);
		climateDate = date;
		transition.set(climate, now);
		scene.userData.climate = climate;
		if (!transition.moving) applyClimate();
	}
	function applyClimate() {
		const w = transition.current;
		setWeatherInstruments(w);
		// The hemisphere light represents diffuse sky through the window.
		skyLight.intensity = 0.14 + w.daylight * (0.52 + 0.34 * w.cloud);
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
		for (const pane of rain) pane.update(elapsed, transition.current, wind);
		snow.forEach((o, i) => {
			o.visible = climate.kind === 'snow';
			o.position.y = 0.9 - ((now * 0.00041) % 3.2) + i * 3.2;
			o.position.x = -2.04 + 0.075 * Math.sin(now * 0.0008 + i);
		});
	}
	return {
		updateClimate,
		advance(now: number) {
			if (transition.moving) {
				progress = transition.sample(now);
				applyClimate();
			}
			return transition.current;
		},
		falling,
		exterior: garden.target,
		ground: garden.turf,
		reflection,
		get progress() {
			return progress;
		},
		get climate() {
			return climate;
		},
	};
}
