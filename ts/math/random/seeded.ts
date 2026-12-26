// Each caller owns its Park–Miller sequence. Supply a positive seed below the modulus.
export function seededRandom(seed: number) {
	return () => {
		seed = (16807 * seed) % 2147483647;
		return seed / 2147483647;
	};
}

export function seededRandomFromString(id: string) {
	let state = 2166136261;
	for (let i = 0; i < id.length; i++)
		state = Math.imul(state ^ id.charCodeAt(i), 16777619);
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let bits = Math.imul(state ^ (state >>> 15), state | 1);
		bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
		return ((bits ^ (bits >>> 14)) >>> 0) / 4294967296;
	};
}
