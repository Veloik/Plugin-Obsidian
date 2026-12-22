/** Lining up and spreading out what is selected, as rectangles and the moves they need. */
export interface Box { id: string; x: number; y: number; w: number; h: number }
export interface Move { id: string; dx: number; dy: number }
export type Arrangement = "left" | "center" | "right" | "top" | "middle" | "bottom" | "spread-x" | "spread-y";

export function arrange(boxes: Box[], how: Arrangement): Move[] {
	if (boxes.length < 2) return [];
	const x0 = Math.min(...boxes.map(b => b.x)), x1 = Math.max(...boxes.map(b => b.x + b.w));
	const y0 = Math.min(...boxes.map(b => b.y)), y1 = Math.max(...boxes.map(b => b.y + b.h));
	if (how === "spread-x" || how === "spread-y") {
		if (boxes.length < 3) return [];
		const flat = how === "spread-x";
		const start = (b: Box) => flat ? b.x : b.y, size = (b: Box) => flat ? b.w : b.h;
		// By their middles, so a wide one and a narrow one keep the order the eye reads.
		const order = [...boxes].sort((a, b) => (start(a) + size(a) / 2) - (start(b) + size(b) / 2));
		const room = (flat ? x1 - x0 : y1 - y0) - order.reduce((sum, b) => sum + size(b), 0);
		const gap = room / (order.length - 1);
		let at = flat ? x0 : y0;
		return order.map(b => {
			const by = at - start(b);
			at += size(b) + gap;
			return { id: b.id, dx: flat ? by : 0, dy: flat ? 0 : by };
		});
	}
	return boxes.map(b => {
		switch (how) {
			case "left": return { id: b.id, dx: x0 - b.x, dy: 0 };
			case "center": return { id: b.id, dx: (x0 + x1) / 2 - (b.x + b.w / 2), dy: 0 };
			case "right": return { id: b.id, dx: x1 - (b.x + b.w), dy: 0 };
			case "top": return { id: b.id, dx: 0, dy: y0 - b.y };
			case "middle": return { id: b.id, dx: 0, dy: (y0 + y1) / 2 - (b.y + b.h / 2) };
			default: return { id: b.id, dx: 0, dy: y1 - (b.y + b.h) };
		}
	});
}
