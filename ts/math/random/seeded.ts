// Each caller owns its Park–Miller sequence. Supply a positive seed below the modulus.
export function seededRandom(seed: number) {
	return () => {
		seed = (16807 * seed) % 2147483647;
		return seed / 2147483647;
	};
}
