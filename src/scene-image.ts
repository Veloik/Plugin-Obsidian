import { DocumentPage, OneNoteDocument, Shape, Stroke } from "./types";
import { CanvasRenderer } from "./renderer";
import { SceneBounds, getCanvasContentBounds } from "./pdf-export";
import { isLightColor } from "./tools";
import { paintElement } from "./dom-raster";

/**
 * Pictures of the board: the small ones in the page list, drawn from the data
 * because those pages are not on screen, and the full-size ones that are
 * copied or saved, drawn from what the board is showing.
 */

type PageItems = Pick<OneNoteDocument, "strokes" | "shapes" | "texts" | "tables" | "embeds" | "badges">;

function inkLayer(items: { strokes: Stroke[]; shapes: Shape[] }, area: SceneBounds, scale: number, width: number, height: number, ratio: number): HTMLCanvasElement {
	const holder = createDiv();
	const renderer = new CanvasRenderer(holder);
	renderer.resizeExact(width, height, ratio);
	renderer.renderAll(items.strokes, items.shapes, { x: -area.x * scale, y: -area.y * scale, scale });
	return renderer.canvas;
}

/** A page of the notebook, small: its paper, its ink, and its objects as blocks of the right colour. */
export function drawPageThumbnail(canvas: HTMLCanvasElement, page: DocumentPage, doc: OneNoteDocument, width: number, height: number): void {
	const ratio = Math.min(3, (canvas.ownerDocument.defaultView?.devicePixelRatio || 1) * 1.5);
	canvas.width = Math.round(width * ratio);
	canvas.height = Math.round(height * ratio);
	canvas.setCssStyles({ width: `${width}px`, height: `${height}px` });
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.scale(ratio, ratio);
	ctx.fillStyle = page.backgroundColor;
	ctx.fillRect(0, 0, width, height);

	const own = <T extends { pageId?: string }>(list: T[]): T[] => list.filter(item => (item.pageId ?? doc.pages[0].id) === page.id);
	const items: PageItems = { strokes: own(doc.strokes), shapes: own(doc.shapes), texts: own(doc.texts), tables: own(doc.tables), embeds: own(doc.embeds), badges: own(doc.badges) };
	const dark = !isLightColor(page.backgroundColor);
	const faint = dark ? "rgba(255, 255, 255, 0.2)" : "rgba(20, 24, 34, 0.16)";
	if (!Object.values(items).some(list => list.length)) return;

	const bounds = getCanvasContentBounds({ ...doc, ...items }, { x: 0, y: 0, w: 800, h: 1000 });
	const pad = 8;
	// A page with little on it is not blown up to fill the picture.
	const scale = Math.min((width - pad * 2) / bounds.w, (height - pad * 2) / bounds.h, 0.42);
	const area = {
		x: bounds.x - (width / scale - bounds.w) / 2,
		y: bounds.y - Math.min((height / scale - bounds.h) / 2, pad / scale),
		w: width / scale, h: height / scale
	};
	const at = (x: number, y: number): [number, number] => [(x - area.x) * scale, (y - area.y) * scale];

	for (const embed of items.embeds) {
		const [x, y] = at(embed.x, embed.y);
		ctx.fillStyle = faint;
		ctx.fillRect(x, y, embed.w * scale, (embed.h || 300) * scale);
	}
	for (const table of items.tables) {
		const [x, y] = at(table.x, table.y), w = table.w * scale, h = table.h * scale;
		ctx.fillStyle = faint;
		ctx.fillRect(x, y, w, Math.max(2, h / (table.rows + 1)));
		ctx.strokeStyle = faint;
		ctx.lineWidth = 0.6;
		ctx.strokeRect(x, y, w, h);
		for (let r = 1; r <= table.rows; r++) { const ly = y + h * r / (table.rows + 1); ctx.beginPath(); ctx.moveTo(x, ly); ctx.lineTo(x + w, ly); ctx.stroke(); }
	}
	ctx.drawImage(inkLayer(items, area, scale, width, height, ratio), 0, 0, width, height);
	for (const text of items.texts) {
		const [x, y] = at(text.x, text.y);
		const w = (text.w ?? 240) * scale, h = (text.h ?? text.fontSize * 1.6) * scale;
		if (text.stickyColor || text.variant === "code") {
			ctx.fillStyle = text.stickyColor ?? "#16213c";
			ctx.fillRect(x, y, w, h);
		}
		ctx.fillStyle = text.variant === "code" ? "#a9b8d4" : text.color;
		const size = text.fontSize * scale, line = size * 1.4;
		const words = text.text.replace(/[*=~`$_#]/g, "");
		if (size >= 4) {
			ctx.font = `${text.bold ? "700" : "400"} ${size}px sans-serif`;
			ctx.textBaseline = "top";
			let row = 0;
			for (const paragraph of words.split("\n")) {
				let current = "";
				for (const word of paragraph.split(" ")) {
					const next = current ? `${current} ${word}` : word;
					if (current && ctx.measureText(next).width > w) { ctx.fillText(current, x, y + row++ * line); current = word; } else current = next;
				}
				ctx.fillText(current, x, y + row++ * line);
				if (row > 40) break;
			}
		} else {
			// Too small to read: a bar for each line says there is writing here.
			ctx.globalAlpha = 0.55;
			const letters = Math.max(1, words.length), perLine = Math.max(1, w / Math.max(0.5, size * 0.5));
			const lines = Math.min(Math.ceil(letters / perLine) || 1, Math.max(1, Math.floor(h / Math.max(1.5, line))));
			for (let i = 0; i < lines; i++) ctx.fillRect(x, y + i * line + size * 0.35, i === lines - 1 ? w * Math.min(1, letters / perLine - i) : w, Math.max(0.8, size * 0.4));
			ctx.globalAlpha = 1;
		}
	}
	for (const badge of items.badges) {
		const [x, y] = at(badge.x, badge.y);
		ctx.fillStyle = "#e0a526";
		ctx.beginPath();
		ctx.arc(x + 3, y + 3, 2.4, 0, Math.PI * 2);
		ctx.fill();
	}
}

export interface SceneShot {
	/** What to draw, in board coordinates. */
	area: SceneBounds;
	paper: string;
	strokes: Stroke[];
	shapes: Shape[];
	/** The elements of the objects to draw, as they stand on the board, in order. */
	below: HTMLElement[];
	above: HTMLElement[];
	/** The board's own element, whose corner and zoom say where everything is. */
	origin: { left: number; top: number; x: number; y: number; scale: number };
}

/** A sharp picture of part of the board, with its real colours, or null when it cannot be made. */
export async function captureScene(shot: SceneShot): Promise<Blob | null> {
	const { area, origin } = shot;
	// Sharp enough to print, within what a phone can hold in memory.
	const scale = Math.min(3, 8192 / area.w, 8192 / area.h, Math.sqrt(24_000_000 / (area.w * area.h)));
	const canvas = createEl("canvas");
	canvas.width = Math.max(1, Math.round(area.w * scale));
	canvas.height = Math.max(1, Math.round(area.h * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	ctx.fillStyle = shot.paper;
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	const paintAll = (elements: HTMLElement[]) => {
		for (const el of elements) {
			ctx.save();
			ctx.scale(scale, scale);
			// Screen position of the area's corner: what the layout is measured against.
			paintElement(el, ctx, origin.left + origin.x + area.x * origin.scale, origin.top + origin.y + area.y * origin.scale, origin.scale);
			ctx.restore();
		}
	};
	paintAll(shot.below);
	ctx.drawImage(inkLayer(shot, area, 1, area.w, area.h, scale), 0, 0, canvas.width, canvas.height);
	paintAll(shot.above);
	return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}
