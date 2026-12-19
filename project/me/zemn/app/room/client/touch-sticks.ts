export function touchSticks(stage: HTMLElement, signal: AbortSignal, toggleCrouch: (time: number) => void, change: (time: number, side: 'move' | 'look', x: number, y: number) => void) {
	const options = { signal };
	const overlay = document.createElement('div');
	overlay.dataset.roomSticks = '';
	overlay.setAttribute('aria-hidden', 'true');
	stage.append(overlay);
	// A long press can hand the gesture to native selection despite pointer capture.
	for (const event of ['selectstart', 'contextmenu'])
		overlay.addEventListener(event, e => e.preventDefault(), options);

	function stick(side: 'move' | 'look') {
		const base = document.createElement('div');
		base.dataset.stick = side;
		const thumb = document.createElement('span');
		base.append(thumb);
		overlay.append(base);
		const axis = { x: 0, y: 0 };
		let pointer: number | undefined;
		function reset(time = performance.now()) {
			if (axis.x || axis.y) change(time, side, 0, 0);
			const id = pointer;
			pointer = undefined;
			if (id !== undefined && base.hasPointerCapture(id))
				base.releasePointerCapture(id);
			axis.x = axis.y = 0;
			thumb.style.transform = '';
		}
		function update(e: PointerEvent) {
			if (pointer !== e.pointerId) return;
			const rect = base.getBoundingClientRect();
			const radius = (rect.width - thumb.offsetWidth) / 2;
			if (radius <= 0) return;
			const dx = (e.clientX - rect.left - rect.width / 2) / radius;
			const dy = (e.clientY - rect.top - rect.height / 2) / radius;
			const length = Math.hypot(dx, dy);
			const scale = Math.max(1, length);
			const x = dx / scale, y = dy / scale;
			thumb.style.transform = `translate(${x * radius}px, ${y * radius}px)`;
			const gain = length > 0.12
				? (Math.min(1, length) - 0.12) / (0.88 * Math.min(1, length))
				: 0;
			if (axis.x !== x * gain || axis.y !== y * gain) change(e.timeStamp, side, x * gain, y * gain);
			axis.x = x * gain;
			axis.y = y * gain;
		}
		let lastTap = -Infinity;
		let centered = false;
		base.addEventListener('pointerup', e => {
			if (pointer !== e.pointerId || side !== 'move' || !centered) return;
			if (e.timeStamp - lastTap < 350) {
				toggleCrouch(e.timeStamp);
				lastTap = -Infinity;
			} else lastTap = e.timeStamp;
		}, options);
		base.addEventListener('pointerdown', e => {
			if (e.button !== 0) return;
			e.preventDefault();
			if (pointer !== undefined) return;
			pointer = e.pointerId;
			base.setPointerCapture(pointer);
			update(e);
			centered = !axis.x && !axis.y;
		}, options);
		base.addEventListener('pointermove', e => {
			update(e);
			if (axis.x || axis.y) centered = false;
		}, options);
		for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
			base.addEventListener(event, e => {
				if (e.pointerId === pointer) reset(e.timeStamp);
			}, options);
		return reset;
	}
	const move = stick('move'), look = stick('look');
	function reset(time = performance.now()) {
		move(time);
		look(time);
	}
	window.addEventListener('blur', e => reset(e.timeStamp), options);
	document.addEventListener('visibilitychange', e => reset(e.timeStamp), options);
	window.addEventListener('resize', e => reset(e.timeStamp), options);
	signal.addEventListener('abort', () => { reset(); overlay.remove(); }, { once: true });
	return {
		setReading(reading: boolean, time: number) {
			if (overlay.hidden === reading) return;
			reset(time);
			overlay.hidden = reading;
		},
	};
}
