import * as T from 'three';
import { masonryDepth, windowHead, windowSill } from './room-dimensions.js';
import type { buildSashWindow } from './sash-window.js';
import type { Wind } from './wind.js';

type Casement = ReturnType<typeof buildSashWindow>;
type Drop = { x: number; y: number; z: number; vx: number; vy: number; vz: number; spray: boolean };
const outerWall = -masonryDepth;
const height = windowHead - windowSill;

// Positions are relative to the fixed frame. +Z points into the room on either wall.
export function createSillRain({ frame, opening, lights }: Casement, random = Math.random) {
	const capacity = 480;
	const positions = new T.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(T.DynamicDrawUsage);
	const colours = new T.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(T.DynamicDrawUsage);
	const geometry = new T.BufferGeometry();
	geometry.setAttribute('position', positions);
	geometry.setAttribute('color', colours);
	geometry.setDrawRange(0, 0);
	const material = new T.LineBasicMaterial({ vertexColors: true, transparent: true,
		blending: T.AdditiveBlending, depthWrite: false, toneMapped: false });
	const rain = new T.LineSegments(geometry, material);
	rain.name = 'Falling rain and sill splashes';
	// Include both ends of the live streaks, including indoor rebounds.
	// The shafts and spray move independently of the hinged glass.
	const localBounds = new T.Box3(), worldBounds = new T.Box3(), endpoint = new T.Vector3();
	rain.intersectsFrustum = frustum =>
		frustum.intersectsBox(worldBounds.copy(localBounds).applyMatrix4(rain.matrixWorld));
	rain.raycast = () => {};
	frame.add(rain);
	const drops: Drop[] = [];
	const pitch = opening.width / lights.length;
	const cos = Math.cos(opening.yaw), sin = Math.sin(opening.yaw);
	let carry = 0;
	const hinges = lights.map(({hinge, leaf, width}) =>
		({ hinge, leaf, width, angle: Number.NaN, nx: 0, nz: 1 }));

	function hitsCasement(d: Drop, dx: number, dz: number) {
		for (const { hinge, leaf, width, nx, nz } of hinges) {
			const from = (d.x - hinge.position.x) * nx + (d.z - hinge.position.z) * nz;
			const through = dx * nx + dz * nz;
			if (!through) continue;
			const t = -from / through;
			if (t < 0 || t > 1) continue;
			const along = (d.x + t * dx - hinge.position.x) * nz -
				(d.z + t * dz - hinge.position.z) * nx;
			if (Math.abs(along - leaf.position.x) <= width / 2 + 0.004) return true;
		}
		return false;
	}

	function sillHeight(x: number, z: number) {
		if (Math.abs(x) > opening.width / 2 + 0.12 || z < outerWall - 0.065 || z > 0.265)
			return -Infinity;
		if (z < outerWall - 0.003) return -0.03; // projecting external stone
		if (z < outerWall + 0.157) return 0.03; // bottom rail across the opening
		return 0; // inner timber stool
	}
	function advance(dt: number, wet: number, vx: number, vz: number) {
		carry += dt * wet * opening.width * 96;
		while (carry >= 1) {
			carry--;
			if (drops.length >= capacity) continue;
			drops.push({ x: (random() - 0.5) * (opening.width + 0.6),
				y: height + random() * 0.35,
				z: outerWall - 0.026 - random() ** 1.6 * 2.6,
				vx, vy: -4 - random() * 2.4, vz, spray: false });
		}
		for (let i = drops.length - 1; i >= 0; i--) {
			const d = drops[i]!;
			const dx = d.vx * dt, dz = d.vz * dt;
			const x = d.x + dx, z = d.z + dz;
			d.vy -= (d.spray ? 9.81 : 0.45) * dt;
			const y = d.y + d.vy * dt;
			const inWall = z >= outerWall && z <= 0;
			const mullion = Math.abs((x + opening.width / 2) / pitch - Math.round((x + opening.width / 2) / pitch)) * pitch;
			const blocked = inWall && (y >= height - 0.03 || Math.abs(x) >= opening.width / 2 ||
				(z < outerWall + 0.157 && mullion < 0.032));
			if (blocked || (Math.max(z,d.z) >= outerWall - pitch && hitsCasement(d, dx, dz)) || y < -1.4) {
				drops.splice(i, 1);
				continue;
			}
			const sill = sillHeight(x, z);
			if (d.vy < 0 && d.y >= sill && y <= sill) {
				drops.splice(i, 1);
				const t = (sill - d.y) / (y - d.y);
				if (!d.spray) {
					for (let j = 0; j < 4 && drops.length < capacity; j++) {
						const a = random() * Math.PI * 2, speed = 0.12 + random() * 0.4;
						drops.push({ x: d.x + dx * t, y: sill + 0.001, z: d.z + dz * t,
							vx: Math.cos(a) * speed + d.vx * 0.1, vy: 0.32 + random() * 0.58,
							vz: Math.sin(a) * speed + d.vz * 0.1, spray: true });
					}
				}
				continue;
			}
			d.x = x; d.y = y; d.z = z;
		}
	}
	return function update(elapsed: number, wet: number, daylight: number, lamp: number, wind: Wind) {
		// All rain trajectories in this tick meet the same casement planes.
		for (const h of hinges) {
			if (h.angle === h.hinge.rotation.y) continue;
			h.angle = h.hinge.rotation.y;
			h.nx = Math.sin(h.angle);
			h.nz = Math.cos(h.angle);
		}
		const vx = (wind.x * cos - wind.z * sin) * 0.65;
		const vz = (wind.x * sin + wind.z * cos) * 0.65;
		for (let left = Math.min(elapsed, 0.12); left > 0; left -= 1 / 60)
			advance(Math.min(left, 1 / 60), wet, vx, vz);
		rain.visible = drops.length > 0;
		geometry.setDrawRange(0, drops.length * 2);
		if (!rain.visible) return;
		localBounds.makeEmpty();
		for (let i = 0; i < drops.length; i++) {
			const d = drops[i]!;
			const streak = d.spray ? 0.009 : 0.008;
			const spill = Math.max(0, 1 - Math.max(0, outerWall - d.z) / 0.56);
			const light = (0.29 * daylight + 0.09 * spill * lamp) * (d.spray ? 1.65 : 1);
			positions.setXYZ(2*i, d.x, d.y, d.z);
			positions.setXYZ(2*i+1, d.x - d.vx * streak, d.y - d.vy * streak, d.z - d.vz * streak);
			localBounds.expandByPoint(endpoint.fromBufferAttribute(positions, 2*i));
			localBounds.expandByPoint(endpoint.fromBufferAttribute(positions, 2*i+1));
			colours.setXYZ(2*i, light * 0.85, light * 0.92, light);
			colours.setXYZ(2*i+1, light * 0.18, light * 0.20, light * 0.22);
		}
		for (const attribute of [positions,colours]) {
			attribute.clearUpdateRanges();
			attribute.addUpdateRange(0,drops.length * 6);
			attribute.needsUpdate = true;
		}
	};
}
