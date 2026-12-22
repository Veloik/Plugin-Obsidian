import { BackgroundPattern } from "./types";

/** Every paper the board can wear, in the order it is offered. */
export const PAPERS: { id: BackgroundPattern; label: string; icon: string }[] = [
	{ id: "blank", label: "Liso", icon: "square" },
	{ id: "dots", label: "Puntos", icon: "grip" },
	{ id: "grid", label: "Rejilla", icon: "layout-grid" },
	{ id: "lines", label: "Rayas", icon: "align-justify" },
	{ id: "cornell", label: "Cornell", icon: "panel-left" },
	{ id: "isometric", label: "Isométrico", icon: "box" },
	{ id: "music", label: "Pentagrama", icon: "music" }
];
export const PAPER_IDS = [...PAPERS.map(p => p.id), "margin"] as BackgroundPattern[];

/** Where the cue column of a Cornell page ends and how tall one of its sheets is, in board pixels. */
export const CORNELL = { cue: 250, sheet: 1123, summary: 210 };

export interface PaperLayer { image: string; size: string; position: string; repeat: string }

/** The background of the board for a paper, already placed under the camera. */
export function paperLayers(kind: BackgroundPattern, line: string, strong: string, cell: number, camera: { x: number; y: number; scale: number }): PaperLayer[] {
	const { x, y, scale } = camera;
	const size = cell * scale;
	const at = `${x}px ${y}px`;
	const horizontal: PaperLayer = { image: `linear-gradient(${line} 1px, transparent 1px)`, size: `100% ${size}px`, position: at, repeat: "repeat" };
	switch (kind) {
		case "dots":
			return [{ image: `radial-gradient(${line} 1px, transparent 1.35px)`, size: `${size}px ${size}px`, position: at, repeat: "repeat" }];
		case "grid":
			return [
				{ ...horizontal, size: `${size}px ${size}px` },
				{ image: `linear-gradient(90deg, ${line} 1px, transparent 1px)`, size: `${size}px ${size}px`, position: at, repeat: "repeat" }
			];
		case "lines":
		case "margin":
			return [horizontal];
		case "cornell": {
			const sheet = CORNELL.sheet * scale;
			return [
				{ image: `linear-gradient(${strong}, ${strong})`, size: "1.5px 100%", position: `${x + CORNELL.cue * scale}px 0`, repeat: "no-repeat" },
				{ image: `linear-gradient(${strong} 1.5px, transparent 1.5px)`, size: `100% ${sheet}px`, position: `0 ${y + (CORNELL.sheet - CORNELL.summary) * scale}px`, repeat: "repeat" },
				horizontal
			];
		}
		case "isometric": {
			const w = size * Math.sqrt(3) * 1.2, h = size * 1.2;
			const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><path d='M0 0L${w} ${h}M0 ${h}L${w} 0M${w / 2} 0V${h}M0 0V${h}' stroke='${line}' stroke-width='1' fill='none'/></svg>`;
			return [{ image: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`, size: `${w}px ${h}px`, position: at, repeat: "repeat" }];
		}
		case "music": {
			// Five lines close together, then the room for the notes above and below.
			const gap = size * 0.45, stave = gap * 11;
			const stops: string[] = [];
			for (let i = 0; i < 5; i++) {
				const from = (gap * (3 + i)).toFixed(2), to = (gap * (3 + i) + 1).toFixed(2);
				stops.push(`transparent ${from}px`, `${strong} ${from}px`, `${strong} ${to}px`, `transparent ${to}px`);
			}
			return [{ image: `linear-gradient(${stops.join(", ")})`, size: `100% ${stave}px`, position: at, repeat: "repeat" }];
		}
		default:
			return [];
	}
}
