// Measure the display cadence during asset loading. A 60 Hz browser should
// never lower its resolution in pursuit of an unavailable refresh rate.
export function measureRefresh(signal: AbortSignal) {
	const intervals: number[] = [];
	let previous = 0, frame = 0;
	function sample(now: number) {
		if (previous && now > previous) intervals.push(now - previous);
		previous = now;
		if (intervals.length < 30) frame = requestAnimationFrame(sample);
	}
	frame = requestAnimationFrame(sample);
	const stop = () => cancelAnimationFrame(frame);
	signal.addEventListener('abort', stop, { once: true });
	return () => {
		stop();
		signal.removeEventListener('abort', stop);
		intervals.sort((a, b) => a - b);
		return intervals[Math.floor(intervals.length / 5)] ?? 1000 / 60;
	};
}

// Trade only excess device pixels for headroom. Leave room geometry, material
// maps and type layout intact. A short isolated compilation stall contributes
// just one slow frame and cannot trigger a framebuffer resize on its own.
export function walkingPixelRatio(native: number, refreshMs: number) {
	const budget = Math.max(1000 / 90, refreshMs * 1.05);
	const minimum = Math.min(native, Math.max(1, native * 0.875));
	let ratio = native, frames = 0, slow = 0, fast = 0, since = 0, retryAt = 0;
	return (now: number, interval: number, moving = true) => {
		if (!moving) {
			since = now; frames = slow = fast = 0;
			return native;
		}
		if (interval <= 0 || interval > 250) {
			since = now; frames = slow = fast = 0;
			return ratio;
		}
		since ||= now;
		frames++;
		if (interval > budget) slow++;
		if (interval <= Math.max(budget * 0.83, refreshMs * 1.04)) fast++;
		if (now - since < 700) return ratio;
		if (slow > frames * 0.25 && ratio > minimum) {
			ratio = Math.max(minimum, ratio - 0.25);
			retryAt = now + 9000;
		} else if (fast > frames * 0.93 && now >= retryAt && ratio < native) {
			ratio = Math.min(native, ratio + 0.25);
			retryAt = now + 3000;
		}
		since = now; frames = slow = fast = 0;
		return ratio;
	};
}
