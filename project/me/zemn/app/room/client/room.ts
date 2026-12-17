import { adaptPaintedSurfaces } from './painted-surface.js';
import { layCabinetCable } from './cabinet-circuit.js';
import { wastepaperBasket } from './stationery.js';
import { furnishWritingDesk } from './correspondence.js';
import { buildHearth, hearthFootprint } from './hearth.js';
import { placeKeepsake, sofaTable } from './keepsake.js';
import { floorLampBase } from './floor-lamp.js';
import { hangSeasonalGallery, loadGalleryPrints } from './seasonal-gallery.js';
import { createHearthDraught, indoorWindAt, windAt } from './wind.js';
import { studyWindows } from './room-dimensions.js';
import { buildSashWindow } from './sash-window.js';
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
import { placeParlourPlants } from './parlour-plants.js';
import { buildHeatPump } from './heat-pump.js';
import { buildArchitecture } from './architecture.js';
import { hangWallArt } from './wall-art.js';
import { hangCurtains } from './curtains.js';
import { layCarpet } from './carpet.js';
import { placeChairs } from './chairs.js';
import type { RegisterAccess } from './register-cabinet.js';
import { buildWritingDesk } from './writing-desk.js';
import { buildReadingLights } from './reading-lights.js';
import { buildBureauLight } from './bureau-light.js';
import { buildBookcase } from './bookcase.js';
import { buildWritingTable } from './writing-table.js';
import { connectAccelerometer } from './accelerometer.js';
import { buildInstrumentPanel } from './instrument-panel.js';
import { rasterizeSvg } from './svg-image.js';
import { buildClock } from './clock.js';
import { placeBiography } from './biography-book.js';
import { buildWindowWeather } from './window-weather.js';
import { createBookHandling } from './book-handling.js';

// All room dimensions are in metres, with the floor at y = 0.
export async function createReadingRoom(
	session: XRSession | undefined,
	sound: StudyAudio,
	archive: CatalogueEntry[],
	controls: {
		stage: HTMLElement;
		signal: AbortSignal;
		clockMark: SVGSVGElement;
		shield: SVGSVGElement;
		profile: RoomProfile;
		languages: readonly string[];
		motionPermission: Promise<boolean>;
		getEnvironment: () => LocalEnvironment;
		drawerAccess: RegisterAccess;
		leave: () => void;
	}
) {
	const { stage, profile } = controls;
	const loader = new T.TextureLoader();
	const [oak, floorMap, rugPhoto, plaster, hide, logo, arms, land, prints] =
		await Promise.all([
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
			loadGalleryPrints(loader),
		]);
	controls.signal.throwIfAborted();
	const renderer = new T.WebGLRenderer({
		antialias: true,
		powerPreference: 'high-performance',
	});
	adaptPaintedSurfaces(renderer);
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
	oak.colorSpace = T.SRGBColorSpace;
	scene.background = new T.Color();
	scene.environmentIntensity = 0.37;
	oak.wrapS = oak.wrapT = T.RepeatWrapping;
	oak.anisotropy = 8;
	floorMap.colorSpace = T.SRGBColorSpace;
	floorMap.wrapS = floorMap.wrapT = T.RepeatWrapping;
	floorMap.anisotropy = 8;
	floorMap.repeat.set(3, 2.6);
	oak.repeat.set(1, 1);
	const workshop = createSceneWorkshop(
		scene,
		oak,
		plaster,
		hide,
		controls.languages
	);
	const { timber, brass, black, paper, mat, surface, boardGeometry } =
		workshop;
	const targets: T.Object3D[] = [];
	const { record } = workshop.furniture;
	buildArchitecture(workshop, floorMap, targets);
	const hearth = buildHearth(workshop, targets);
	const updateDraught = createHearthDraught();
	const windows = studyWindows.map(opening => buildSashWindow(workshop, targets, opening));
	hangWallArt(workshop, arms);
	hangSeasonalGallery(workshop, targets, prints);
	const souvenir = prints[0];
	if (souvenir) record('sideTable', () => placeKeepsake(workshop, souvenir, targets));
	furnishWritingDesk(workshop, targets);
	const heatPump = buildHeatPump(workshop);
	const terrestrial = record('globe', () => buildTerrestrialGlobe({
		scene,
		timber,
		brass,
		surface,
		text: workshop.text,
		land,
		climate: studyClimate.state(new Date(), controls.getEnvironment()),
	}));
	terrestrial.earth.userData.action = 'globe';
	targets.push(terrestrial.earth);
	const years = [...new Set(archive.map(entry => entry.year))];
	layCarpet(workshop, rugPhoto);
	const desk = record('desk', () => buildWritingDesk(
		workshop,
		hide,
		profile,
		years,
		targets,
		heatPump,
		controls.drawerAccess
	));
	const basket = record('basket', () => {
		const basket = wastepaperBasket();
		basket.position.set(-0.71, 0.012, 0.29);
		scene.add(basket);
		return basket;
	});
	const plants = placeParlourPlants(workshop, heatPump.position);
	const seats = placeChairs(workshop, targets);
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
	const curtains = hangCurtains(workshop, targets, session ? undefined : stage);
	record('table', () => buildWritingTable(workshop, hide, targets));
	layCabinetCable(workshop);
	const instruments = buildInstrumentPanel(workshop, targets);
	const accelerometer = connectAccelerometer(
		workshop,
		targets,
		controls.motionPermission
	);
	const clock = record('clock', () => buildClock(workshop, logo));
	placeBiography(workshop, profile, targets);
	const bureau = record('bureau', () => buildChartBureau({
		scene,
		oak,
		brass,
		paper,
		mat,
		surface,
		boardGeometry,
		targets,
	}));
	const bookcase = buildBookcase(workshop, archive, years, profile.author, targets, renderer, controls.drawerAccess);
	workshop.finishStaticMeshes();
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
	const bureauLight = buildBureauLight(workshop, targets, lighting.electric);
	const weather = buildWindowWeather(
		workshop,
		renderer,
		[
			lighting.lamp,
			lighting.pendant,
			bureauLight.bureauLamp,
			lighting.floorLamp,
		],
		instruments.setWeather,
		sun,
		skyLight,
		scene.background,
		windows,
		targets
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
	let lastTime: string | undefined, lastSky: string | undefined, lastSeason: string | undefined;
	let lastTick = 0,
		minute = -1;
	function animate(now: number, frame?: XRFrame) {
		const elapsed = (now - lastTick) / 1000,
			dt = Math.min(0.06, elapsed);
		lastTick = now;
		bureau.animate(dt, drawerMotion);
		desk.animateDrawers(dt, drawerMotion);
		input.advance(dt);
		bookcase.advance(dt);
		reading.animate(now);
		lighting.animate(now);
		for (const sashWindow of windows) sashWindow.advance(dt);
		instruments.advance(dt);
		accelerometer?.animate(dt);
		const date = new Date(),
			tick = Math.floor(date.getTime() / 60000);
		const environment = controls.getEnvironment();
		const time = desk.instruments.time.value,
			sky = desk.instruments.sky.value,
			season = desk.instruments.season.value;
		if (
			tick !== minute ||
			environment !== lastEnvironment ||
			time !== lastTime ||
			sky !== lastSky ||
			season !== lastSeason
		) {
			lastTime = time;
			lastSky = sky;
			lastSeason = season;
			minute = tick;
			lastEnvironment = environment;
			const previous = weather.climate;
			weather.updateClimate(date, environment, now, time, sky, season);
			if (
				previous &&
				(previous.latitude !== weather.climate.latitude ||
					previous.longitude !== weather.climate.longitude)
			)
				terrestrial.recenter();
		}
		const displayed = weather.advance(now, curtains.advance(dt));
		const wind = windAt(date.getTime(), displayed);
		const fanLoad = heatPump.update(displayed.temp, elapsed);
		const draught = updateDraught(wind, indoorWindAt(wind, windows, hearth.position), dt);
		const fireLevel = hearth.advance(heatPump.fireLit, dt, draught);
		plants.advance(fanLoad, dt, plants.stands.map(stand => indoorWindAt(wind, windows, stand)));
		clock.setTime(displayed.hour, displayed.localMinute, date.getTime());
		terrestrial.setLocation(displayed.latitude, displayed.longitude);
		terrestrial.orient(weather.progress);
		if (sound) {
			const listener = session ? renderer.xr.getCamera() : camera;
			listener.getWorldPosition(ear);
			listener.getWorldQuaternion(orientation);
			forward.set(0, 0, -1).applyQuaternion(orientation);
			up.set(0, 1, 0).applyQuaternion(orientation);
			if (session && frame) input.trackSteps(frame);
			sound.update(
				ear,
				forward,
				up,
				clock.movementPosition,
				heatPump.position,
				fanLoad,
				hearth.position,
				fireLevel,
				draught,
				displayed,
				wind,
				date.getTime()
			);
		}
		weather.falling(now, elapsed, wind);
		renderer.render(scene, camera);
	}
	targets.push(weather.ground);
	const input = createRoomControls({
		ground: weather.ground,
		curtainBlocksVisitor: curtains.blocksVisitor,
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
		basket,
		terrestrial,
		seats: [...seats, ...plants.stands, floorLampBase, clock.footprint, hearthFootprint, hearth.settle, sofaTable],
		lighting,
		bureauLight,
		leave: controls.leave,
	});
	let closed = false;
	function close() {
		if (closed) return;
		closed = true;
		controls.signal.removeEventListener('abort', close);
		instruments.disconnect();
		accelerometer?.disconnect();
		sound?.close();
		reading.close();
		renderer.setAnimationLoop(null);
		input.disconnect();
		curtains.disconnect();
		const resources = new Set<{ dispose(): void }>([
			weather.exterior,
			oak,
			floorMap,
			rugPhoto,
			...weather.reflections,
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
	controls.signal.addEventListener('abort', close, { once: true });
	try {
		await input.connect(close);
		if (!closed) renderer.setAnimationLoop(animate);
	} catch (error) {
		close();
		throw error;
	}
	return {
		close,
		putDownBook: reading.putDownBook,
	};
}
