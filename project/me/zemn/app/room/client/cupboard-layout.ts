// Each register stands face-out on a 160 mm oak cradle. Leave finger room
// between cradles and distribute the spare width around the occupied places.
export const registerStandWidth = 0.16;
export function cupboardCapacity(width: number) {
	const clearance = 0.012;
	const capacity = Math.floor((width - clearance) / (registerStandWidth + clearance));
	if (capacity < 1) throw new RangeError('Cupboard too narrow for a register stand');
	return capacity;
}

export function allocateCupboards<T>(books: readonly T[], width: number) {
	const capacity = cupboardCapacity(width);
	const bays: { book: T; offset: number }[][] = [];
	for (let i = 0; i < books.length; i += capacity) {
		const row = books.slice(i, i + capacity);
		const space = width / row.length;
		bays.push(row.map((book, j) => ({ book, offset: (j + 0.5) * space - width / 2 })));
	}
	return bays;
}
