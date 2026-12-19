import type { Point, createRoomAcoustics } from './room-acoustics.js';
import { studyWindows, windowHead, windowSill, type StudyWindow } from './room-dimensions.js';
import { bands, diffractionLoss, sashTransmission } from './train-propagation.js';

const distance = (a: Point, b: Point) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

// Keep one tree per singer for the visit. Prefer distinct bearings in the
// two orchards, then choose the nearest available fork to each territory.
export function choosePerches(forks: readonly Point[], territories: readonly (readonly [number,number])[]) {
	const available = [...forks];
	return territories.map(([x,z]) => {
		let best = Infinity, index = -1;
		available.forEach((fork,i) => {
			const score = Math.hypot(fork.x-x,fork.z-z);
			if (score < best) { best = score; index = i; }
		});
		return index < 0 ? undefined : available.splice(index,1)[0];
	});
}

export function birdPath(bird: Point, ear: Point, sash: StudyWindow, opening: number,
	band: number, absorption: number, speed: number) {
	const south = sash.wall === 'south';
	const inside = south ? ear.z-sash.z : sash.x-ear.x;
	const outside = south ? sash.z-bird.z : bird.x-sash.x;
	// The straight ray meets the glass here. In the acoustic shadow, bend
	// it around the nearest edge instead. A bird around the house corner
	// reaches the other window by a longer, screened path.
	const t = Math.max(0,inside) / Math.max(0.001,inside+Math.max(0,outside));
	const along = south ? 'x' : 'z';
	const offset = ear[along]-sash[along] + t*(bird[along]-ear[along]);
	const height = ear.y + t*(bird.y-ear.y);
	const half = sash.width/2;
	const point = {x:sash.x, z:sash.z, y:Math.max(windowSill,Math.min(windowHead,height))};
	point[along] += Math.max(-half,Math.min(half,offset));
	const indoor = distance(ear,point), outdoor = distance(point,bird);
	const range = indoor+outdoor;
	const clearance = Math.min(half-Math.abs(offset),height-windowSill,windowHead-height,outside);
	const edge = -clearance*Math.sqrt(2*range/Math.max(0.01,indoor*outdoor));
	const loss = diffractionLoss(edge,bands[band]!,speed) + absorption*outdoor;
	const gain = sashTransmission(band,opening,sash.width)*10**(-loss/20)/Math.max(1,range);
	return {point, indoor, range, gain};
}

export function routeBirdCall(context: BaseAudioContext, room: ReturnType<typeof createRoomAcoustics>,
	node: AudioNode, tree: Point, ear: Point, windows: readonly {openArea: number}[],
	band: number, absorption: number, speed: number) {
	const paths = studyWindows.map((sash,i) => {
		const delay = context.createDelay(1), level = context.createGain();
		node.connect(delay).connect(level);
		const route = () => birdPath(tree,ear,sash,windows[i]!.openArea,band,absorption,speed);
		const initial = route();
		const bus = room.movingAperture(level,initial.point);
		// The room panner already applies inverse distance to the sash.
		const gain = (path: typeof initial) => path.gain*Math.max(path.indoor,bus.nearDistance);
		level.gain.value = gain(initial);
		delay.delayTime.value = initial.range/speed;
		return {
			update() {
				const path = route();
				bus.move(path.point);
				level.gain.setTargetAtTime(gain(path),context.currentTime,0.03);
				delay.delayTime.setTargetAtTime(path.range/speed,context.currentTime,0.03);
			},
			close() { delay.disconnect(); level.disconnect(); bus.disconnect(); },
		};
	});
	return {
		update() { for (const path of paths) path.update(); },
		close() { for (const path of paths) path.close(); },
	};
}
