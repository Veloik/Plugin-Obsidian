import { PenStyle } from "./types";

/**
 * The tools of the pencil case, drawn. Each one stands with its tip up and
 * wears the ink it writes with, so the tray says at a glance which pen is in
 * the hand and in what colour. `--ink` is the only colour that changes.
 */
export type PenArt = PenStyle | "highlighter" | "eraser";

type Part = [tag: "path" | "rect" | "circle" | "line", attrs: Record<string, string | number>];

const INK = "var(--ink, #2f5fd0)";

const ART: Record<PenArt, Part[]> = {
	ballpoint: [
		["path", { d: "M10.5 21h7l1.5 4v31H9V25z", fill: "#c4ccd8" }],
		["path", { d: "M12.6 24h2.8v32h-2.8z", fill: INK }],
		["path", { d: "M9 25h1.8v31H9z", fill: "#eef2f7" }],
		["path", { d: "M17.2 25H19v31h-1.8z", fill: "#98a3b4" }],
		["path", { d: "M10.5 21l2.2-10h2.6l2.2 10z", fill: "#c3c9d3" }],
		["path", { d: "M15 11h.3l2.2 10h-1.4z", fill: "#8f98a7" }],
		["path", { d: "M12.7 11l.8-4.4h1l.8 4.4z", fill: "#e2b45a" }],
		["circle", { cx: 14, cy: 5.8, r: 1.35, fill: INK }]
	],
	pencil: [
		["path", { d: "M8.5 23h11v33h-11z", fill: "#f2b632" }],
		["path", { d: "M8.5 23h3.4v33H8.5z", fill: "#ffd25e" }],
		["path", { d: "M16.2 23h3.3v33h-3.3z", fill: "#cf8f16" }],
		["path", { d: "M8.5 23c1-1.9 2.5-1.9 3.5 0 1-1.9 3-1.9 4 0 1-1.9 2.5-1.9 3.5 0L15.4 9.5h-2.8z", fill: "#ecc99a" }],
		["path", { d: "M12.6 9.5L14 4.2l1.4 5.3c-.8.7-2 .7-2.8 0z", fill: INK }]
	],
	fountain: [
		["path", { d: "M8.5 31h11v25h-11z", fill: "#30343d" }],
		["path", { d: "M8.5 31h2.8v25H8.5z", fill: "#565c69" }],
		["rect", { x: 8.5, y: 34, width: 11, height: 2.6, fill: INK }],
		["path", { d: "M9.8 26h8.4l1.3 5h-11z", fill: "#1f2229" }],
		["path", { d: "M14 4c2.8 6 5.2 11.5 4.6 16.5L17.6 26h-7.2l-1-5.5C8.8 15.5 11.2 10 14 4z", fill: "#e8c064" }],
		["path", { d: "M14 4c2.8 6 5.2 11.5 4.6 16.5L17.6 26H14z", fill: "#c79a37" }],
		["path", { d: "M13.7 4.6h.6V17h-.6z", fill: INK }],
		["circle", { cx: 14, cy: 18, r: 1.5, fill: "#5b4413" }]
	],
	marker: [
		["path", { d: "M7 24h14v32H7z", fill: "#e9ecf1" }],
		["path", { d: "M7 24h3.2v32H7z", fill: "#ffffff" }],
		["path", { d: "M18 24h3v32h-3z", fill: "#bcc3ce" }],
		["rect", { x: 7, y: 32, width: 14, height: 24, fill: INK }],
		["path", { d: "M18 32h3v24h-3z", fill: "#000000", opacity: 0.16 }],
		["path", { d: "M9.5 15h9l2.5 9H7z", fill: "#363b45" }],
		["path", { d: "M10.8 15V8.5c0-1.2 6.4-3.5 6.4-1.8V15z", fill: INK }]
	],
	brush: [
		["path", { d: "M10.2 33h7.6l.9 23H9.3z", fill: "#9a5b34" }],
		["path", { d: "M10.2 33h2.2L11.9 56H9.3z", fill: "#c07a4b" }],
		["path", { d: "M9.7 22h8.6l-.5 11h-7.6z", fill: "#cfd5de" }],
		["path", { d: "M15.6 22h2.7l-.5 11h-2.2z", fill: "#969fae" }],
		["path", { d: "M9.9 25h8.3v1H9.9zM10 29h8v1h-8z", fill: "#7f8897" }],
		["path", { d: "M14.6 3.5c.6 4 4.2 8 4 13.5-.1 2.3-.3 3.6-.3 5H9.7c0-1.4-.5-3-.4-5 .3-5 4.6-8.5 5.3-13.5z", fill: INK }],
		["path", { d: "M11.3 20.5c-.5-4 1-6.5 2.5-9", fill: "none", stroke: "#ffffff", "stroke-width": 1, "stroke-linecap": "round", opacity: 0.4 }]
	],
	highlighter: [
		["path", { d: "M5.5 26h17v30h-17z", fill: INK }],
		["path", { d: "M5.5 26h4v30h-4z", fill: "#ffffff", opacity: 0.38 }],
		["path", { d: "M19 26h3.5v30H19z", fill: "#000000", opacity: 0.14 }],
		["path", { d: "M9 16h10l3.5 10h-17z", fill: "#2f333c" }],
		["path", { d: "M9 16h3l-3 10H5.5z", fill: "#565c69" }],
		["path", { d: "M10.5 16V9.5l7-3.7V16z", fill: INK }]
	],
	eraser: [
		["path", { d: "M6 28h16v28H6z", fill: "#3f6fd8" }],
		["path", { d: "M6 28h4v28H6z", fill: "#6f97ee" }],
		["path", { d: "M18.5 28H22v28h-3.5z", fill: "#2b52ab" }],
		["path", { d: "M6 34h16v3.2H6z", fill: "#ffffff", opacity: 0.9 }],
		["path", { d: "M7 28V14.5C7 11.5 9 10 11.5 10h5c2.5 0 4.5 1.5 4.5 4.5V28z", fill: "#f7a8b5" }],
		["path", { d: "M7 28V14.5C7 11.5 9 10 11.5 10c-1 1-1.3 2.5-1.3 4.5V28z", fill: "#ffd0d8" }]
	]
};

/** Draws a tool into an element, replacing whatever it held. */
export function setPenArt(el: HTMLElement, art: PenArt): void {
	el.empty();
	const svg = el.createSvg("svg", { cls: "notelens-pen-art", attr: { viewBox: "0 0 28 56", "aria-hidden": "true" } });
	for (const [tag, attrs] of ART[art]) svg.createSvg(tag, { attr: attrs });
}
