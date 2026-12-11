export function uniqueEntriesEqual<T>(a: T[], b: T[]): boolean {
	const setA = new Set(a);
	const setB = new Set(b);

	if (setA.size !== a.length || setB.size !== b.length) return false;
	if (a.length !== b.length) return false;
	return b.every(x => setA.has(x));
}
