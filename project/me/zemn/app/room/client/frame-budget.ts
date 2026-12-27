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

// Trade screen resolution during movement for headroom. Leave room geometry, material
// maps and type layout intact. A short isolated compilation stall contributes
// just one slow frame and cannot trigger a framebuffer resize on its own.
export function walkingPixelRatio(native: number, refreshMs: number, drawMs = 0) {
	const budget = Math.max(1000 / 100, refreshMs * 1.05);
	// On fast displays leave enough GPU time for the next doorway.
	// Only the moving framebuffer scales. Keep MSAA and full baked detail.
	const minimum = Math.min(native, refreshMs < 1000 / 80 ? .75 : 1);
	// Start with the throughput measured during the entrance draws. Wait for
	// sustained headroom across several views before reallocating the canvas.
	const estimate = native * Math.sqrt((minimum < 1 ? .65 : .8) * budget / Math.max(drawMs, .01));
	// Below one CSS pixel, skip the intermediate resize. On Metal a
	// framebuffer reallocation during a doorway transition can cost 100 ms.
	let ratio = estimate < 1 ? minimum : Math.min(native, Math.floor(estimate * 8)/8);
	let frames = 0, slow = 0, fast = 0, since = 0, headroom = 0;
	return (now: number, interval: number, moving = true) => {
		if (!moving) {
			since = now; frames = slow = fast = headroom = 0;
			return native;
		}
		if (interval <= 0 || interval > 250) {
			since = now; frames = slow = fast = headroom = 0;
			return ratio;
		}
		since ||= now;
		frames++;
		if (interval > budget) slow++;
		if (interval <= Math.max(budget * 0.83, refreshMs * 1.04)) fast++;
		if (now - since < 700) return ratio;
		headroom = fast > frames * .97 ? headroom + now - since : 0;
		if (slow > frames * 0.25 && ratio > minimum) {
			// Scale pixel area with observed frame cost. Leave some headroom
			// for the first view through a newly opened door.
			const predicted = ratio * Math.sqrt(budget * .9 / ((now-since)/frames));
			ratio = Math.max(minimum, Math.min(ratio-.125, Math.round(predicted*8)/8));
			headroom = 0;
		} else if (headroom >= 10000 && ratio < native) {
			ratio = Math.min(native, ratio + .125);
			headroom = 0;
		}
		since = now; frames = slow = fast = 0;
		return ratio;
	};
}
