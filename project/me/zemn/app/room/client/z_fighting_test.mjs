import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {buildArchitecture} from './architecture.js';
import {buildBathroom} from './bathroom.js';
import {attic, bath, firstFloor, groundFloor, libraryPoint, storey, studySite, studyYaw, tower} from './country-house-plan.js';
import {buildGardenEntrance} from './garden-entrance.js';
import {buildObservatory} from './observatory.js';
import {createSceneWorkshop} from './scene-workshop.js';

function house() {
	const root = new T.Group();
	const {interior} = buildGardenEntrance(root, -.78);
	interior.setOccupied(true);
	const scene = new T.Scene();
	const texture = new T.Texture();
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	workshop.surface = (width, height) => ({width, height, texture, redraw() {}});
	scene.add(root);
	for (const full of [true, false]) buildBathroom(workshop, null, full).room.visible = true;
	buildObservatory(workshop).room.visible = true;
	const library = new T.Scene();
	const study = createSceneWorkshop(library, texture, texture, texture);
	study.surface = workshop.surface;
	buildArchitecture(study, texture, []);
	study.finishStaticMeshes();
	library.position.set(studySite.x, storey, studySite.z);
	library.rotation.y = studyYaw;
	root.add(library);
	scene.updateMatrixWorld(true);
	return scene;
}

function material(hit) {
	const materials = hit.object.material;
	return Array.isArray(materials) ? materials[hit.face.materialIndex] : materials;
}

function normal(hit) {
	const transform = new T.Matrix4();
	if (hit.instanceId !== undefined) hit.object.getMatrixAt(hit.instanceId, transform);
	transform.premultiply(hit.object.matrixWorld);
	return hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(transform));
}

// Compare interior samples only. Adjacent triangles share a line without
// competing for an area of pixels. Three supplies barycentrics for mesh hits.
function interiorHit(hit) {
	return !hit.barycoord || Math.min(...hit.barycoord.toArray()) > 1e-8;
}

function visibleConflict(hits) {
	const opaque = hits.filter(hit => {
		const surface = material(hit);
		return surface.visible && !surface.transparent && surface.depthWrite && surface.depthTest;
	});
	const front = opaque[0];
	if (!front) return;
	for (const other of opaque.slice(1)) {
		if (other.distance - front.distance > .00015) break;
		if (interiorHit(front) && interiorHit(other) && normal(front).dot(normal(other)) > .995)
			return [front, other];
	}
}

// Exercise the detector independently of the current state of the house.
const ray = new T.Raycaster(new T.Vector3(.17, .29, 2), new T.Vector3(0, 0, -1));
const board = new T.Mesh(new T.PlaneGeometry());
const overlay = board.clone();
function sampleBoards(gap) {
	overlay.position.z = gap;
	overlay.updateMatrixWorld();
	return visibleConflict(ray.intersectObjects([board, overlay]));
}
assert.ok(sampleBoards(0), 'duplicate faces');
assert.ok(sampleBoards(.00008), 'near-coplanar faces');
assert.equal(sampleBoards(.002), undefined, 'separated faces');
ray.ray.origin.x = ray.ray.origin.y = 0;
assert.equal(visibleConflict(ray.intersectObject(board)), undefined, 'shared diagonal');

const floors = [
	[0, groundFloor.rooms], [storey, firstFloor.rooms],
	[attic.floor, [
		['Bath Room', bath.west, bath.south, bath.east, bath.north],
		['Attic landing', tower.east-.55, tower.north+tower.radius, tower.east+.55, bath.south],
	]],
	[tower.deck, [['Observatory', tower.east-1.6, tower.north-1.6, tower.east+1.6, tower.north+1.6]]],
];
const eyes = [[.5,.5], [.2,.22], [.78,.25], [.26,.76], [.71,.79], [.49,.32]];
const scene = house();
const meshes = [];
scene.traverseVisible(mesh => {
	if (!mesh.isMesh) return;
	const shape = mesh.isInstancedMesh ? mesh : mesh.geometry;
	if (!shape.boundingBox) shape.computeBoundingBox();
	meshes.push({mesh, bounds: shape.boundingBox.clone().applyMatrix4(mesh.matrixWorld)});
});

function faceId(hit) {
	const path = [];
	for (let node = hit.object; node?.parent; node = node.parent)
		path.unshift(node.name || node.parent.children.indexOf(node));
	return [path.join('/'), hit.instanceId ?? '-', hit.faceIndex].join(':');
}

const findings = new Set();
const scratch = new T.Vector3();
ray.near = .06;
ray.far = 18;
for (const [level, rooms] of floors) {
	for (const [room, west, south, east, north] of rooms) {
		let surfaces = 0;
		for (const [u, v] of eyes) {
			const {x, z} = libraryPoint(west + (east-west)*u, south + (north-south)*v);
			ray.ray.origin.set(x, level+1.59, z);
			const nearby = meshes.filter(({bounds}) => bounds.distanceToPoint(ray.ray.origin) <= ray.far);
			// A deterministic spherical Fibonacci lattice samples walls, floors and ceilings.
			for (let i = 0; i < 120; i++) {
				const y = 2*(i+.31)/120-1, azimuth = i*2.3999632297+.177;
				const radius = Math.sqrt(1-y*y);
				ray.ray.direction.set(radius*Math.cos(azimuth), y, radius*Math.sin(azimuth));
				const candidates = nearby.filter(({bounds}) => ray.ray.intersectBox(bounds, scratch));
				const hits = ray.intersectObjects(candidates.map(({mesh}) => mesh), false);
				if (hits.length) surfaces++;
				const pair = visibleConflict(hits);
				if (pair) findings.add([level, room, ...pair.map(faceId).sort()].join(' | '));
			}
		}
		assert.ok(surfaces > 0, `No surfaces sampled in ${room} at ${level} m`);
	}
}

// Keys identify one face pair in one room and storey. Require an explanation
// for each exception and fail if a previously reviewed pair disappears.
const exceptions = JSON.parse(readFileSync(new URL('./z_fighting_allowlist.json', import.meta.url)));
for (const [pair, reason] of Object.entries(exceptions)) {
	assert.ok(typeof reason === 'string' && reason.trim(), `Missing review reason for ${pair}`);
	assert.ok(findings.delete(pair), `Stale exception: ${pair}`);
}
assert.deepEqual([...findings].sort(), [], 'Unreviewed visible surface conflicts');
