import type { Land } from './globe.js';
import type { DrawerMotion } from './writing-desk.js';
import type { StudyAudio } from './room-audio.js';
import type { RoomProfile } from './entry.js';
import { createFloorTarget } from './room-raycast.js';
import { createRoomControls } from './room-controls.js';
import * as T from 'three';
import * as assets from '../assets.js';
import { buildTerrestrialGlobe } from './globe.js';
import { buildChartBureau } from './bureau.js';
import { studyClimate, type LocalEnvironment } from './weather.js';
import type { CatalogueEntry } from './entry.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { buildArchitecture } from './architecture.js';
import { hangWallArt } from './wall-art.js';
import { hangCurtains } from './curtains.js';
import { layCarpet } from './carpet.js';
import { placeChairs } from './chairs.js';
import { buildWritingDesk } from './writing-desk.js';
import { buildPlanetaryModel } from './planetary-model.js';
import { buildReadingLights } from './reading-lights.js';
import { buildBureauLight } from './bureau-light.js';
import { buildBookcase } from './bookcase.js';
import { buildWritingTable } from './writing-table.js';
import { connectAccelerometer } from './accelerometer.js';
import { buildInstrumentPanel } from './instrument-panel.js';
import { rasterizeSvg } from './svg-image.js';
import { buildClock } from './clock.js';
import { buildArchiveFolio } from './archive-folio.js';
import { buildWindowWeather } from './window-weather.js';
import { createBookHandling } from './book-handling.js';

// All room dimensions are in metres, with the floor at y = 0.
export async function createReadingRoom(
	session: XRSession | undefined,
	sound: StudyAudio,
	archive: CatalogueEntry[],
	initialYear: string,
	controls: {
		stage: HTMLElement;
		clockMark: SVGSVGElement;
		shield: SVGSVGElement;
		profile: RoomProfile;
		getEnvironment: () => LocalEnvironment;
		leave: () => void;
	}
) {
	const { stage, profile } = controls;
	const renderer = new T.WebGLRenderer({
		antialias: true,
		powerPreference: 'high-performance',
	});
	renderer.setPixelRatio(Math.min(devicePixelRatio, 2.5));
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = T.PCFShadowMap;
	renderer.toneMapping = T.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.15;
	const scene = new T.Scene(),
		camera = new T.PerspectiveCamera(60, 1, 0.035, 80);
	const rig = new T.Group();
	scene.add(rig);
	rig.add(camera);
	const loader = new T.TextureLoader();
	const [
		oak,
		floorMap,
		rugPhoto,
		plaster,
		hide,
		logo,
		arms,
		land,
		landscape,
	] = await Promise.all([
		loader.loadAsync(assets.walnut),
		loader.loadAsync(assets.floorboards),
		loader.loadAsync(assets.rug),
		loader.loadAsync(assets.plaster),
		loader.loadAsync(assets.leather),
		rasterizeSvg(controls.clockMark, 168),
		rasterizeSvg(controls.shield, 600),
		new T.FileLoader<Land>()
			.setResponseType('json')
			.loadAsync(assets.globeLand),
		new T.CubeTextureLoader().loadAsync([
			assets.posx,
			assets.negx,
			assets.posy,
			assets.negy,
			assets.posz,
			assets.negz,
		]),
	]);
	oak.colorSpace = landscape.colorSpace = T.SRGBColorSpace;
	scene.background = new T.Color();
	scene.environment = landscape;
	scene.environmentIntensity = 0.37;
	oak.wrapS = oak.wrapT = T.RepeatWrapping;
	oak.anisotropy = 8;
	floorMap.colorSpace = T.SRGBColorSpace;
	floorMap.wrapS = floorMap.wrapT = T.RepeatWrapping;
	floorMap.anisotropy = 8;
	floorMap.repeat.set(3, 2.6);
	oak.repeat.set(1, 1);
	const workshop = createSceneWorkshop(scene, oak, plaster, hide);
	const { timber, brass, black, paper, mat, surface, boardGeometry } =
		workshop;
	const targets: T.Object3D[] = [];
	buildArchitecture(workshop, floorMap, targets);
	hangWallArt(workshop, arms);
	const terrestrial = buildTerrestrialGlobe({
		scene,
		timber,
		brass,
		surface,
		land,
		climate: studyClimate.state(new Date(), controls.getEnvironment()),
	});
	terrestrial.earth.userData.action = 'globe';
	targets.push(terrestrial.earth);
	const bookcase = buildBookcase(workshop, archive, targets);
	layCarpet(workshop, rugPhoto);
	const desk = buildWritingDesk(
		workshop,
		hide,
		profile,
		bookcase.years,
		targets
	);
	const seats = placeChairs(workshop, targets);
	const planetaryModel = buildPlanetaryModel(workshop, targets, sound);
	const lighting = buildReadingLights(workshop, targets, sound);
	// Daylight falls through the multi-pane casement and casts its shadow across the study.
	const skyLight = new T.HemisphereLight(0xffecce, 0xa38f78, 0.75);
	scene.add(skyLight);
	const sun = new T.DirectionalLight(0xffe5c3, 3.7);
	sun.position.set(-3.9, 4.5, -6.8);
	sun.target.position.set(0.2, 0.3, 0.2);
	scene.add(sun, sun.target);
	sun.castShadow = true;
	sun.shadow.radius = 3;
	sun.shadow.mapSize.set(2048, 2048);
	Object.assign(sun.shadow.camera, {
		left: -5,
		right: 5,
		top: 4.3,
		bottom: -4.3,
		far: 18,
	});
	sun.shadow.camera.updateProjectionMatrix();
	sun.shadow.normalBias = 0.012;
	sun.shadow.bias = -0.00012;
	hangCurtains(workshop);
	buildWritingTable(workshop, archive, hide, profile, targets);
	const instruments = buildInstrumentPanel(workshop);
	const accelerometer = connectAccelerometer(workshop, targets);
	const { clock, setTime } = buildClock(workshop, logo);
	const folio = buildArchiveFolio(
		workshop,
		archive,
		initialYear,
		profile,
		targets
	);
	workshop.finishStaticMeshes();
	folio.book.castShadow = false;
	folio.book.receiveShadow = false;
	const floorTarget = createFloorTarget(scene, targets);
	const reading = createBookHandling(
		workshop,
		targets,
		bookcase.bookcaseBounds,
		session,
		renderer,
		camera,
		sound,
		rig,
		floorTarget
	);
	const bureau = buildChartBureau({
		scene,
		clock,
		oak,
		brass,
		black,
		paper,
		mat,
		surface,
		boardGeometry,
		targets,
	});
	const bureauLight = buildBureauLight(workshop, targets, lighting.electric);
	const weather = buildWindowWeather(
		workshop,
		renderer,
		landscape,
		[lighting.lamp, lighting.pendant, bureauLight.bureauLamp],
		instruments.setDaylight,
		sun,
		skyLight,
		scene.background
	);
	const ear = new T.Vector3(),
		forward = new T.Vector3(),
		up = new T.Vector3(),
		orientation = new T.Quaternion();
	const contact = new T.Vector3();
	function drawerMotion(
		{ drawer, bottom }: Parameters<DrawerMotion>[0],
		moving: boolean,
		closing: boolean
	) {
		if (sound)
			sound.drawer(
				drawer,
				drawer.getWorldPosition(contact),
				bottom.scale.x * bottom.scale.z,
				moving,
				closing
			);
	}
	let lastEnvironment: LocalEnvironment | undefined;
	let lastTick = 0,
		minute = -1;
	function animate(now: number) {
		const elapsed = (now - lastTick) / 1000,
			dt = Math.min(0.06, elapsed);
		lastTick = now;
		bureau.animate(dt, drawerMotion);
		reading.animate(now);
		desk.animateDrawers(dt, drawerMotion);
		planetaryModel.animate(dt);
		lighting.animate(now);
		accelerometer?.animate(dt);
		const date = new Date(),
			tick = Math.floor(date.getTime() / 60000);
		const environment = controls.getEnvironment();
		if (tick !== minute || environment !== lastEnvironment) {
			minute = tick;
			lastEnvironment = environment;
			weather.updateClimate(date, environment);
			const { latitude, longitude, localHour, localMinute } =
				weather.climate;
			terrestrial.setLocation(latitude, longitude);
			setTime(localHour, localMinute);
		}
		if (sound) {
			const listener = session ? renderer.xr.getCamera() : camera;
			listener.getWorldPosition(ear);
			listener.getWorldQuaternion(orientation);
			forward.set(0, 0, -1).applyQuaternion(orientation);
			up.set(0, 1, 0).applyQuaternion(orientation);
			sound.update(
				ear,
				forward,
				up,
				clock.position,
				weather.climate,
				date.getTime()
			);
		}
		weather.falling(now, elapsed);
		renderer.render(scene, camera);
	}
	const input = createRoomControls({
		scene,
		session,
		renderer,
		rig,
		camera,
		stage,
		sound,
		targets,
		floorTarget,
		reading,
		bookcase,
		desk,
		terrestrial,
		seats,
		folio,
		planetaryModel,
		lighting,
		bureauLight,
		leave: controls.leave,
	});
	let closed = false;
	function close() {
		if (closed) return;
		closed = true;
		instruments.disconnect();
		accelerometer?.disconnect();
		sound?.close();
		reading.close();
		renderer.setAnimationLoop(null);
		input.disconnect();
		const resources = new Set<{ dispose(): void }>([
			weather.outdoors.texture,
			oak,
			floorMap,
			rugPhoto,
			weather.reflection,
			landscape,
		]);
		scene.traverse(o => {
			if (!(o instanceof T.Mesh || o instanceof T.Line)) return;
			resources.add(o.geometry);
			for (const material of Array.isArray(o.material)
				? o.material
				: [o.material]) {
				resources.add(material);
				if (material.map) resources.add(material.map);
			}
		});
		resources.forEach(r => r.dispose());
		renderer.dispose();
		renderer.domElement.remove();
	}
	await input.connect(close);
	renderer.setAnimationLoop(animate);
	return { close };
}
