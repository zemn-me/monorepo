import { bathPlaque, buildBathroom } from './bathroom.js';
import { visitorLayer } from './visitor-layer.js';
import { createLetterEditor } from './letter-editor.js';
import type { LetterDraft } from './letter-draft.js';
import { retainRoomShadows, scheduleRoomShadows } from './retained-shadows.js';
import { adaptPaintedSurfaces } from './painted-surface.js';
import { layCabinetCable } from './cabinet-circuit.js';
import { wastepaperBasket } from './stationery.js';
import { furnishWritingDesk } from './correspondence.js';
import { buildStudyFittings } from './study-fittings.js';
import { installStudyFixtureDepth } from './baked-local-lights.js';
import { hearthFootprint } from './hearth.js';
import { placeSideTable, sofaTable } from './keepsake.js';
import { floorLampBase } from './floor-lamp.js';
import { loadGalleryPrints } from './seasonal-gallery.js';
import { createHearthDraught, indoorWindAt, windAt } from './wind.js';
import { studyViewDistance, studyWindows } from './room-dimensions.js';
import { lastTrainArrival } from './train-sound.js';
import { trainSeconds } from './railway.js';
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
import { brushCarpetPile } from './carpet-pile.js';
import { layCarpet } from './carpet.js';
import { bakeStudyContacts } from './surface-contact.js';
import { placeChairs } from './chairs.js';
import type { RegisterAccess } from './register-cabinet.js';
import { buildWritingDesk } from './writing-desk.js';
import { buildBookcase } from './bookcase.js';
import { buildWritingTable } from './writing-table.js';
import { buildInstrumentPanel } from './instrument-panel.js';
import { rasterizeSvg } from './svg-image.js';
import { buildClock, connectClockDoor } from './clock.js';
import { placeBiography } from './biography-book.js';
import { loadGardenSpecimens } from './orchard-specimen.js';
import { buildWindowWeather } from './window-weather.js';
import { createBookHandling } from './book-handling.js';

// All room dimensions are in metres, with the floor at y = 0.
export async function createReadingRoom(
	session: XRSession | undefined,
	sound: StudyAudio,
	archive: CatalogueEntry[],
	controls: {
		stage: HTMLElement;
		letterRoot: HTMLElement;
		draft: LetterDraft;
		signal: AbortSignal;
		clockMark: SVGSVGElement;
		shield: SVGSVGElement;
		profile: RoomProfile & { initials: string };
		languages: readonly string[];
		fixtureDepth:ArrayBuffer;
		getEnvironment: () => LocalEnvironment;
		onFirstFrame: () => void;
		drawerAccess: RegisterAccess;
		leave: () => void;
	}
) {
	const { stage, profile } = controls;
	const loader = new T.TextureLoader();
	const [oak, cabinetWalnut, plottingOak, floorMap, plaster, hide, hideNormal, hideRoughness, logo, arms, highgate, cat, land, prints, orchardSpecimen, outdoorMaps] =
		await Promise.all([
			loader.loadAsync(assets.walnut),
			loader.loadAsync(assets.cabinetWalnut),
			loader.loadAsync(assets.plottingOak),
			loader.loadAsync(assets.floorboards),
			loader.loadAsync(assets.plaster),
			loader.loadAsync(assets.leather),
			loader.loadAsync(assets.hideNormal),
			loader.loadAsync(assets.hideRoughness),
			rasterizeSvg(controls.clockMark, 168),
			rasterizeSvg(controls.shield, 600),
			loader.loadAsync('/wallpaper.jpg'),
			loader.loadAsync(assets.highgateCat),
			new T.FileLoader<Land>()
				.setResponseType('json')
				.loadAsync(assets.globeLand),
			loadGalleryPrints(loader),
			loadGardenSpecimens(),
			Promise.all([assets.orchardGrass, assets.orchardPath, assets.orchardGrassNormal, assets.orchardPathNormal, assets.barnBoards, assets.barnSlate, assets.gateSandstone, assets.shedWood, assets.orchardBrick, assets.orchardBrickNormal, assets.woodlandBare, assets.woodlandLeaf, assets.farwayFields, assets.farwayHay, assets.bankStone, assets.bankStoneNormal, assets.thornLeaves, assets.farwayFieldwork, assets.farwayHaycut, assets.lunarAlbedo].map(url => loader.loadAsync(url))),
		]);
	controls.signal.throwIfAborted();
	const renderer = new T.WebGLRenderer({
		antialias: true,
		powerPreference: 'high-performance',
	});
	const advancePaint = adaptPaintedSurfaces(renderer);
	renderer.setPixelRatio(Math.min(devicePixelRatio, 2.5));
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = T.PCFShadowMap;
	renderer.toneMapping = T.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.15;
	// The faceted door grip and ink bottle sample this scene-colour buffer at close range.
	renderer.transmissionResolutionScale = 0.5;
	const scene = new T.Scene(),
		camera = new T.PerspectiveCamera(60, 1, 0.035, studyViewDistance);
	camera.layers.enable(visitorLayer);
	const rig = new T.Group();
	scene.add(rig);
	rig.add(camera);
	oak.colorSpace = cabinetWalnut.colorSpace = plottingOak.colorSpace = T.SRGBColorSpace;
	for (const scan of [cabinetWalnut, plottingOak]) {
		scan.wrapS = scan.wrapT = T.RepeatWrapping;
		scan.repeat.set(1 / (0.70 * 1.8), 1 / (0.65 * 1.8));
		scan.anisotropy = 8;
	}
	// The cabinet cuts use U for length; the plotting planks use V.
	cabinetWalnut.rotation = Math.PI / 2;
	scene.background = new T.Color();
	scene.environmentIntensity = 0.37;
	oak.wrapS = oak.wrapT = T.RepeatWrapping;
	oak.anisotropy = 8;
	floorMap.colorSpace = T.SRGBColorSpace;
	floorMap.wrapS = floorMap.wrapT = T.RepeatWrapping;
	floorMap.anisotropy = 8;
	floorMap.repeat.set(1, 1);
	oak.repeat.set(1, 1);
	const workshop = createSceneWorkshop(
		scene,
		oak,
		plaster,
		hide,
		controls.languages,
		{ normal: hideNormal, roughness: hideRoughness }
	);
	renderer.domElement.addEventListener('webglcontextlost', workshop.releasePaintedTextures);
	const { timber, brass, black, paper, mat, surface, boardGeometry } =
		workshop;
	const targets: T.Object3D[] = [];
	const { record } = workshop.furniture;
	const { boards: floorBoards, wainscoting } = buildArchitecture(workshop, floorMap, targets, cabinetWalnut);
	const {hearth,lighting,bureauLight}=buildStudyFittings(workshop,targets,prints,sound);
	const updateDraught = createHearthDraught();
	const windows = studyWindows.map(opening => buildSashWindow(workshop, targets, opening));
	const catPrint = hangWallArt(workshop, arms, highgate, cat);
	record('sideTable', () => placeSideTable(workshop));
	const { inkReservoir, contactCasters } = furnishWritingDesk(workshop, targets);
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
	const carpets = layCarpet(workshop);
	const desk = record('desk', () => buildWritingDesk(
		workshop,
		hide,
		profile,
		archive.map(entry => entry.year),
		targets,
		heatPump,
		controls.drawerAccess,
		cabinetWalnut
	));
	const basket = record('basket', () => {
		const basket = wastepaperBasket(workshop);
		// The willow base settles into the central carpet pile.
		basket.position.set(-0.71, 0.005, 0.29);
		scene.add(basket);
		return basket;
	});
	const plants = placeParlourPlants(workshop, heatPump.position);
	const seats = placeChairs(workshop, targets, cabinetWalnut);
	// Daylight falls through the multi-pane casement and casts its shadow across the study.
	const skyLight = new T.HemisphereLight(0xffecce, 0xa38f78, 0.75);
	scene.add(skyLight);
	const sun = new T.DirectionalLight(0xffe5c3, 3.7);
	sun.position.set(-3.9, 4.5, -6.8);
	sun.target.position.set(0.2, 0.3, 0.2);
	scene.add(sun, sun.target);
	sun.castShadow = true;
	sun.shadow.radius = 2.5;
	// A 10 m projection at 2048 samples resolves a 5 mm edge on the desk.
	const shadowSize = Math.min(renderer.capabilities.maxTextureSize, 2048);
	sun.shadow.mapSize.set(shadowSize, shadowSize);
	Object.assign(sun.shadow.camera, {
		left: -5,
		right: 5,
		top: 4.3,
		bottom: -4.3,
		far: 18,
	});
	sun.shadow.camera.updateProjectionMatrix();
	sun.shadow.normalBias = 0.006;
	sun.shadow.bias = -0.00012;
	const advanceCurtains = hangCurtains(workshop, targets, session ? undefined : stage);
	record('table', () => buildWritingTable(workshop, hide, targets, plottingOak));
	layCabinetCable(workshop);
	const instruments = buildInstrumentPanel(workshop, targets);
	const clock = record('clock', () => buildClock(workshop, logo, cabinetWalnut));
	const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
	const clockControls: ReturnType<typeof connectClockDoor>[] = [];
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
	const measure = document.createElement('canvas').getContext('2d');
	if (!measure) throw new Error('Canvas 2D is unavailable');
	const bookcase = buildBookcase(workshop, archive, profile, targets, renderer, measure, controls.drawerAccess, cabinetWalnut, session ? undefined : stage, (): boolean => input.bookInUse);
	workshop.finishStaticMeshes();
	const contacts = bakeStudyContacts(renderer, workshop, [floorBoards, hearth.slate, ...carpets.map(rug => rug.material)],
		desk.blotter, contactCasters, wainscoting);
	brushCarpetPile(workshop, carpets);
	bathPlaque(workshop,targets);
	let bathroom: ReturnType<typeof buildBathroom> | undefined;
	const floorTarget = createFloorTarget(scene, targets);
	const reading = createBookHandling(
		workshop,
		targets,
		bookcase.bookcaseBounds,
		session,
		camera,
		sound,
		rig,
		floorTarget,
		stage
	);
	const [grass, path, grassNormal, pathNormal, boards, slate, stone, wood, brick, brickNormal, bare, leaf, fields, hay, bankStone, bankStoneNormal, thornLeaves, fieldwork, haycut, lunarAlbedo] = outdoorMaps;
	for (const texture of outdoorMaps) {
		texture.colorSpace = [brickNormal, grassNormal, pathNormal, bankStoneNormal].includes(texture) ? T.NoColorSpace : T.SRGBColorSpace;
		if (texture !== bare && texture !== leaf && texture !== fields && texture !== hay && texture !== fieldwork && texture !== haycut && texture !== lunarAlbedo) texture.wrapS = texture.wrapT = T.RepeatWrapping;
		texture.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
	}
	// A shadow map describes the light and its casters; walking the camera
	// around a stationary desk does not invalidate it. Share refreshes among
	// the practicals and the sun, retaining the full-resolution maps.
	const lights = [sun, lighting.pendant, lighting.lamp, lighting.floorLamp, bureauLight.bureauLamp];
	const refreshShadows = scheduleRoomShadows(lights, sun);
	const disconnectLampBake=installStudyFixtureDepth(renderer,scene,new Int32Array(controls.fixtureDepth));
	const disconnectShadows = retainRoomShadows(renderer, scene, lights);
	let lastDrawerMotion = -Infinity;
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
		targets,
		orchardSpecimen,
		{ grass: grass!, path: path!, grassNormal: grassNormal!, pathNormal: pathNormal!, boards: boards!, slate: slate!, stone: stone!, wood: wood!,
			brick: brick!, brickNormal: brickNormal!, fields: fields!, hay: hay!, fieldwork: fieldwork!, haycut: haycut!, lunarAlbedo: lunarAlbedo!, bankStone: bankStone!, bankStoneNormal: bankStoneNormal!, woodland: { bare: bare!, leaf: leaf!, thorn: thornLeaves! } }
	);
	weather.cullGardenForViewer(camera);
	function restoreLighting() {
		contacts.repaint();
		weather.restoreLighting(performance.now());
	}
	renderer.domElement.addEventListener('webglcontextrestored', restoreLighting);
	const ear = new T.Vector3(),
		forward = new T.Vector3(),
		up = new T.Vector3(),
		orientation = new T.Quaternion();
	const contact = new T.Vector3(), drawerSize = new T.Vector3();
	function drawerMotion(
		{ drawer, bottom }: Parameters<DrawerMotion>[0],
		moving: boolean,
		closing: boolean
	) {
		if (moving && lastTick !== undefined) lastDrawerMotion = lastTick;
		if (sound) {
			bottom.getWorldScale(drawerSize);
			sound.drawer(
				drawer,
				bottom.getWorldPosition(contact),
				drawerSize.x * drawerSize.z,
				moving,
				closing
			);
		}
	}
	let lastEnvironment: LocalEnvironment | undefined;
	let lastTime: typeof desk.instruments.time.value | undefined,
		lastSky: typeof desk.instruments.sky.value | undefined,
		lastSeason: typeof desk.instruments.season.value | undefined;
	let wind = { x: 0, z: 0 };
	let previousOpening = 0, lastWindowMotion = -Infinity;
	let onFirstFrame: (() => void) | undefined = controls.onFirstFrame;
	let lastTick: number | undefined;
	let minute = -1;
	function animate(now: number, frame?: XRFrame) {
		const elapsed = (now - (lastTick ?? now)) / 1000,
			dt = Math.min(0.06, elapsed);
		lastTick = now;
		bureau.animate(dt, drawerMotion);
		desk.animateDrawers(dt, drawerMotion, now);
		input.advance(dt, elapsed, now);
		weather.setPassage(desk.instruments.travel.value==='Grounds');
		bookcase.advance(dt, drawerMotion);
		reading.animate(now);
		for (const control of clockControls) control.setReading(input.bookInUse);
		lighting.animate(now);
		for (const sashWindow of windows) sashWindow.advance(dt);
		instruments.advance(dt);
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
			hearth.showStockings(weather.climate.christmasStockings, profile.initials);
			if (
				previous &&
				(previous.latitude !== weather.climate.latitude ||
					previous.longitude !== weather.climate.longitude)
			)
				terrestrial.recenter();
		}
		const widths = advanceCurtains(dt, wind, windows);
		const opening = widths.reduce((sum, width) => sum + width, 0) +
			windows.reduce((sum, window) => sum + window.openArea, 0);
		if (Math.abs(opening - previousOpening) > 0.0005) lastWindowMotion = now;
		previousOpening = opening;
		const displayed = weather.advance(now, widths);
		wind = windAt(date.getTime(), displayed);
		const fanLoad = heatPump.update(displayed.temp, elapsed);
		const draught = updateDraught(wind, indoorWindAt(wind, windows, hearth.position), dt);
		const fireLevel = hearth.advance(heatPump.fireLit, dt, draught);
		plants.advance(fanLoad, dt, plants.stands.map(stand => indoorWindAt(wind, windows, stand)));
		for (const door of [clock.hood, clock.trunk])
			if (door.advance(dt, reducedMotion.matches)) sound?.switchSound(door.group.getWorldPosition(new T.Vector3()), false);
		clock.setTime(displayed.hour, displayed.localMinute, date.getTime());
		terrestrial.setLocation(displayed.latitude, displayed.longitude);
		terrestrial.orient(weather.progress);
		if (session) input.trackSteps(now, frame);
		const viewer = input.viewer;
		if (sound && viewer) viewer.getWorldPosition(ear);
		const stillArriving = (t: number) => !!sound && !!viewer && t < lastTrainArrival(ear,displayed.temp);
		const seconds = desk.instruments.dispatchedSeconds(now,stillArriving) ?? (time === 'Local'
			? trainSeconds(weather.climate.localHour, weather.climate.localMinute, date.getTime(),stillArriving)
			: undefined);
		weather.advanceTrain(seconds);
		if (sound && viewer) {
			viewer.getWorldQuaternion(orientation);
			forward.set(0, 0, -1).applyQuaternion(orientation);
			up.set(0, 1, 0).applyQuaternion(orientation);
			sound.train(seconds, ear, windows[1]!.openArea, displayed, weather.terrainHeight);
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
				date.getTime(),
				windows,
				weather.birdPerches
			);
		}
		weather.falling(now, elapsed, wind);
		refreshShadows(now, weather.gardenShadow, reading.isReading || now - Math.max(lastDrawerMotion, lastWindowMotion) < 200);
		if (viewer) advancePaint(now, viewer);
		if (input.bathroom) {
			input.bathroom.advance(dt);
			input.bathroom.scene.environment = scene.environment;
			renderer.render(input.bathroom.scene, camera);
		} else renderer.render(scene, camera);
		if (onFirstFrame) {
			onFirstFrame();
			onFirstFrame = undefined;
		}
	}
	targets.push(weather.ground);
	const letter = createLetterEditor(workshop, controls.letterRoot, controls.draft, profile.email, session);
	const input = createRoomControls({
		upstairs: () => bathroom ??= buildBathroom(workshop,sound),
		letter,
		ground: weather.ground,
		surfaceAt: weather.surfaceAt,
		curtainBlocksVisitor: advanceCurtains.blocksVisitor,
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
		seats: [...seats, hearth.settle],
		fixtures: [...plants.stands, floorLampBase, clock.footprint, hearthFootprint, sofaTable],
		lighting,
		bureauLight,
		leave: controls.leave,
	});
	const putDownBook = () => letter.close() || input.putDownBook();
	let closed = false;
	// Keep the small print on the entry path. A close view can resolve the
	// source photograph, including when only part of the mount is in frame.
	const catPosition = catPrint.getWorldPosition(new T.Vector3());
	const eyePosition = new T.Vector3();
	let nextDetailAttempt = 0;
	catPrint.onBeforeRender = (_renderer, _scene, eye) => {
		if (performance.now() < nextDetailAttempt || renderer.capabilities.maxTextureSize <= cat.image.width) return;
		if (eye.getWorldPosition(eyePosition).distanceToSquared(catPosition) > 1.5 ** 2) return;
		nextDetailAttempt = Infinity;
		loader.load(assets.highgateCatDetail, detail => {
			if (closed) {
				detail.dispose();
				return;
			}
			detail.colorSpace = T.SRGBColorSpace;
			detail.anisotropy = renderer.capabilities.getMaxAnisotropy();
			catPrint.material.map = detail;
			cat.dispose();
		}, undefined, () => { nextDetailAttempt = performance.now() + 30_000; });
	};
	function close() {
		if (closed) return;
		closed = true;
		controls.signal.removeEventListener('abort', close);
		renderer.domElement.removeEventListener('webglcontextrestored', restoreLighting);
		renderer.domElement.removeEventListener('webglcontextlost', workshop.releasePaintedTextures);
		disconnectShadows();
		disconnectLampBake();
		for (const control of clockControls) control.disconnect();
		instruments.disconnect();
		sound?.close();
		reading.close();
		letter.dispose();
		renderer.setAnimationLoop(null);
		input.disconnect();
		advanceCurtains.disconnect();
		bookcase.disconnect();
		const resources = new Set<{ dispose(): void }>([
			weather.exterior,
			...contacts.targets,
			oak, cabinetWalnut, plottingOak,
			floorMap,
			hideNormal, hideRoughness, ...outdoorMaps,
			weather.solarGlare,...weather.reflections, ...weather.snowGeometries,
		]);
		if (bathroom) {
			bathroom.dispose();
			scene.add(bathroom.scene);
		}
		scene.traverse(o => {
			if (!(o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points)) return;
			if (o instanceof T.InstancedMesh) resources.add(o);
			if (o instanceof T.SkinnedMesh) resources.add(o.skeleton);
			resources.add(o.geometry);
			for (const material of Array.isArray(o.material)
				? o.material
				: [o.material]) {
				resources.add(material);
				// Roughness, normal and ambient-occlusion maps can be shared
				// by many pieces and need the same lifetime as the colour map.
				for (const value of Object.values(material)) {
					if (value instanceof T.Texture && !value.isRenderTargetTexture) resources.add(value);
				}
			}
		});
		resources.forEach(r => r.dispose());
		renderer.dispose();
		renderer.forceContextLoss();
		renderer.domElement.remove();
	}
	controls.signal.addEventListener('abort', close, { once: true });
	try {
		for (const [door, label] of [[clock.hood, 'Glazed clock hood'], [clock.trunk, 'Pendulum case door']] as const)
			clockControls.push(connectClockDoor(door, targets, session ? undefined : stage, workshop.text(label),
				(point, open) => sound?.hood(point, open)));
		await input.connect(close);
		if (closed) return {close, putDownBook};
		// Warm both reflection and visitor material variants while entering.
		// Otherwise turning toward an unseen wall links its programs mid-frame.
		const now = performance.now();
		const entered = new Date();
		minute = Math.floor(entered.getTime()/60000);
		lastEnvironment = controls.getEnvironment();
		lastTime = desk.instruments.time.value;
		lastSky = desk.instruments.sky.value;
		lastSeason = desk.instruments.season.value;
		weather.updateClimate(entered,lastEnvironment,now,lastTime,lastSky,lastSeason);
		hearth.showStockings(weather.climate.christmasStockings, profile.initials);
		await renderer.compileAsync(scene,camera);
		if (closed) return {close, putDownBook};
		weather.advance(now,studyWindows.map(window => window.width));
		weather.primeReflection(now);
		// Approaching cut glass adds a linear HDR transmission pass for
		// the entire visible room. Warm that variant before the first turn.
		const target = renderer.getRenderTarget();
		const toneMapping = renderer.toneMapping;
		try {
			renderer.setRenderTarget(weather.exterior);
			renderer.toneMapping = T.NoToneMapping;
			await renderer.compileAsync(scene,camera);
		} finally {
			renderer.toneMapping = toneMapping;
			if (!closed) renderer.setRenderTarget(target);
		}
		if (!closed) await renderer.compileAsync(scene,camera);
		if (!closed && !session) {
			// Linking the glass program does not allocate its multisampled
			// framebuffer. Draw a close view once at the real visitor viewport.
			const eye = camera.position.clone(), facing = camera.quaternion.clone();
			const ink = inkReservoir.getWorldPosition(new T.Vector3());
			camera.position.copy(ink).add(new T.Vector3(0.22, 0.14, 0.25));
			camera.lookAt(ink);
			try {
				renderer.render(scene, camera);
			} finally {
				camera.position.copy(eye);
				camera.quaternion.copy(facing);
			}
			renderer.render(scene, camera);
		}
		if (!closed) renderer.setAnimationLoop(animate);
	} catch (error) {
		close();
		throw error;
	}
	return {
		close,
		putDownBook,
	};
}
