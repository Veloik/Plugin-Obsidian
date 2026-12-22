import { StudyState, TextBox } from "./types";

/** Days until a card comes back, by how many times in a row it was known. */
const STEPS = [0, 1, 3, 7, 16, 35, 80];
const DAY = 86_400_000;

/** Midnight by the clock on the wall: a card due "tomorrow" is due from the first hour. */
function dayStart(now: number): number {
	const date = new Date(now);
	return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function isDue(tb: Pick<TextBox, "study">, now = Date.now()): boolean {
	return !tb.study || tb.study.due <= now;
}

/** Known: it waits longer next time. Not known: it starts again, and comes back today. */
export function grade(state: StudyState | undefined, known: boolean, now = Date.now()): StudyState {
	const level = known ? Math.min((state?.level ?? 0) + 1, STEPS.length - 1) : 0;
	if (!known) return { level, due: now };
	const date = new Date(dayStart(now));
	date.setDate(date.getDate() + STEPS[level]);
	return { level, due: date.getTime() };
}

/** Whole days from today until a card comes back. */
export function daysUntil(state: StudyState, now = Date.now()): number {
	return Math.max(0, Math.round((dayStart(state.due) - dayStart(now)) / DAY));
}
