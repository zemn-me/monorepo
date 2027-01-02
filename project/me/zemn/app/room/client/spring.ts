// Exact solution of a critically damped spring. Retargeting changes the
// equilibrium without resetting the velocity, even between animation frames.
export class Spring {
	value = 0;
	private target = 0;
	private velocity = 0;

	get speed() { return this.velocity; }

	aim(target: number, immediate = false) {
		this.target = target;
		if (immediate) {
			this.value = target;
			this.velocity = 0;
		}
	}

	advance(dt: number, frequency: number, decay = Math.exp(-frequency * dt)) {
		const offset = this.value - this.target;
		const rate = this.velocity + frequency * offset;
		this.value = this.target + (offset + rate * dt) * decay;
		this.velocity = (this.velocity - frequency * rate * dt) * decay;
		if (Math.abs(this.value - this.target) < 1e-6 && Math.abs(this.velocity) < 1e-5)
			this.aim(this.target, true);
		return this.value !== this.target || this.velocity !== 0;
	}
}
