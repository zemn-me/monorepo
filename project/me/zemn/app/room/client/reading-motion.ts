// From rest, the remaining displacement of a critically damped spring is
// (1 + ωt) exp(-ωt). Normalize its travel to land exactly on the animation
// deadline, including when a rapid turn shortens the paper sound.
const travel = (t: number) => 1 - (1 + t) * Math.exp(-t);
const duration = 5;
const extent = travel(duration);

export function springTravel(progress: number) {
	return travel(duration * Math.max(0, Math.min(1, progress))) / extent;
}

export function springReturn(progress: number) {
	return 1 - springTravel(1 - progress);
}

// Exact solution of a critically damped spring. Retargeting changes the
// equilibrium without resetting the velocity, even between animation frames.
class Spring {
	value = 0;
	private target = 0;
	private velocity = 0;

	aim(target: number, immediate: boolean) {
		this.target = target;
		if (immediate) {
			this.value = target;
			this.velocity = 0;
		}
	}

	advance(dt: number, frequency: number, decay: number) {
		const offset = this.value - this.target;
		const rate = this.velocity + frequency * offset;
		this.value = this.target + (offset + rate * dt) * decay;
		this.velocity = (this.velocity - frequency * rate * dt) * decay;
		if (Math.abs(this.value - this.target) < 1e-6 && Math.abs(this.velocity) < 1e-5)
			this.aim(this.target, true);
		return this.value !== this.target || this.velocity !== 0;
	}
}

export function readingMotion() {
	const x = new Spring(), y = new Spring(), distance = new Spring();
	const pitch = new Spring(), scale = new Spring();
	const axes = [x, y, distance, pitch, scale];
	const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
	let last: number | undefined;
	let moving = false;

	function advance(now: number) {
		if (!moving || last === undefined || now <= last) return false;
		const dt = (now - last) / 1000;
		last = now;
		// 95% of the way there in about 190 ms.
		const frequency = 25, decay = Math.exp(-frequency * dt);
		moving = false;
		for (const axis of axes) if (axis.advance(dt, frequency, decay)) moving = true;
		return true;
	}

	return {
		x, y, distance, pitch, scale, advance,
		get moving() { return moving; },
		get reducedMotion() { return !!reduced?.matches; },
		reset() { last = undefined; moving = false; },
		aim(target: { x: number; y: number; distance: number; pitch: number; scale: number }, dragging: boolean) {
			const now = performance.now();
			advance(now);
			const snap = last === undefined || !!reduced?.matches;
			last = now;
			x.aim(target.x, snap || dragging);
			y.aim(target.y, snap || dragging);
			distance.aim(target.distance, snap);
			pitch.aim(target.pitch, snap);
			scale.aim(target.scale, snap);
			moving = !snap;
		},
	};
}
