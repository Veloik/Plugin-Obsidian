import { BadgeImage } from "./types";

/** The little board of a tag, in the units its drawings and images are stored in. */
export const TAG_BOARD = { w: 560, h: 320 };

/**
 * A tag's drawing is stored in the colours of a blackboard: white for the plain
 * ink, bright ones for the rest. On light paper those same strokes were there
 * and nobody could see them. What is stored never changes; what is shown does:
 * the white becomes dark ink and the bright colours go down a tone.
 */
export function inkOnPaper(r: number, g: number, b: number, light: boolean): [number, number, number] {
	if (!light) return [r, g, b];
	const top = Math.max(r, g, b), low = Math.min(r, g, b);
	const bright = 0.299 * r + 0.587 * g + 0.114 * b;
	if (!top || (top - low) / top < 0.22) return bright > 140 ? [31, 41, 55] : [r, g, b];
	const k = Math.min(1, 150 / bright);
	return [Math.round(r * k), Math.round(g * k), Math.round(b * k)];
}

export function inkHexOnPaper(hex: string, light: boolean): string {
	const n = parseInt(hex.slice(1), 16);
	return `rgb(${inkOnPaper(n >> 16 & 255, n >> 8 & 255, n & 255, light).join(", ")})`;
}

export function loadPicture(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => reject(new Error("the picture cannot be read"));
		image.src = src;
	});
}

/** A stored drawing, redrawn in the ink that reads on this paper. */
export function adaptDrawing(image: HTMLImageElement, light: boolean): HTMLCanvasElement {
	const canvas = createEl("canvas");
	canvas.width = Math.max(1, image.naturalWidth);
	canvas.height = Math.max(1, image.naturalHeight);
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return canvas;
	ctx.drawImage(image, 0, 0);
	if (!light) return canvas;
	const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height), data = pixels.data;
	for (let i = 0; i < data.length; i += 4) {
		if (!data[i + 3]) continue;
		const [r, g, b] = inkOnPaper(data[i], data[i + 1], data[i + 2], true);
		data[i] = r; data[i + 1] = g; data[i + 2] = b;
	}
	ctx.putImageData(pixels, 0, 0);
	return canvas;
}

/** Shows a stored drawing in an <img> with ink that can be read. */
export function showDrawing(target: HTMLImageElement, src: string, light: boolean, ready?: () => void): void {
	if (ready) target.addEventListener("load", ready, { once: true });
	if (!light) { target.src = src; return; }
	void loadPicture(src).then(image => { target.src = adaptDrawing(image, true).toDataURL(); }).catch(() => { target.src = src; });
}

const SHARP = 2;
const finished = new Map<string, HTMLCanvasElement>();

/**
 * What a tag has drawn and pinned, in one picture cut to what is really there:
 * a word in a corner is shown as a word, not as a big empty board.
 */
export async function tagPicture(key: string, sketch: string | undefined, images: BadgeImage[], light: boolean): Promise<HTMLCanvasElement | null> {
	const id = `${key}|${light}|${sketch?.length ?? 0}|${sketch?.slice(-24) ?? ""}|${images.map(i => `${i.id}:${i.x | 0},${i.y | 0},${i.w | 0}`).join()}`;
	const known = finished.get(id);
	if (known) return known;
	const board = createEl("canvas");
	board.width = TAG_BOARD.w * SHARP;
	board.height = TAG_BOARD.h * SHARP;
	const ctx = board.getContext("2d", { willReadFrequently: true });
	if (!ctx) return null;
	ctx.scale(SHARP, SHARP);
	ctx.imageSmoothingQuality = "high";
	for (const image of images) {
		try { ctx.drawImage(await loadPicture(image.src), image.x, image.y, image.w, image.h); } catch { /* the rest is still worth showing */ }
	}
	if (sketch) {
		try { ctx.drawImage(adaptDrawing(await loadPicture(sketch), light), 0, 0, TAG_BOARD.w, TAG_BOARD.h); } catch { /* idem */ }
	}
	const { data } = ctx.getImageData(0, 0, board.width, board.height);
	let x0 = board.width, y0 = board.height, x1 = -1, y1 = -1;
	for (let y = 0; y < board.height; y += 2) for (let x = 0; x < board.width; x += 2) {
		if (data[(y * board.width + x) * 4 + 3] < 16) continue;
		if (x < x0) x0 = x;
		if (x > x1) x1 = x;
		if (y < y0) y0 = y;
		if (y > y1) y1 = y;
	}
	if (x1 < 0) return null;
	const pad = 6 * SHARP;
	x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
	x1 = Math.min(board.width, x1 + pad); y1 = Math.min(board.height, y1 + pad);
	const cut = createEl("canvas");
	cut.width = x1 - x0;
	cut.height = y1 - y0;
	cut.getContext("2d")?.drawImage(board, x0, y0, cut.width, cut.height, 0, 0, cut.width, cut.height);
	const scale = Math.min(1, 380 / (cut.width / SHARP), 240 / (cut.height / SHARP));
	cut.setCssStyles({ width: `${Math.round(cut.width / SHARP * scale)}px`, height: `${Math.round(cut.height / SHARP * scale)}px` });
	if (finished.size > 40) finished.clear();
	finished.set(id, cut);
	return cut;
}
