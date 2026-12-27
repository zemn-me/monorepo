// bazel test //project/me/zemn/app/room/client:clipping_test
// Bazel's clipping.jsonl records the first sampled contact for each pair,
// with world bounds [minX,minY,minZ,maxX,maxY,maxZ] in metres.
// Group intentional installed contacts by reason in clipping_allowlist.json.
// Pair IDs include shape and installation so moving either part requires review.
//
// Furniture uses individual piece ownership. Unowned pairs use scene paths.
// The fixture covers visible solid meshes in the furnished house. It
// samples motion, not continuous sweeps. A single merged mesh cannot be
// checked against itself. Open surfaces have no reliable inside/outside.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { audit, solids, clips } from './clipping.mjs';
import { studyWindows } from './room-dimensions.js';
import { gallerySubjects } from './seasonal-gallery.js';
import * as T from 'three';
import { buildArchitecture } from './architecture.js';
import { buildBathroom } from './bathroom.js';
import { storey, studySite, studyYaw } from './country-house-plan.js';
import { buildGardenEntrance } from './garden-entrance.js';
import { buildObservatory } from './observatory.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { layCabinetCable } from './cabinet-circuit.js';
import { wastepaperBasket } from './stationery.js';
import { furnishWritingDesk } from './correspondence.js';
import { placeSideTable } from './keepsake.js';
import { buildSashWindow } from './sash-window.js';
import { buildTerrestrialGlobe } from './globe.js';
import { buildChartBureau } from './bureau.js';
import { placeParlourPlants } from './parlour-plants.js';
import { buildHeatPump } from './heat-pump.js';
import { hangWallArt } from './wall-art.js';
import { hangCurtains } from './curtains.js';
import { layCarpet } from './carpet.js';
import { placeChairs } from './chairs.js';
import { buildWritingDesk } from './writing-desk.js';
import { buildStudyFittings } from './study-fittings.js';
import { buildBookcase } from './bookcase.js';
import { buildWritingTable } from './writing-table.js';
import { buildInstrumentPanel } from './instrument-panel.js';
import { buildClock } from './clock.js';
import { placeBiography } from './biography-book.js';
async function house() {
	const root = new T.Group();
	const { interior } = buildGardenEntrance(root, -0.78);
	interior.setOccupied(true);
	const scene = new T.Scene();
	const texture = new T.Texture({ width: 1024, height: 768 });
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	workshop.surface = (width, height) => ({ width, height, texture, redraw() {} });
	scene.add(root);
	for (const full of [true, false]) buildBathroom(workshop, null, full).room.visible = true;
	buildObservatory(workshop).room.visible = true;
	const library = new T.Scene();
	const study = createSceneWorkshop(library, texture, texture, texture);
	study.surface = workshop.surface;
	library.name = 'Study';
	const targets = [];
	const profile = {
		author: 'Author',
		host: 'localhost',
		role: '',
		skills: '',
		email: 'test@example.com',
		biography: [],
		links: [],
	};
	const access = { visitor: () => undefined };
	const measure = { measureText: text => ({ width: text.length * 18 }) };
	buildArchitecture(study, texture, targets, texture);
	await buildStudyFittings(
		study,
		targets,
		gallerySubjects().map(hero => ({ ...hero, texture })),
		null
	);
	for (const opening of studyWindows) buildSashWindow(study, targets, opening);
	hangWallArt(study, texture.image, texture, texture);
	placeSideTable(study);
	furnishWritingDesk(study, targets);
	const pump = buildHeatPump(study);
	buildTerrestrialGlobe({ ...study, land: { features: [] }, climate: { latitude: 51, longitude: -3 } });
	layCarpet(study);
	buildWritingDesk(study, texture, profile, [], targets, pump, access, texture);
	const basket = wastepaperBasket(study);
	basket.position.set(-0.71, 0.011, 0.29);
	library.add(basket);
	placeParlourPlants(study, pump.position);
	placeChairs(study, targets, texture);
	hangCurtains(study, targets);
	buildWritingTable(study, texture, targets, texture);
	layCabinetCable(study);
	globalThis.window = new EventTarget();
	globalThis.document = { createElement: () => ({ getContext: () => measure }) };
	try {
		buildInstrumentPanel(study, targets).setWeather({ temp: 12, sunriseMinute: 360, sunsetMinute: 1080, daylightHours: 12 });
		placeBiography(study, profile, targets);
	} finally {
		delete globalThis.window;
		delete globalThis.document;
	}
	buildClock(study, texture.image, texture);
	buildChartBureau({ ...study, oak: texture, targets });
	buildBookcase(study, [], profile, targets, {}, measure, access, texture);
	study.finishStaticMeshes();
	library.position.set(studySite.x, storey, studySite.z);
	library.rotation.y = studyYaw;
	root.add(library);
	scene.updateMatrixWorld(true);
	return scene;
}

// Exercise the actual narrow phase, including the hall regression where a
// small part of a repeated furnishing came through a partition.
function fixtures() {
	const group = new T.Group();
	group.rotation.y = 0.41;
	group.position.set(3, 1, 7);
	const wall = new T.Mesh(new T.BoxGeometry(3, 3, 0.14));
	const legs = new T.InstancedMesh(new T.BoxGeometry(0.04, 0.8, 0.4), wall.material, 2);
	legs.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0, 1));
	legs.setMatrixAt(1, new T.Matrix4().makeTranslation(0, 0, 0.107));
	wall.name = legs.name = 'Panel';
	group.add(wall, legs);
	audit(solids(group), () => assert.fail('Same scene path should be exempt'));
	const cabinet = new T.Group();
	cabinet.name = 'Cabinet';
	group.add(cabinet);
	cabinet.add(legs);
	const found = [];
	audit(solids(group), (a, b) => found.push(a.index + b.index));
	assert.deepEqual(found, [1]);
	// A batch contains identical legs from two tables. The top belongs to
	// the first table, while the wall shares its path but has no owner.
	const first = { label: 'Table' },
		second = { label: 'Table' };
	const top = new T.Mesh(wall.geometry, wall.material);
	top.name = wall.name;
	top.userData.furnitureOwners = [first];
	group.add(top);
	legs.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0, 0.107));
	legs.userData.furnitureOwners = [first, second];
	const hits = [];
	audit(solids(group), (a, b) => hits.push([a.owner, b.owner]));
	assert.equal(hits.length, 5);
	assert(hits.every(([a, b]) => a !== b));
	assert.equal(hits.filter(pair => pair.includes(undefined)).length, 3);
	assert.equal(hits.filter(pair => pair.includes(first) && pair.includes(second)).length, 2);
	const cube = new T.Mesh(new T.BoxGeometry());
	const other = cube.clone();
	const overlap = () => clips(solids(cube)[0], solids(other)[0]);
	assert(overlap());
	other.scale.setScalar(0.1);
	assert(overlap());
	other.scale.setScalar(1);
	other.position.x = 1;
	assert(!overlap());
	other.position.x = 0.998;
	assert(overlap());
	cube.rotation.y = other.rotation.y = Math.PI / 4;
	other.position.set(0.9, 0, 0.9);
	assert(solids(cube)[0].box.intersectsBox(solids(other)[0].box));
	assert(!overlap());
}
fixtures();

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0, 16);
const round = n => Math.round(n * 100000) / 100000;
const bounds = p => [...p.box.min.toArray(), ...p.box.max.toArray()].map(round);
const shapes = new WeakMap();
function identity(part) {
	const g = part.geometry;
	if (!shapes.has(g)) {
		const p = g.attributes.position;
		const points = [];
		for (let i = 0; i < p.count; i++) points.push(round(p.getX(i)), round(p.getY(i)), round(p.getZ(i)));
		shapes.set(g, hash([points, g.index && Array.from(g.index.array), g.drawRange]));
	}
	return hash([part.name, shapes.get(g), part.matrix.elements.map(round)]);
}

const scene = await house();
const installed = solids(scene);
// Verify the production batches, not just the fixture. Every turned leg
// must have a corresponding solid in its piece outside the LOD group.
const frames = new Set(
	installed.filter(p => p.owner && !p.name.endsWith('/Turned furniture legs')).map(p => p.owner)
);
const legs = installed.filter(p => p.name.endsWith('/Turned furniture legs'));
assert(legs.length > 0);
for (const leg of legs) assert(leg.owner && frames.has(leg.owner), 'Missing furniture owner in ' + leg.name);
const occurrences = new Map();
for (const p of installed) {
	const key = identity(p);
	const ordinal = occurrences.get(key) ?? 0;
	occurrences.set(key, ordinal + 1);
	p.id = key + '-' + ordinal;
}
const contacts = new Map();
function describe(p) {
	return {
		name: p.name,
		owner: p.owner?.label,
		instance: p.index,
		shape: p.geometry.type,
		bounds: bounds(p),
	};
}
function scan(parts, pose) {
	audit(
		[...parts],
		(a, b) => {
			const id = hash([a.id, b.id].sort());
			if (!contacts.has(id)) contacts.set(id, { id, pose, a: describe(a), b: describe(b) });
		},
		parts !== installed
	);
}
scan(installed, 'installed');
const doors = new Set(),
	steps = [];
// The hinge spring normally picks a random opening time on each use.
const random = Math.random;
Math.random = () => 0.5;
try {
	scene.traverseVisible(o => {
		if (o.userData.houseDoor) doors.add(o.userData.houseDoor);
		if (
			o.userData.operate &&
			!o.userData.movementOwner &&
			/drawer|Fielded cupboard door|Range door|Under-stair press/i.test(o.name)
		)
			steps.push(o.userData.operate());
	});
	for (const door of doors) {
		door.toggle();
		steps.push(dt => door.advance(dt));
	}
} finally {
	Math.random = random;
}
assert(doors.size > 0 && steps.length > doors.size, 'Expected both doors and operable fittings');
let previous = 0;
for (const frame of [6, 12, 24, 60, 360]) {
	for (let i = previous; i < frame; i++) for (const step of steps) step(1 / 60);
	previous = frame;
	const parts = solids(scene);
	assert.equal(parts.length, installed.length);
	let moved = 0;
	parts.forEach((p, i) => {
		const old = installed[i];
		assert.equal(p.geometry, old.geometry);
		p.id = old.id;
		p.moved = !p.matrix.equals(old.matrix);
		if (p.moved) moved++;
	});
	assert(moved > 0);
	scan(parts, 'opening at frame ' + frame);
	console.log({ frame, moved });
}

const reviews = JSON.parse(readFileSync(new URL('./clipping_allowlist.json', import.meta.url), 'utf8'));
const allowed = new Map();
for (const { reason, pairs } of reviews) {
	assert(typeof reason === 'string' && reason.trim(), 'Missing review reason');
	assert(Array.isArray(pairs) && pairs.length, 'Empty review group ' + reason);
	for (const id of pairs) {
		assert(!allowed.has(id), 'Duplicate exception ' + id);
		allowed.set(id, reason);
	}
}
const output =
	process.argv.find(x => x.startsWith('--report='))?.slice(9) ??
	(process.env.TEST_UNDECLARED_OUTPUTS_DIR && process.env.TEST_UNDECLARED_OUTPUTS_DIR + '/clipping.jsonl');
const results = [...contacts.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
if (output)
	writeFileSync(
		output,
		results.map(row => JSON.stringify({ ...row, reason: allowed.get(row.id) })).join('\n') + '\n'
	);
console.log({
	parts: installed.length,
	pairs: contacts.size,
	doors: doors.size,
	fittings: steps.length - doors.size,
});
for (const id of allowed.keys()) assert(contacts.has(id), 'Unknown or stale exception ' + id);
// Only installed joints are eligible. An opening collision or a rug entering
// the structural shell or hearth must be fixed even if its ID is listed.
const structure = new Set([
	'Little Thakeham',
	'Little Thakeham/Hall and landing',
	'Little Thakeham/Hall and landing/Great Hall hearth',
]);
// Ground-floor curtain hardware may penetrate exterior reveals, but never
// the interior stair, landing or floor above. Check even reviewed pairs.
function curtainThroughInterior(curtain, building) {
	return curtain.name.includes('/Curtain fittings') &&
		curtain.bounds[1] < storey && building.name === 'Little Thakeham/Hall and landing';
}
const failures = results.filter(({ id, a, b, pose }) =>
	!allowed.has(id) ||
	pose !== 'installed' ||
	curtainThroughInterior(a, b) || curtainThroughInterior(b, a) ||
	(a.name.endsWith(' floor rug') && structure.has(b.name)) ||
	(b.name.endsWith(' floor rug') && structure.has(a.name))
);
if (failures.length) {
	console.error(JSON.stringify(failures.slice(0, 5)));
	throw Error(failures.length + ' unapproved intersections. See ' + (output || '--report=FILE'));
}
