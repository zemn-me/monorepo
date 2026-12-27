import { MathUtils } from 'three';

export const walkingSpeed = 1.65; // metres per second at full input
// Distance between alternating shoe contacts, in metres. Estimate a
// comfortable walking step as a fraction of standing height.
export function stepLengthForHeight(metres: number) {
	return metres * 0.415;
}

// The desktop, touch and walkthrough avatar stands 6 ft 2 in tall.
export const strideLength = stepLengthForHeight(74 * 0.0254);
const swayRadius = 0.02;
const approachWindow = 0.2;
const minimumRest = 0.125;
const strideHistoryLimit = 256;

// Reserve space for the two segment endpoints and an ordinary interior
// sample so thinning never has to erase a confirmed pause.
function hasMarkerSpace(poses: Pose[]) {
	return poses.length < strideHistoryLimit - 2 ||
		poses.filter(pose => pose.planted).length < strideHistoryLimit - 2;
}

interface Pose {
	readonly x: number;
	readonly z: number;
	readonly time: number;
	readonly planted?: { x: number; z: number; extent: number };
}

export interface StepMotion {
	readonly speed: number; // Estimated horizontal approach speed in metres per second.
	readonly interval: number; // Seconds of movement per modeled shoe contact.
}

function interpolate(from: Pose, to: Pose, time: number): Pose {
	const fraction = to.time === from.time ? 1 : (time - from.time) / (to.time - from.time);
	return { x: MathUtils.lerp(from.x, to.x, fraction), z: MathUtils.lerp(from.z, to.z, fraction), time };
}

// Error from representing two timed pose segments by a single one.
function deviation(from: Pose, pose: Pose, to: Pose) {
	const f = to.time === from.time ? 1 : (pose.time - from.time) / (to.time - from.time);
	return Math.hypot(pose.x - MathUtils.lerp(from.x, to.x, f), pose.z - MathUtils.lerp(from.z, to.z, f));
}

function appendPose(poses: Pose[], pose: Pose) {
	const last = poses.at(-1), before = poses.at(-2);
	if (!last?.planted && (last?.time === pose.time || (before && last && deviation(before, last, pose) <= 1e-10))) poses.pop();
	poses.push(pose);
}

// Display frames may repeat a position between tracking updates. Bridge
// short holds on the next moving sample, preserving longer observed pauses.
function bridgeRepeatedPose(poses: Pose[], x: number, z: number, maxHold: number) {
	const last = poses.at(-1), before = poses.at(-2);
	if (last && before && !last.planted && (last.x !== x || last.z !== z) &&
		last.x === before.x && last.z === before.z && last.time - before.time < maxHold)
		poses.pop();
}

// The second regular update can identify a repeated-pose run before
// tracking cadence was established. Its first fresh position stays put.
function bridgePriorUpdate(poses: Pose[], start: number) {
	const i = poses.findIndex(pose => Math.abs(pose.time - start) < 1e-9);
	if (i < 0) return;
	const from = poses[i]!, held = poses[i + 1];
	if (held && !held.planted && held.x === from.x && held.z === from.z)
		poses.splice(i + 1, 1);
}

// A complete sway cycle exposes its centre even when the approach
// continues at walking speed to the first extreme. Locate entry at
// the closest point to that centre on the incoming segment.
function markSwayCentre(poses: Pose[]) {
	const c = poses.at(-1)!;
	let b = c, span = 0;
	for (let i = poses.length - 2; i > 0; i--) {
		const a = poses[i]!, before = poses[i - 1]!;
		const distance = Math.hypot(a.x - c.x, a.z - c.z);
		if (a.planted || distance > 2 * swayRadius + 1e-10) return;
		if (distance >= span) {
			span = distance;
			b = a;
			continue;
		}
		if (span <= swayRadius || distance > swayRadius / 4 || c.time - a.time < minimumRest) continue;
		const dx = b.x - a.x, dz = b.z - a.z;
		const next = poses[i + 1]!;
		if ((a.x - before.x) * dx + (a.z - before.z) * dz >= 0 ||
			(next.x - a.x) * dx + (next.z - a.z) * dz <= 0) continue;
		const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
		const extent = Math.hypot(dx, dz) / 2;
		if (extent > swayRadius + 1e-10) continue;
		for (let j = i - 1; j >= 0; j--) {
			const earlier = poses[j]!;
			if (Math.hypot(earlier.x - x, earlier.z - z) > swayRadius + 1e-10) break;
			if (earlier.planted) return;
		}
		// Walk back along the incoming leg to the closest approach to
		// the centre, including intermediate samples of variable speed.
		for (let k = i; k > 0; k--) {
			const entry = poses[k - 1]!, end = poses[k]!;
			if (entry.planted) return;
			const ex = end.x - entry.x, ez = end.z - entry.z, length = ex * ex + ez * ez;
			if (!length) continue;
			const f = ((x - entry.x) * ex + (z - entry.z) * ez) / length;
			if (f < -1e-10) continue;
			if (f > 1 + 1e-10) return;
			const at = interpolate(entry, end, MathUtils.lerp(entry.time, end.time, MathUtils.clamp(f, 0, 1)));
			if (Math.hypot(at.x - x, at.z - z) > swayRadius) return;
			if (!hasMarkerSpace(poses)) return;
			const marker = {...at, planted: {x, z, extent}};
			if (f <= 1e-10) poses[k - 1] = marker;
			else if (f >= 1 - 1e-10) poses[k] = marker;
			else poses.splice(k, 0, marker);
			return;
		}
	}
}

function thinPath(poses: Pose[]) {
	// Bound storage even through arbitrarily long rests, retaining turns
	// and speed changes in preference to nearly linear samples.
	let remove = 1, smallest = Infinity;
	for (let i = 1; i < poses.length - 1; i++) {
		if (poses[i]!.planted) continue;
		const error = deviation(poses[i - 1]!, poses[i]!, poses[i + 1]!);
		if (error < smallest) {
			smallest = error;
			remove = i;
		}
	}
	poses.splice(remove, 1);
}

// A narrowest enclosing strip touches an edge of the convex hull.
// Its width is independent of how often a pose repeats on either side.
function approachAxis(poses: Pose[], first: number, last: number) {
	const sorted = poses.slice(first, last + 1).sort((a, b) => a.x - b.x || a.z - b.z);
	function halfHull(points: Pose[]) {
		const hull: Pose[] = [];
		for (const point of points) {
			while (hull.length >= 2) {
				const a = hull.at(-2)!, b = hull.at(-1)!;
				if ((b.x - a.x) * (point.z - a.z) > (b.z - a.z) * (point.x - a.x)) break;
				hull.pop();
			}
			hull.push(point);
		}
		hull.pop();
		return hull;
	}
	const hull = [...halfHull(sorted), ...halfHull(sorted.reverse())];
	let width = Infinity, axis;
	for (let i = 0; i < hull.length; i++) {
		const a = hull[i]!, b = hull[(i + 1) % hull.length]!;
		const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
		if (!length) continue;
		const ux = dx / length, uz = dz / length;
		let span = 0;
		for (const p of hull) span = Math.max(span, Math.abs((p.x - a.x) * uz - (p.z - a.z) * ux));
		if (span < width) {
			width = span;
			axis = {ux, uz};
		}
	}
	return width <= 2 * swayRadius + 1e-10 ? axis : undefined;
}

function axialTravel(poses: Pose[], first: number, last: number) {
	const start = poses[first]!, axis = approachAxis(poses, first, last);
	if (!axis) return;
	const {ux, uz} = axis;
	let direction = 0, pivot = 0, extreme = 0, travel = 0, along = 0;
	for (let i = first; i <= last; i++) {
		const x = poses[i]!.x - start.x, z = poses[i]!.z - start.z;
		along = x * ux + z * uz;
		if (!direction) direction = Math.sign(along);
		if ((along - extreme) * direction >= 0) extreme = along;
		else if (Math.abs(along - extreme) > 2 * swayRadius) {
			travel += Math.abs(extreme - pivot);
			pivot = extreme;
			extreme = along;
			direction = -direction;
		}
	}
	return travel + Math.abs(along - pivot);
}

// Measure turns in the approach while filtering head tremor within the
// sway radius of a straight, timestamp-interpolated segment.
function pathLength(poses: Pose[], first: number, last: number): number {
	const axial = axialTravel(poses, first, last);
	if (axial !== undefined) return axial;
	const from = poses[first]!, to = poses[last]!;
	let split = first, largest = swayRadius;
	for (let i = first + 1; i < last; i++) {
		const error = deviation(from, poses[i]!, to);
		if (error > largest) {
			largest = error;
			split = i;
		}
	}
	if (split === first) return Math.hypot(to.x - from.x, to.z - from.z);
	return pathLength(poses, first, split) + pathLength(poses, split, last);
}

function approachSpeed(history: Pose[], contact: Pose) {
	const since = contact.time - approachWindow;
	const first = Math.max(0, history.findLastIndex(pose => pose.time <= since));
	const from = history[first]!;
	const start = from.time < since ? interpolate(from, history[first + 1] ?? contact, since) : from;
	const path = [start, ...history.slice(first + 1), contact];
	return pathLength(path, 0, path.length - 1) / Math.max(0.001, contact.time - start.time);
}

// Metres along the segment at its closest approach inside the sway area.
function returningDistance(rx: number, rz: number, ux: number, uz: number, length: number) {
	const toward = MathUtils.clamp(rx * ux + rz * uz, 0, length);
	return Math.hypot(rx - toward * ux, rz - toward * uz) <= swayRadius ? toward : 0;
}

interface Rest {
	start: Pose;
	x: number;
	z: number;
	end: number;
	confirmed: boolean;
	nonForward: boolean;
	extent: number;
}

// A brief acceleration within the sway area can be another leg of a
// planted lean. A subsequent return before leaving that area confirms it.
function turnsBackInside(poses: Pose[], index: number, rest: Rest, radius: number) {
	for (let i = index + 1; i < poses.length; i++) {
		const pose = poses[i]!;
		const distance = Math.hypot(pose.x - rest.x, pose.z - rest.z);
		if (distance >= swayRadius) break;
		if (distance < radius - 1e-10) return true;
	}
	return false;
}

function advancesAlong(poses: Pose[], start: number, end: number, x: number, z: number) {
	for (let i = start + 1; i < poses.length && poses[i - 1]!.time < end; i++) {
		const from = poses[i - 1]!, to = poses[i]!;
		if ((to.x - from.x) * x + (to.z - from.z) * z <= 1e-12) return false;
	}
	return true;
}

function restPeriods(poses: Pose[], lx: number, lz: number) {
	const periods: Rest[] = [];
	let rest: Rest | undefined;
	let priorX = 0, priorZ = 0, priorSpeed = 0;
	let startIndex = 0;
	for (let i = 1; i < poses.length; i++) {
		const from = poses[i - 1]!, to = poses[i]!;
		const dt = to.time - from.time;
		if (dt <= 0) continue;
		const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz);
		const speed = length / Math.max(dt, 0.001);
		const projected = dx * priorX + dz * priorZ;
		const slowed = !length || speed < priorSpeed / 2;
		if (from.planted) {
			startIndex = i - 1;
			rest = {start: from, ...from.planted, end: from.time, confirmed: true, nonForward: true};
		} else if (!rest && (slowed || (i > 1 && projected <= 0))) {
			startIndex = i - 1;
			rest = {start: from, x: from.x, z: from.z, end: from.time, confirmed: false, nonForward: false, extent: 0};
		}
		let departed = false;
		if (rest && length) {
			const toward = returningDistance(rest.x - from.x, rest.z - from.z, dx / length, dz / length, length);
			const closestTime = from.time + dt * toward / length;
			if (dx * lx + dz * lz <= 1e-12) rest.nonForward = true;
			if (rest.nonForward && toward > 0 && closestTime - rest.start.time >= minimumRest) {
				rest.confirmed = true;
				rest.end = closestTime;
			}
			if (rest.confirmed && (speed > 2 * priorSpeed ||
				(toward === 0 && rest.nonForward && projected <= 0.5 * length * Math.hypot(priorX, priorZ))))
				rest.end = from.time;
			const radius = Math.hypot(to.x - rest.x, to.z - rest.z);
			departed = rest.confirmed && speed > 2 * priorSpeed && radius > rest.extent &&
				(radius >= swayRadius || !turnsBackInside(poses, i, rest, radius));
			rest.extent = Math.max(rest.extent, radius);
		}
		if (rest && (departed || Math.hypot(to.x - rest.x, to.z - rest.z) >= swayRadius || i === poses.length - 1)) {
			if (rest.end > rest.start.time) {
				// Either adjacent walking direction may explain a confined
				// lateral oscillation when the stride turns at this point.
				const before = poses[startIndex - 1] ?? rest.start;
				const incoming = advancesAlong(poses, startIndex, rest.end,
					rest.start.x - before.x, rest.start.z - before.z);
				const outgoing = advancesAlong(poses, startIndex, rest.end, dx, dz);
				if (rest.start.planted || (!incoming && !outgoing)) periods.push(rest);
			}
			rest = undefined;
		}
		priorX = dx;
		priorZ = dz;
		priorSpeed = speed;
	}
	return periods;
}

// Without a landing direction, preserve any sequence whose movements
// still share a forward axis. Such headings fit in an open semicircle.
function hasForwardAxis(poses: Pose[], start: number, end: number) {
	let initial: number | undefined, low = 0, high = 0;
	for (let i = start + 1; i <= end; i++) {
		const dx = poses[i]!.x - poses[i - 1]!.x, dz = poses[i]!.z - poses[i - 1]!.z;
		if (!dx && !dz) continue;
		const heading = Math.atan2(dz, dx);
		initial ??= heading;
		const turn = heading - initial;
		const wrapped = Math.atan2(Math.sin(turn), Math.cos(turn));
		low = Math.min(low, wrapped);
		high = Math.max(high, wrapped);
		if (high - low >= Math.PI - 1e-6) return false;
	}
	return true;
}

// Classify a confined dwell before decimating its evidence. Collapse it
// to its net displacement at zero walking time; future stride timestamps
// use the same adjusted clock. Heel speed retains its own real-time window.
function compactStride(poses: Pose[]) {
	const first = poses[0]!, last = poses.at(-1)!;
	for (const rest of restPeriods(poses, last.x - first.x, last.z - first.z)) {
		const start = poses.indexOf(rest.start);
		const end = poses.findIndex(pose => pose.time >= rest.end);
		if (end - start < 4 || hasForwardAxis(poses, start, end)) continue;
		const atEnd = poses[end]!.time === rest.end ? poses[end]! : interpolate(poses[end - 1]!, poses[end]!, rest.end);
		let extent = rest.start.planted?.extent ?? 0;
		for (const pose of [...poses.slice(start, end), atEnd])
			extent = Math.max(extent, Math.hypot(pose.x - rest.x, pose.z - rest.z));
		const duration = rest.end - rest.start.time;
		const after = poses.slice(poses[end]!.time === rest.end ? end + 1 : end);
		poses.length = start;
		if (!rest.start.planted && Math.hypot(atEnd.x - rest.start.x, atEnd.z - rest.start.z) > 1e-10)
			poses.push(rest.start);
		// Keep the confirmed rest and its observed envelope. The remaining
		// poses may cover only the last fraction of a sway cycle.
		const planted = hasMarkerSpace([...poses, ...after]) ? {x: rest.x, z: rest.z, extent} : undefined;
		poses.push({...atEnd, time: rest.start.time, planted});
		for (const pose of after) poses.push({...pose, time: pose.time - duration});
		return duration;
	}
	thinPath(poses);
	return 0;
}

function strideInterval(poses: Pose[]) {
	const anchor = poses[0]!, landing = poses.at(-1)!;
	const lx = landing.x - anchor.x, lz = landing.z - anchor.z;
	const rests = restPeriods(poses, lx, lz);
	let restIndex = 0, elapsed = 0, farX = 0, farZ = 0;
	function advance(from: Pose, to: Pose, dt: number) {
		const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz);
		if (!length) return;
		const ux = dx / length, uz = dz / length;
		const nearest = returningDistance(anchor.x - from.x, anchor.z - from.z, ux, uz, length);
		const rx = to.x - anchor.x, rz = to.z - anchor.z;
		elapsed += dt;
		if (nearest > 0) {
			const backX = from.x + nearest * ux - anchor.x - farX;
			const backZ = from.z + nearest * uz - anchor.z - farZ;
			// Both legs of forward walking with lateral sway advance along
			// the eventual landing direction. A retrace starts a fresh clock.
			if (Math.min(farX * lx + farZ * lz, backX * lx + backZ * lz) <= 1e-12) {
				elapsed = dt * (1 - nearest / length);
				farX = farZ = 0;
			}
		}
		if (rx * rx + rz * rz > farX * farX + farZ * farZ) {
			farX = rx;
			farZ = rz;
		}
	}
	for (let i = 1; i < poses.length; i++) {
		let from = poses[i - 1]!;
		const to = poses[i]!, rest = rests[restIndex];
		if (rest && from.time >= rest.start.time) {
			if (to.time < rest.end) continue;
			// Carry the net displacement of a planted pause at zero walking
			// time. An actual return to the stride origin still clears its prelude.
			from = to.time === rest.end ? to : interpolate(from, to, rest.end);
			advance(rest.start, from, 0);
			restIndex++;
		}
		advance(from, to, to.time - from.time);
	}
	return elapsed;
}

// Retrospectively time the stride when its direction is known. Keep the
// tracking-space trajectory local and bounded independently of frame rate.
export function createTrackedStride(stepLength = strideLength) {
	const stride: Pose[] = [], recent: Pose[] = [];
	let priorHold = false;
	let excluded = 0, lastUpdateMs = 0, updatePeriod = 0;
	function recordStride(pose: Pose) {
		appendPose(stride, {...pose, time: pose.time - excluded});
		markSwayCentre(stride);
		while (stride.length > strideHistoryLimit) excluded += compactStride(stride);
	}
	return (x: number, z: number, timestampMs: number, tracking: boolean) => {
		const time = timestampMs / 1000;
		const pose = {x, z, time};
		if (!tracking) {
			stride.length = recent.length = 0;
			excluded = 0;
			lastUpdateMs = timestampMs;
			updatePeriod = 0;
			priorHold = false;
		}
		const latest = recent.at(-1);
		if (latest && (latest.x !== x || latest.z !== z)) {
			const lastUpdate = lastUpdateMs / 1000;
			const period = (timestampMs - lastUpdateMs) / 1000;
			// Allow repeated display frames throughout a regular tracking
			// update period. An isolated long hold remains a pause.
			// Beyond a full modeled contact cycle a repeated position is
			// ambiguous with a planted pause. Preserve that observed hold.
			const regular = period <= 1 && period >= updatePeriod * 0.8 && period <= updatePeriod * 1.25;
			if (regular && priorHold) {
				bridgePriorUpdate(recent, lastUpdate - updatePeriod);
				bridgePriorUpdate(stride, lastUpdate - updatePeriod - excluded);
			}
			// A first update can already span a complete stride. Estimate
			// that unobserved crossing over the full acquisition interval.
			const firstStride = !updatePeriod && period <= 1 &&
				Math.hypot(x - latest.x, z - latest.z) >= stepLength - 1e-10;
			const hold = regular || firstStride ? Math.max(minimumRest, period) : minimumRest;
			if (time - latest.time <= hold) {
				bridgeRepeatedPose(recent, x, z, hold);
				bridgeRepeatedPose(stride, x, z, hold);
			}
			priorHold = period <= 1 && latest.time > lastUpdate &&
				(time - latest.time > hold || latest.time - lastUpdate >= hold);
			lastUpdateMs = timestampMs;
			updatePeriod = period;
		}
		const previous = recent.at(-1), anchor = stride[0];
		let landing;
		if (previous && anchor && (x !== previous.x || z !== previous.z) &&
			Math.hypot(x - anchor.x, z - anchor.z) >= stepLength - 1e-10) {
			const dx = x - previous.x, dz = z - previous.z, length = Math.hypot(dx, dz);
			const ux = dx / length, uz = dz / length;
			const ax = anchor.x - previous.x, az = anchor.z - previous.z;
			const along = ax * ux + az * uz, lateral = ax * uz - az * ux;
			const crossing = along + Math.sqrt(Math.max(0, stepLength ** 2 - lateral ** 2));
			const beyond = length - MathUtils.clamp(crossing, 0, length);
			// A sparse frame emits its latest contact, preserving parity and residual travel.
			const skipped = Math.floor((beyond + 1e-10) / stepLength);
			const fraction = 1 - Math.max(0, beyond - skipped * stepLength) / length;
			const contact = {x: previous.x + dx * fraction, z: previous.z + dz * fraction,
				time: MathUtils.lerp(previous.time, time, fraction)};
			recordStride(contact);
			const interval = skipped ? (time - previous.time) * stepLength / length : strideInterval(stride);
			landing = {...contact, skipped, motion: {
				speed: approachSpeed(recent, contact), interval: Math.max(0.001, interval),
			}};
			stride.length = 0;
			excluded = 0;
			stride.push(contact);
		}
		recordStride(pose);
		// An unresolved repeated-pose run may still be interpolated on
		// the next update. Retain the true start of that segment.
		const retainFrom = lastUpdateMs / 1000 - Math.max(approachWindow, priorHold ? updatePeriod : 0);
		while (recent.length > 1 && recent[1]!.time <= retainFrom) recent.shift();
		appendPose(recent, pose);
		if (recent.length > 64) thinPath(recent);
		return landing;
	};
}
