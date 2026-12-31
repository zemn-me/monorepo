export class Counter {
	private internalCounterValue = 0;
	increment(amount: number) {
		return (this.internalCounterValue += amount);
	}
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: Verify Closure eliminates unused methods.
	private unreachableMethod() {
		return 'UNREACHABLE_SENTINEL';
	}
}
export const unused = () => 'DEAD_EXPORT_SENTINEL';

export function label(row: { displayName: string }) {
	return row.displayName + '!';
}
