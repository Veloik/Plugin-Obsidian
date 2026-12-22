import { BackgroundPattern, CanvasTable, Shape, TextBox, genId } from "./types";
import { CORNELL } from "./paper";
import { getLocale, tr } from "./i18n";

export type StarterId = "cornell" | "map" | "week" | "problem";
export const STARTERS: { id: StarterId; label: string }[] = [
	{ id: "cornell", label: "Apuntes Cornell" },
	{ id: "map", label: "Mapa mental" },
	{ id: "week", label: "Semana" },
	{ id: "problem", label: "Problema" }
];

export interface BuiltStarter { w: number; h: number; background?: BackgroundPattern; texts: TextBox[]; tables: CanvasTable[]; shapes: Shape[] }

/** What each starting point puts on a blank page, from the corner 0,0. */
export function buildStarter(id: StarterId, look: { ink: string; pageId: string; today: Date }): BuiltStarter {
	const out: BuiltStarter = { w: 900, h: 560, texts: [], tables: [], shapes: [] };
	const text = (x: number, y: number, words: string, extra: Partial<TextBox> = {}): TextBox => {
		const tb: TextBox = { id: genId("text"), pageId: look.pageId, x, y, w: 220, h: 40, text: words, fontSize: 18, color: look.ink, fontFamily: "sans", align: "left", variant: "text", autoWidth: false, ...extra };
		out.texts.push(tb);
		return tb;
	};
	const shape = (kind: Shape["kind"], x: number, y: number, w: number, h: number, color: string, extra: Partial<Shape> = {}) =>
		out.shapes.push({ id: genId("shape"), pageId: look.pageId, kind, x, y, w, h, color, width: 2.5, fillOpacity: 0, ...extra });
	const locale = getLocale();

	if (id === "cornell") {
		out.background = "cornell";
		out.w = 794; out.h = CORNELL.sheet;
		const date = look.today.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
		text(CORNELL.cue + 18, 10, tr("Título del tema"), { fontSize: 28, bold: true, w: 500, h: 48 });
		text(CORNELL.cue + 18, 62, date, { fontSize: 14, w: 300, h: 30 });
		text(14, 62, tr("Preguntas y palabras clave"), { fontSize: 14, bold: true, w: CORNELL.cue - 28, h: 30 });
		text(14, CORNELL.sheet - CORNELL.summary + 10, tr("Resumen en dos frases"), { fontSize: 14, bold: true, w: 300, h: 30 });
	} else if (id === "map") {
		out.w = 900; out.h = 520;
		const colors = ["#3b82f6", "#e5484d", "#30a46c", "#f59e0b"];
		const spots: [number, number][] = [[0, 40], [680, 40], [0, 400], [680, 400]];
		spots.forEach(([x, y], i) => {
			const left = x === 0;
			// From the edge of the idea to the edge of the branch, whichever way the box has to be written.
			shape("line", left ? 331 : 569, 260, left ? -111 : 111, y + 40 - 260, colors[i], { width: 3 });
			shape("rounded-rectangle", x, y, 220, 80, colors[i], { fill: colors[i], fillOpacity: 0.12 });
			text(x + 10, y + 22, tr("Rama {p0}", { p0: i + 1 }), { w: 200, align: "center" });
		});
		shape("ellipse", 330, 200, 240, 120, look.ink, { fill: "#8b8f9a", fillOpacity: 0.14, width: 3 });
		text(350, 240, tr("Idea central"), { w: 200, align: "center", bold: true, fontSize: 20 });
	} else if (id === "week") {
		out.w = 1120; out.h = 470;
		const monday = new Date(look.today);
		monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
		const days = Array.from({ length: 7 }, (_, i) => {
			const day = new Date(monday);
			day.setDate(monday.getDate() + i);
			const name = day.toLocaleDateString(locale, { weekday: "long" });
			return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${day.getDate()}`;
		});
		const rows = [["", ...days], ...[tr("Mañana"), tr("Tarde"), tr("Noche")].map(part => [part, ...days.map(() => "")])];
		out.tables.push({
			id: genId("table"), pageId: look.pageId, x: 0, y: 0, w: 1120, h: 470, rows: 4, cols: 8, cells: rows, header: true, headerColumn: true,
			title: tr("Semana del {p0}", { p0: monday.toLocaleDateString(locale, { day: "numeric", month: "long" }) }), color: "sky",
			colWidths: [90, ...days.map(() => 1030 / 7)]
		});
	} else {
		out.w = 860; out.h = 520;
		const card = (x: number, y: number, w: number, h: number, name: string, color: string) => {
			shape("rounded-rectangle", x, y, w, h, color, { width: 2, fill: color, fillOpacity: 0.06 });
			text(x + 12, y + 8, name, { fontSize: 15, bold: true, w: w - 24, h: 30 });
		};
		card(0, 0, 860, 120, tr("Enunciado"), "#8b8f9a");
		card(0, 140, 270, 380, tr("Datos y fórmulas"), "#3b82f6");
		card(290, 140, 570, 280, tr("Desarrollo"), "#8b8f9a");
		card(290, 440, 570, 80, tr("Resultado"), "#30a46c");
	}
	return out;
}

/** The small drawing that stands for each one. */
export function drawStarter(el: HTMLElement, id: StarterId): void {
	const svg = el.createSvg("svg", { attr: { viewBox: "0 0 72 52", "aria-hidden": "true" } });
	const line = (d: string, cls = "") => svg.createSvg("path", { cls: ["notelens-starter-line", cls].filter(Boolean), attr: { d } });
	const block = (x: number, y: number, w: number, h: number, cls = "", rx = 2) => svg.createSvg("rect", { cls: ["notelens-starter-block", cls].filter(Boolean), attr: { x, y, width: w, height: h, rx } });
	if (id === "cornell") {
		line("M24 4V37M6 37H66", "is-strong");
		line("M30 14H62M30 20H60M30 26H62M30 32H52M10 14H19M10 22H17M11 43H58M11 48H44");
		block(30, 5, 24, 4, "is-ink", 1);
	} else if (id === "map") {
		line("M28 22L16 13M44 22L56 13M28 30L16 39M44 30L56 39", "is-strong");
		block(25, 18, 22, 16, "is-ink", 8);
		block(4, 6, 15, 10, "is-a"); block(53, 6, 15, 10, "is-b"); block(4, 36, 15, 10, "is-c"); block(53, 36, 15, 10, "is-d");
	} else if (id === "week") {
		block(6, 6, 60, 8, "is-a", 2);
		line("M6 14V46H66V14M18 6V46M30 6V46M42 6V46M54 6V46M6 25H66M6 35.5H66");
	} else {
		block(6, 5, 60, 10, "", 2); block(6, 19, 18, 28, "is-a", 2); block(28, 19, 38, 18, "", 2); block(28, 41, 38, 6, "is-c", 2);
	}
}
