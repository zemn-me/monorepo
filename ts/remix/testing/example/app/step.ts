// Shared by the lazy route and the home counter.
export function nextCount(value: number) {
	return value + 1;
}

export function incrementTitle(value: number) {
	return `Increment to ${nextCount(value)}`;
}
