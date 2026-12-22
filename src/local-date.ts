/**
 * Dates for the names of files, by the clock on the wall. `toISOString` is in
 * UTC, so a board made in Spain after midnight was named with the day before.
 */
export function localDay(date = new Date()): string {
	const two = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function localStamp(date = new Date()): string {
	const two = (n: number) => String(n).padStart(2, "0");
	return `${localDay(date)}T${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`;
}
