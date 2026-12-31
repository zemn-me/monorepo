import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { collectVisibleArchitecture, transmissionBackdrop } from './visible-geometry.js';
import { retainRoomTransforms } from './rigid-parts.js';
import { prepareView, surveyDraw, warmReflectionDetails, warmCasements, warmLinkedPrograms } from './prepare-view.js';
import { chamberPaper } from './chamber-paper.js';
import { completeLightAtlas, streamSurfaceMaps, installLocalLampBake, readDiffuseBake, bindDiffuseLighting } from './baked-local-lights.js';
import { readPartitionBake } from './partition-bake.js';
import { measureRefresh, walkingPixelRatio } from './frame-budget.js';
import { prepareHouseStone } from './garden-entrance.js';
import { annualCases, annualRun, mainStair, stairRise, hallDepth, studyDepth, studyDoor, firstFloor, groundFloor, displayRack, libraryScreen, passage, wingWidth, libraryCase, libraryPoint, fromStudy, placeAroundStudy, storey, studyYaw, toStudy } from './country-house-plan.js';
import { buildObservatory, stormShutter } from './observatory.js';
import { bathroomPlateFace } from './house-door.js';
import { buildBathroom } from './bathroom.js';
import { visitorLayer } from './visitor-layer.js';
import { createLetterEditor } from './letter-editor.js';
import type { LetterDraft } from './letter-draft.js';
import { installFixedLights, retainRoomShadows, scheduleRoomShadows } from './retained-shadows.js';
import { adaptPaintedSurfaces } from './painted-surface.js';
import { layCabinetCable } from './cabinet-circuit.js';
import { wastepaperBasket } from './stationery.js';
import { furnishWritingDesk } from './correspondence.js';
import { hearthFootprint } from './hearth.js';
import { placeSideTable, sofaTable } from './keepsake.js';
import { floorLampBase } from './floor-lamp.js';
import { loadGalleryPrints } from './seasonal-gallery.js';
import { createHearthDraught, indoorWindAt, windAt } from './wind.js';
import { doorCentre, shell, studyViewDistance, studyWindows } from './room-dimensions.js';
import { lastTrainArrival } from './train-sound.js';
import { trainSeconds } from './railway.js';
import { buildSashWindow } from './sash-window.js';
import type { Land } from './globe.js';
import type { DrawerMotion } from './drawer-runners.js';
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
import { layCarpet, prepareStudyRugs } from './carpet.js';
import { bakeStudyContacts } from './surface-contact.js';
import { placeChairs } from './chairs.js';
import type { RegisterAccess } from './register-cabinet.js';
import { buildWritingDesk } from './writing-desk.js';
import { buildStudyFittings } from './study-fittings.js';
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
	catalogue: Promise<{ entries: CatalogueEntry[]; profile: RoomProfile & { initials: string } }>,
	controls: {
		houseBake: Promise<ArrayBuffer | undefined>;
		fixtureDepth: Promise<ArrayBuffer>;
		remainingLighting?: (()=>Promise<ArrayBuffer>) | undefined;
		receiverIndex?: string | undefined;
		surfaceMaps?: import('./baked-local-lights.js').SurfaceMaps | undefined;
		stage: HTMLElement;
		letterRoot: HTMLElement;
		draft: LetterDraft;
		signal: AbortSignal;
		clockMark: SVGSVGElement;
		shield: SVGSVGElement;
		languages: readonly string[];
		getEnvironment: () => LocalEnvironment;
		onLoadProgress?: (fraction: number) => void;
		onFirstFrame: () => void;
		drawerAccess: RegisterAccess;
		leave: () => void;
	}
) {
	const { stage } = controls;
	const assetsStarted = performance.now();
	const displayInterval = session ? undefined : measureRefresh(controls.signal);
	const loader = new T.TextureLoader();
	// Register all first-frame assets synchronously before their completion
	// handlers run, so parallel and cached loads share a stable denominator.
	const progress = controls.onLoadProgress;
	progress?.(.03);
	let assembling=false;
	let totalAssets = 0, loadedAssets = 0;
	function asset<V>(pending: Promise<V>): Promise<V> {
		totalAssets++;
		return pending.then(value => {
			++loadedAssets;
			if (!assembling) progress?.(.03 + .47 * (loadedAssets / totalAssets));
			return value;
		});
	}
	// Share each Texture with its eventual full-size image. Materials, colour
	// space, wrapping and shader defines remain stable across the swap.
	const entries = new Map<string,string>([
		[assets.bankStoneNormal, assets.bankStoneNormalEntry],
		[assets.bankStone, assets.bankStoneEntry],
		[assets.barnBoards, assets.barnBoardsEntry],
		[assets.barnSlate, assets.barnSlateEntry],
		[assets.gateSandstone, assets.gateSandstoneEntry],
		[assets.hideNormal, assets.hideNormalEntry],
		[assets.hideRoughness, assets.hideRoughnessEntry],
		[assets.orchardBrickNormal, assets.orchardBrickNormalEntry],
		[assets.orchardBrick, assets.orchardBrickEntry],
		[assets.orchardGrassNormal, assets.orchardGrassNormalEntry],
		[assets.orchardGrass, assets.orchardGrassEntry],
		[assets.orchardPathNormal, assets.orchardPathNormalEntry],
		[assets.orchardPath, assets.orchardPathEntry],
		[assets.plottingOak, assets.plottingOakEntry],
		[assets.cabinetWalnut, assets.cabinetWalnutEntry],
		[assets.shedWood, assets.shedWoodEntry],
	]);
	const details = new Map<string, T.Texture>();
	async function materialMap(url:string) {
		const entry = entries.get(url);
		const texture = await loader.loadAsync(entry ?? url);
		if (entry) details.set(url, texture);
		return texture;
	}
	async function refineMaterials() {
		for (const [url, target] of details) {
			if (closed || controls.signal.aborted) return;
			try {
				// Don't synchronously decode a full AVIF in the draw that first
				// uses it. Leave a frame between successive texture uploads.
				await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
				if (closed || controls.signal.aborted) return;
				const response = await fetch(url, {signal:controls.signal, priority:'low'});
				if (!response.ok) throw Error('Material map unavailable');
				// WebGL ignores unpack flags for ImageBitmap. Apply the texture's
				// orientation and alpha settings during the asynchronous decode.
				const image = await createImageBitmap(await response.blob(), {
					imageOrientation:target.flipY ? 'flipY' : 'none',
					premultiplyAlpha:target.premultiplyAlpha ? 'premultiply' : 'none',
					colorSpaceConversion:'none',
				});
				if (closed || controls.signal.aborted) {
					image.close();
					return;
				}
				// WebGL2 immutable storage cannot be resized in place.
				target.dispose();
				target.addEventListener('dispose',()=>image.close());
				target.image = image;
				target.needsUpdate = true;
				renderer.initTexture(target);
			} catch (error) {
				if (!closed) console.warn('Retaining entry material', url, error);
			}
		}
	}
	// Start both sets together. The workshop can build furniture while
	// the garden specimens, partition data and lighting are still arriving.
	const studyRugs=prepareStudyRugs(controls.signal);
	const inside=Promise.all([
			asset(loader.loadAsync(assets.walnut)),
			asset(materialMap(assets.cabinetWalnut)),
			asset(materialMap(assets.plottingOak)),
			asset(loader.loadAsync(assets.floorboards)),
			asset(loader.loadAsync(assets.plaster)),
			asset(loader.loadAsync(assets.leather)),
			asset(materialMap(assets.hideNormal)),
			asset(materialMap(assets.hideRoughness)),
			asset(rasterizeSvg(controls.clockMark, 168)),
			asset(rasterizeSvg(controls.shield, 600)),
			asset(loader.loadAsync('/wallpaper.jpg')),
			asset(loader.loadAsync(assets.highgateCat)),
			asset(new T.FileLoader<Land>().setResponseType('json').loadAsync(assets.globeLand)),
			asset(loadGalleryPrints(loader)),
			asset(catalogue),
		]);
	const outside=Promise.all([
			asset(loadGardenSpecimens()),
			Promise.all([assets.orchardGrass, assets.orchardPath, assets.orchardGrassNormal, assets.orchardPathNormal, assets.barnBoards, assets.barnSlate, assets.gateSandstone, assets.shedWood, assets.orchardBrick, assets.orchardBrickNormal, assets.woodlandBare, assets.woodlandLeaf, assets.farwayFields, assets.farwayHay, assets.bankStone, assets.bankStoneNormal, assets.thornLeaves, assets.farwayFieldwork, assets.farwayHaycut, assets.lunarAlbedo].map(url => asset(materialMap(url)))),
			asset(controls.houseBake),
			asset(controls.fixtureDepth.then(bytes=>prepareLighting(bytes,controls.signal))),
			asset(prepareHouseStone(controls.signal)),
		]);
	// Observe early failures until the outdoor assembly reaches its own await.
	void outside.catch(()=>{});
	const [oak, cabinetWalnut, plottingOak, floorMap, plaster, hide, hideNormal, hideRoughness, logo, arms, highgate, cat, land, prints, { entries: archive, profile }] = await inside;
	controls.signal.throwIfAborted();
	performance.measure('room:entry assets', { start: assetsStarted });
	assembling=true;
	const assemblyStarted = performance.now();
	const renderer = new T.WebGLRenderer({
		antialias: !!session,
		powerPreference: 'high-performance',
	});
	// Successful programs need no synchronous log reads. Retain full
	// diagnostics on link failure, including both shader info logs.
	Object.assign(renderer.debug,{linkErrorsOnly:true});
	// Resolve desktop edges once, after transmission, tone mapping and all
	// scene draws. XR owns its multisampled framebuffer and per-eye viewports.
	const edges = session ? undefined : new SMAAPass();
	const extent = new T.Vector2();
	let colour: T.WebGLRenderTarget | undefined;
	function drawView() {
		renderer.render(scene,camera);
		if (!edges) return;
		renderer.getDrawingBufferSize(extent);
		if (!extent.x || !extent.y) return;
		if (!colour || colour.width !== extent.x || colour.height !== extent.y) {
			colour?.texture.dispose();
			colour?.dispose();
			colour = new T.WebGLRenderTarget(extent.x,extent.y,{depthBuffer:false});
			const texture = new T.FramebufferTexture(extent.x,extent.y);
			texture.magFilter = texture.minFilter = T.LinearFilter;
			colour.texture = texture;
			edges.setSize(extent.x,extent.y);
			edges.renderToScreen = true;
		}
		renderer.copyFramebufferToTexture(colour.texture);
		edges.render(renderer,colour,colour,0,false);
	}
	const advancePaint = adaptPaintedSurfaces(renderer);
	Object.assign(renderer, {reuseLightUniforms: true, transmissionBackdrop});
	const nativeRatio = Math.min(devicePixelRatio, 2.5);
	const refreshMs = displayInterval?.();
	let adjustRatio: ReturnType<typeof walkingPixelRatio> | undefined;
	renderer.setPixelRatio(nativeRatio);
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = T.PCFShadowMap;
	renderer.toneMapping = T.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.15;
	// The faceted door grip and ink bottle sample this scene-colour buffer at close range.
	renderer.transmissionResolutionScale = 0.5;
	renderer.setOpaqueSort((a,b)=>a.groupOrder-b.groupOrder || a.renderOrder-b.renderOrder ||
		Number(a.object instanceof T.InstancedMesh)-Number(b.object instanceof T.InstancedMesh) ||
		a.material.id-b.material.id || a.z-b.z || a.id-b.id);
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
	// Give the loading screen and input a turn between scene builders.
	// A timer also progresses when a background tab suspends animation frames.
	let sliceStart=performance.now();
	async function yieldDuringLoad() {
		if(performance.now()-sliceStart<12) return;
		await new Promise<void>(resolve=>setTimeout(resolve,0));
		sliceStart=performance.now();
	}
	const targets: T.Object3D[] = [];
	const { record } = workshop.furniture;
	const { boards: floorBoards, wainscoting } = buildArchitecture(workshop, floorMap, targets, cabinetWalnut);
	const {hearth,lighting,bureauLight}=await buildStudyFittings(workshop,targets,prints,sound,yieldDuringLoad);
	const updateDraught = createHearthDraught();
	progress?.(.55);
	await yieldDuringLoad();
	const windows = studyWindows.map(opening => buildSashWindow(workshop, targets, opening));
	const catPrint = hangWallArt(workshop, arms, highgate, cat);
	record('sideTable', () => placeSideTable(workshop));
	const { contactCasters } = furnishWritingDesk(workshop, targets);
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
	await yieldDuringLoad();
	const patterns=await studyRugs;
	controls.signal.throwIfAborted();
	const carpets = layCarpet(workshop,patterns);
	patterns?.clear();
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
		basket.position.set(-0.71, 0.011, 0.29);
		scene.add(basket);
		return basket;
	});
	const plants = placeParlourPlants(workshop, heatPump.position);
	progress?.(.60);
	await yieldDuringLoad();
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
		// The sun sits 14 m from its target. Include the far corners
		// and the wall thickness even when sunlight is nearly horizontal.
		far: 21,
	});
	sun.shadow.camera.updateProjectionMatrix();
	sun.shadow.normalBias = 0.006;
	sun.shadow.bias = -0.00012;
	const advanceCurtains = hangCurtains(workshop, targets, session ? undefined : stage, sound?.curtain);
	record('table', () => buildWritingTable(workshop, hide, targets, plottingOak));
	layCabinetCable(workshop);
	await yieldDuringLoad();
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
	await yieldDuringLoad();
	const bookcase = buildBookcase(workshop, archive, profile, targets, renderer, measure, controls.drawerAccess, cabinetWalnut, session ? undefined : stage, (): boolean => input.bookInUse);
	const librarySite=libraryPoint(libraryCase.east,libraryCase.north);
	const locationInStudy=toStudy(librarySite.x,librarySite.z);
	const screenSite=libraryPoint(wingWidth/2,passage+libraryScreen);
	const display={...displayRack,...toStudy(screenSite.x,screenSite.z),bottom:displayRack.bottom-storey};
	const annuals=annualCases.map(({east,north,yaw,levels})=>{
		const site=libraryPoint(east,north);
		return {...toStudy(site.x,site.z),yaw,levels,...annualRun};
	});
	const library={onBound:undefined as ((group:T.Group)=>void)|undefined,...libraryCase,annuals,x:locationInStudy.x,front:locationInStudy.z,sill:libraryCase.sill-storey,display};
	progress?.(.65);
	workshop.finishStaticMeshes();
	await yieldDuringLoad();
	const contacts = bakeStudyContacts(renderer, workshop, [floorBoards, hearth.slate, ...carpets.map(rug => rug.material)],
		desk.blotter, contactCasters, wainscoting);
	brushCarpetPile(workshop, carpets);
	function locate<T extends ReturnType<typeof buildObservatory | typeof buildBathroom>>(destination:T) {
		placeAroundStudy(destination.room);
		const {entry,clear,supports}=destination;
		Object.assign(entry,toStudy(entry.x,entry.z));
		entry.elevation-=storey;
		entry.yaw-=studyYaw;
		function local(test:typeof clear) {
			return (x:number,z:number)=>{
				const site=fromStudy(x,z);
				return test(site.x,site.z);
			};
		}
		destination.clear=local(clear);
		destination.supports=local(supports);
		return destination;
	}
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
	const [orchardSpecimen,outdoorMaps,partitionData,depthBytes] = await outside;
	controls.signal.throwIfAborted();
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
	let studyShadowsVisible = () => true;
	const refreshShadows = scheduleRoomShadows(lights, sun);
	const disconnectShadows = retainRoomShadows(renderer, scene, lights);
	let lastDrawerMotion = -Infinity;
	await yieldDuringLoad();
	const diffuseBake=readDiffuseBake(new Int32Array(depthBytes));
	const fixtureDepth=diffuseBake.atlas;
	const lavatory=locate(buildBathroom(workshop,sound,false));
	await yieldDuringLoad();
	const bathroom=locate(buildBathroom(workshop,sound));
	progress?.(.70);
	await yieldDuringLoad();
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
		{ washrooms:[lavatory.room,bathroom.room], houseBake:partitionData && readPartitionBake(partitionData), fixtureDepth, surfaceHeight:controls.surfaceMaps?.length ? renderer.capabilities.maxTextureSize : 0, filteredDiffuse:renderer.extensions.has('OES_texture_float_linear'), wallPaper:chamberPaper(surface), bathroomPlate:surface(544,144,bathroomPlateFace).texture, walnut: oak, floorboards: floorMap, grass: grass!, path: path!, grassNormal: grassNormal!, pathNormal: pathNormal!, boards: boards!, slate: slate!, stone: stone!, wood: wood!,
			brick: brick!, brickNormal: brickNormal!, fields: fields!, hay: hay!, fieldwork: fieldwork!, haycut: haycut!, lunarAlbedo: lunarAlbedo!, bankStone: bankStone!, bankStoneNormal: bankStoneNormal!, woodland: { bare: bare!, leaf: leaf!, thorn: thornLeaves! } }
	);
	sound?.setAcousticRooms(weather.acousticRooms,weather.wallLoss);
	progress?.(.80);
	const observatory=locate(buildObservatory(workshop));
	installFixedLights(scene,observatory.room);
	const firePositions=[hearth.position,...weather.fires.map(fire=>fire.source.getWorldPosition(fire.position))];
	const disconnectLampBake=installLocalLampBake(renderer,scene,weather.apertureLighting,fixtureDepth);
	const streamMaps=streamSurfaceMaps(weather.apertureLighting,controls.surfaceMaps,fixtureDepth,scene,weather.fixturePower,controls.signal,controls.receiverIndex,renderer);
	const bindLighting=(bake:typeof diffuseBake,replacing=false)=>bindDiffuseLighting(bake,weather.apertureLighting,scene,weather.fixturePower,sun,{
		color:skyLight.color,
		get intensity() { return weather.outdoorSky; },
		get visible() { return skyLight.visible; },
	},renderer,replacing);
	let updateDiffuse=bindLighting(diffuseBake);
	updateDiffuse();
	let uploadLighting:(()=>boolean)|undefined;
	async function completeLighting() {
		if(!controls.remainingLighting) return;
		const bytes=await controls.remainingLighting();
		let mixer:Worker|undefined;
		const full=readDiffuseBake(new Int32Array(await prepareLighting(bytes,controls.signal,worker=>{mixer=worker;})));
		controls.signal.throwIfAborted();
		const upload=completeLightAtlas(weather.apertureLighting,renderer,fixtureDepth,full.atlas);
		const replacement=bindLighting(full,true);
		let uploaded=false;
		uploadLighting=()=>{
			uploaded ||= upload();
			if(!replacement.prime() || !uploaded) return false;
			updateDiffuse=replacement;
			if(mixer) {
				replacement();
				replacement.offload(mixer);
			}
			weather.invalidateHouseReflection();
			return true;
		};
	}
	const updateShutter=stormShutter(scene);
	function restoreLighting() {
		preparedDestinations.clear();
		contacts.repaint();
		weather.restoreLighting(performance.now());
	}
	renderer.domElement.addEventListener('webglcontextrestored', restoreLighting);
	const ear = new T.Vector3(),
		forward = new T.Vector3(),
		up = new T.Vector3(),
		orientation = new T.Quaternion();
	const contact = new T.Vector3();
	function drawerMotion(
		{ drawer, width, depth, contact: surface }: Parameters<DrawerMotion>[0],
		moving: boolean,
		closing: boolean
	) {
		if (moving && lastTick !== undefined) lastDrawerMotion = lastTick;
		if (sound) {
			sound.drawer(
				drawer,
				surface.getWorldPosition(contact),
				width * depth,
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
	let entranceDrawStarted = 0;
	let lastTick: number | undefined;
	let minute = -1;
	const previousEye = camera.position.clone(), previousLook = camera.quaternion.clone();
	let lastWalk = -Infinity;
	function cameraMoved() {
		return previousEye.distanceToSquared(camera.position) > 0.001 ** 2 ||
			previousLook.angleTo(camera.quaternion) > 0.002;
	}
	const shaderLifetime=new AbortController();
	const hall=scene.getObjectByName('Hall and landing');
	const preparedDestinations=new Set<T.Object3D>();
	function prepareDestination(root:T.Object3D|undefined){
		if(session || !root || preparedDestinations.has(root)) return;
		preparedDestinations.add(root);
		void prepareView(renderer,scene,camera,shaderLifetime.signal,root).catch(error=>{
			if(!closed) console.warn('Room shader preparation',error);
		});
	}
	function advanceFires(now: number, dt: number) {
		const draught = updateDraught(wind, indoorWindAt(wind, windows, hearth.position), dt);
		for(const fire of weather.fires) {
			const level=fire.advance(heatPump.fireLit,dt,draught);
			weather.advanceFireSmoke(fire.room,level,now,wind);
		}
		const fireLevel = hearth.advance(heatPump.fireLit, dt, draught);
		weather.advanceFireSmoke('Study',fireLevel,now,wind);
		return { draught, fireLevel };
	}
	function animate(now: number, frame?: XRFrame) {
		const elapsed = (now - (lastTick ?? now)) / 1000,
			dt = Math.min(0.06, elapsed);
		lastTick = now;
		bureau.animate(dt, drawerMotion);
		desk.animateDrawers(dt, drawerMotion, now);
		input.advance(dt, elapsed, now);
		if (adjustRatio) {
			if (cameraMoved()) {
				lastWalk = now;
				previousEye.copy(camera.position);
				previousLook.copy(camera.quaternion);
			}
			// Restore the display's full resolution for inspecting a stationary
			// texture or reading small print, even on a refresh-limited browser.
			const ratio = adjustRatio(now, elapsed * 1000, now - lastWalk < 650);
			if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
		}
		const exploring=input.houseVisible || desk.instruments.travel.value==='Grounds';
		weather.setPassage(exploring,desk.instruments.travel.value==='Grounds', input.viewer?.getWorldPosition(eyePosition));
		if(input.upperRoom) prepareDestination(input.upperRoom.room);
		// Upstairs, the solid floor hides the lending shelves completely.
		if (!onFirstFrame) bookcase.showLibrary(exploring && input.downstairs,library,true);
		bookcase.advance(dt, drawerMotion,sound?.hinge);
		reading.animate(now);
		for (const control of clockControls) control.setReading(input.bookInUse);
		lighting.animate(now);
		for (const sashWindow of windows) sashWindow.advance(dt,sound?.hinge);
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
		updateShutter(displayed.kind,dt);
		wind = windAt(date.getTime(), displayed);
		const fanLoad = heatPump.update(displayed.temp, elapsed);
		const { draught, fireLevel } = advanceFires(now, dt);
		plants.advance(fanLoad, dt, plants.stands.map(stand => indoorWindAt(wind, windows, stand)));
		for (const door of [clock.hood, clock.trunk])
			if (door.advance(dt, reducedMotion.matches,sound?.hinge)) sound?.switchSound(door.group.getWorldPosition(new T.Vector3()), false);
		clock.setTime(displayed.hour, displayed.localMinute, date.getTime());
		terrestrial.setLocation(displayed.latitude, displayed.longitude);
		terrestrial.orient(weather.progress);
		if (session) input.trackSteps(now, frame);
		const viewer = input.viewer;
		if (viewer) {
			viewer.getWorldPosition(ear);
			streamMaps?.(ear,now,session ? undefined : camera);
		}
		const stillArriving = (t: number) => !!sound && !!viewer && t < lastTrainArrival(ear,displayed.temp);
		const seconds = desk.instruments.dispatchedSeconds(now,stillArriving) ?? (time === 'Local'
			? trainSeconds(weather.climate.localHour, weather.climate.localMinute, date.getTime(),stillArriving)
			: undefined);
		weather.advanceTrain(seconds);
		if (sound && viewer) {
			viewer.getWorldQuaternion(orientation);
			forward.set(0, 0, -1).applyQuaternion(orientation);
			up.set(0, 1, 0).applyQuaternion(orientation);
			sound.train(input.upperRoom ? undefined : seconds, ear, windows[1]!.openArea, displayed, weather.terrainHeight);
			sound.update(
				ear,
				forward,
				up,
				clock.movementPosition,
				heatPump.position,
				fanLoad,
				firePositions,
				fireLevel,
				draught,
				displayed,
				wind,
				date.getTime(),
				windows,
				weather.birdPerches,
				!!input.upperRoom
			);
		}
		observatory.advance(dt);
		if(input.upperRoom!==observatory) input.upperRoom?.advance(dt);
		if(viewer && input.upperRoom===observatory)
			observatory.project(renderer,viewer,now);
		weather.falling(now, elapsed, wind, !input.upperRoom, ear);
		if (studyShadowsVisible()) refreshShadows(now, weather.gardenShadow, reading.isReading || now - Math.max(lastDrawerMotion, lastWindowMotion) < 200);
		if (viewer) advancePaint(now, viewer);
		if(uploadLighting?.()) uploadLighting=undefined;
		updateDiffuse();
		drawView();
		if (onFirstFrame) {
			performance.measure('room:entrance draw', { start: entranceDrawStarted });
			progress?.(1);
			onFirstFrame();
			onFirstFrame = undefined;
			// Let the first reflection passes and moving framebuffer settle
			// before swapping the entry maps. Overlapping the first 650 ms
			// with texture uploads caused stalls on Metal.
			setTimeout(()=>void refineMaterials(),750);
			void completeLighting().catch(error=>{
				if(!controls.signal.aborted) console.error('House lighting unavailable',error);
			});
		}
	}
	targets.push(weather.ground);
	const letter = createLetterEditor(workshop, controls.letterRoot, controls.draft, profile.email, session);
	const input = createRoomControls({
		drawerMotion,
		upstairs: destination => destination==='Observatory' ? observatory : destination==='Lavatory' ? lavatory : bathroom,
		letter,
		ground: weather.ground,
		surfaceAt: weather.surfaceAt,
		floorSurfaceAt: weather.floorSurfaceAt,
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
	let releaseBatches:(()=>void)|undefined;
	function close() {
		if (closed) return;
		releaseBatches?.();
		closed = true;
		shaderLifetime.abort();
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
			weather.exterior,weather.firstBounce,
			...contacts.targets,
			oak, cabinetWalnut, plottingOak,
			floorMap,
			hideNormal, hideRoughness, ...outdoorMaps,
			weather.solarGlare,weather.houseReflection,weather.apertureLighting,...weather.reflections, ...weather.snowGeometries,
		]);
		bathroom.dispose();
		lavatory.dispose();
		observatory.dispose();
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
		edges?.dispose();
		colour?.texture.dispose();
		colour?.dispose();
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
		progress?.(.83);
		const visibility=weather.cullGardenForViewer(camera);
		studyShadowsVisible = visibility;
		library.onBound=visibility.registerInterior;

		const now = performance.now();
		const entered = new Date();
		minute = Math.floor(entered.getTime()/60000);
		lastEnvironment = controls.getEnvironment();
		lastTime = desk.instruments.time.value;
		lastSky = desk.instruments.sky.value;
		lastSeason = desk.instruments.season.value;
		weather.updateClimate(entered,lastEnvironment,now,lastTime,lastSky,lastSeason,true);
		hearth.showStockings(weather.climate.christmasStockings, profile.initials);
		for (const destination of [lavatory, bathroom, observatory]) destination.room.visible = false;
		weather.setPassage(false,false);
		await weather.prepareFurnishings(prints,controls.signal,texture=>renderer.initTexture(texture));
		input.registerHouseFittings();
		retainRoomTransforms(scene);
		const house=scene.getObjectByName('Little Thakeham');
		if(house) releaseBatches=collectVisibleArchitecture(renderer,scene,house,weather.probeScene);
		const warmDoorway = !!hall && !session;
		performance.measure('room:scene assembly', { start: assemblyStarted });
		const reflectionsStarted = performance.now();
		await weather.prepareStudyReflections(now, async () => {
			await yieldDuringLoad();
			controls.signal.throwIfAborted();
		}, async () => {
			if(session || closed) return;
			const started=performance.now();
			await prepareView(renderer,scene,camera,shaderLifetime.signal);
			performance.measure('room:entrance shader preparation',{start:started});
		}, fraction => progress?.(.83 + (warmDoorway ? .075 : .15) * fraction),session ? undefined : shaderLifetime.signal);
		performance.measure('room:study reflections', { start: reflectionsStarted });
		if (hall && warmDoorway) {
			// Metal can defer pipeline creation and buffer uploads until a draw.
			// Exercise the doorway in the real render target, with its normal culling.
			// Start the fires and smoke before preparing the materials lit by them.
			const started = performance.now();
			heatPump.update(weather.climate.temp, 0);
			advanceFires(started, Math.min(.06, (started - now) / 1000));
			lighting.animate(started);
			updateDiffuse();
			const position = camera.position.clone(), orientation = camera.quaternion.clone();
			const scissor = renderer.getScissor(new T.Vector4()), clipped = renderer.getScissorTest();
			const threshold = new T.Vector3(doorCentre, 1.62, shell.north + 0.15);
			camera.position.copy(rig.worldToLocal(threshold.clone()));
			weather.setPassage(true, false, threshold);
			try {
				// Prepare the lending copies before their first visible draw downstairs.
				while(!bookcase.showLibrary(false,library,true)) {
					await yieldDuringLoad();
					controls.signal.throwIfAborted();
				}
				let warmSteps = 0;
				const warmed = () => progress?.(.905 + .075 * ++warmSteps / 10);
				await weather.prepareHouseReflection(shaderLifetime.signal);
				while (weather.advanceHouseReflection()) {
					warmed();
					await yieldDuringLoad();
					controls.signal.throwIfAborted();
				}
				renderer.setScissor(0, 0, 1, 1);
				renderer.setScissorTest(true);
				const survey=new T.PerspectiveCamera(115,1,.05,300);
				survey.position.set(0,65,0);
				survey.lookAt(0,0,0);
				await prepareView(renderer,scene,survey,shaderLifetime.signal);
				warmReflectionDetails(scene,(mirrorDetails,cubeDetails)=>warmCasements(scene,panes=>{
					renderer.render(scene,survey);
					// The looking glass uses a separate linear-output program.
					// Warm it after the house environment has been installed,
					// without exposing the extra casements in any real probe.
					const mirror=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:4});
					const target=renderer.getRenderTarget();
					const list=renderer.renderLists.get(scene,0),finish=list.finish;
					const glass=new Set<T.Object3D>([...panes,...mirrorDetails]);
					// Opaque batching can replace an individual lamp by a proxy
					// with the same material before the survey filters this list.
					const finishes=new Set<T.Material>();
					const environment=scene.environment;
					const linear=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType});
					try {
						renderer.setRenderTarget(mirror);
						// Metal can defer creating the pipeline until the first
						// draw. Submit only the finishes needed by each target.
						list.finish=function() {
							finish.call(this);
							for(const items of [this.opaque,this.transparent,this.transmissive]) {
								let count=0;
								for(const item of items) if(glass.has(item.object) ||
									('renderListProxy' in item.object && finishes.has(item.material))) items[count++]=item;
								items.length=count;
							}
						};
						renderer.render(scene,survey);
						scene.environment=weather.firstBounce;
						for(const part of cubeDetails) {
							glass.add(part);
							if(part instanceof T.Mesh && !Array.isArray(part.material)) finishes.add(part.material);
						}
						renderer.setRenderTarget(linear);
						renderer.render(scene,survey);
						weather.prepareExteriorDetails(renderer,cubeDetails,survey);
					} finally {
						scene.environment=environment;
						list.finish=finish;
						renderer.setRenderTarget(target);
						mirror.dispose();
						linear.dispose();
					}
				}));
				// Approach from inside so the near glass handle and shadow passes draw.
				camera.position.copy(rig.worldToLocal(new T.Vector3(doorCentre, 1.5, shell.north - 1)));
				camera.lookAt(doorCentre, 1.1, shell.north);
				for (const light of lights) light.shadow.needsUpdate = true;
				renderer.render(scene,camera);
				// Looking down over the roof misses door hardware and furniture
				// screened by partitions. Install their vertex arrays and actual
				// render-target pipelines from either end of each public passage.
				const drawDirection=surveyDraw(renderer,scene);
				for(const [level,plan] of [groundFloor,firstFloor].entries()) {
					for(const [name,w,s,e,n] of plan.rooms) {
						if(!['Stair','Hall','Corridor','Landing','Book passage','Drawing room','Dining room','Library','Guest room','Stair gallery'].includes(name)) continue;
						const site=libraryPoint((w+e)/2,(s+n)/2),p=toStudy(site.x,site.z);
						const eye=new T.Vector3(p.x,1.62+(level-1)*storey,p.z);
						camera.position.copy(rig.worldToLocal(eye.clone()));
						weather.setPassage(true,false,eye);
						bookcase.showLibrary(level===0,library);
						for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]] as const) {
							camera.lookAt(eye.x + dx, eye.y, eye.z + dz);
							drawDirection(camera);
							await yieldDuringLoad();
							controls.signal.throwIfAborted();
						}
					}
				}
				// Room centres miss reflected views through doorways and the
				// intermediate floor height where the two stair flights meet.
				// Submit complete lists here. Even an already linked material
				// can need a different Metal pipeline for a nested render.
				const landing = mainStair.turn + mainStair.width / 2;
				const turn = mainStair.west + mainStair.width;
				const height = mainStair.lower * stairRise;
				function opening(east:number,north:number,floor:number,dx:number,dy:number,dz:number) {
					const site = libraryPoint(east,north), p = toStudy(site.x,site.z);
					const eye = new T.Vector3(p.x,1.61+floor-storey,p.z);
					camera.position.copy(rig.worldToLocal(eye.clone()));
					weather.setPassage(true,false,eye);
					bookcase.showLibrary(floor < storey,library);
					camera.lookAt(eye.x+dx,eye.y+dy,eye.z+dz);
					renderer.render(scene,camera);
				}
				opening(studyDoor,studyDepth-2,storey,0,0,1);
				for(const [east,north] of firstFloor.doors) {
					if(north===hallDepth && east<wingWidth)
						opening(east,(passage+north)/2+.4,storey,0,0,1);
				}
				opening(turn+.165,landing,height+stairRise/2,1,-stairRise/.33,0);
				opening(turn,landing,height,1,0,-1);
				opening(turn-mainStair.width/8,landing,height,0,0,-1);
				warmed();
				await yieldDuringLoad();
				controls.signal.throwIfAborted();
			} finally {
				bookcase.showLibrary(false,library);
				renderer.setScissor(scissor);
				renderer.setScissorTest(clipped);
				camera.position.copy(position);
				camera.quaternion.copy(orientation);
				camera.updateMatrixWorld();
				weather.setPassage(false, false);
			}
		}
		if(refreshMs!==undefined) {
			const gl=renderer.getContext() as WebGL2RenderingContext;
			async function drain() {
				const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
				if(!fence) return;
				try {
					gl.flush();
					while(gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED) {
						await new Promise(resolve=>setTimeout(resolve,4));
						controls.signal.throwIfAborted();
					}
				} finally { gl.deleteSync(fence); }
			}
			drawView();
			await drain();
			warmLinkedPrograms(renderer.info.programs ?? []);
			// Exclude compilation from the estimate. Time a batch so the
			// fence polling interval doesn't dominate fast displays.
			const started=performance.now();
			for(let i=0;i<4;i++) drawView();
			await drain();
			adjustRatio=walkingPixelRatio(nativeRatio,refreshMs,(performance.now()-started)/4);
			// Connecting the desktop controls can move the eye to the doorway.
			// Allocate the calibrated buffers while the GL queue is drained,
			// before the first interactive frame needs them.
			if(cameraMoved()) {
				const ratio=adjustRatio(performance.now(),0,true);
				if(ratio!==renderer.getPixelRatio()) {
					renderer.setPixelRatio(ratio);
					drawView();
				}
			}
		}
		progress?.(.99);
		entranceDrawStarted = performance.now();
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

// Reuse the same-origin asset worker while textures are still downloading.
// Transfer ownership both ways to avoid copying the entire house bake.
async function prepareLighting(bytes:ArrayBuffer,signal:AbortSignal,retain?:(worker:Worker)=>void) {
	signal.throwIfAborted();
	let worker:Worker;
	try {
		const {openStoneWorker}=await import('./open-stone-worker.js');
		worker=await openStoneWorker('House lighting',signal);
	} catch {
		// readDiffuseBake can also expand the data on workerless browsers.
		signal.throwIfAborted();
		return bytes;
	}
	let retained=false;
	try {
		return await new Promise<ArrayBuffer>((resolve,reject)=>{
			const abort=()=>reject(signal.reason);
			if(signal.aborted) return abort();
			signal.addEventListener('abort',abort,{once:true});
			worker.onmessage=(event:MessageEvent<ArrayBuffer>)=>{
				signal.removeEventListener('abort',abort);
				if(retain && !signal.aborted) {
					signal.addEventListener('abort',()=>worker.terminate(),{once:true});
					retain(worker);
					retained=true;
				}
				resolve(event.data);
			};
			worker.onerror=event=>{
				signal.removeEventListener('abort',abort);
				reject(new Error(event.message));
			};
			worker.postMessage(retain ? {expand:bytes} : bytes,[bytes]);
		});
	} finally {
		if(!retained) worker.terminate();
	}
}
