import { evaluate, formatNumber } from "./calculator";
import { getLocale } from "./i18n";

/**
 * Cells that work things out: `=suma`, `=media(B2:B6)`, `=B2*C2`. Columns are
 * letters and rows are numbers counted from the top, header included, as in
 * any spreadsheet. A name on its own takes everything above it in its column.
 */
const NAMES: Record<string, "sum" | "avg" | "max" | "min" | "count"> = {
	suma: "sum", sum: "sum", total: "sum",
	media: "avg", promedio: "avg", average: "avg", avg: "avg", mean: "avg",
	max: "max", maximo: "max", min: "min", minimo: "min",
	contar: "count", count: "count"
};

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** A number as people write it in a table: 1.234,5 · 1,234.5 · 12 % · 30 €. */
export function cellNumber(raw: string): number | null {
	let text = raw.replace(/[\s\u00a0€$%]/g, "").replace("−", "-");
	if (!/^[-+]?[\d.,]+$/.test(text) || !/\d/.test(text)) return null;
	const comma = text.lastIndexOf(","), dot = text.lastIndexOf(".");
	if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
	else if (comma >= 0) text = (text.match(/,/g) ?? []).length > 1 ? text.replace(/,/g, "") : text.replace(",", ".");
	else if ((text.match(/\./g) ?? []).length > 1) text = text.replace(/\./g, "");
	const value = Number(text);
	return Number.isFinite(value) ? value : null;
}

export function isFormula(raw: string | undefined): boolean {
	return !!raw && /^\s*=\s*\S/.test(raw);
}

function reduce(kind: string, values: number[]): number {
	switch (kind) {
		case "sum": return values.reduce((a, b) => a + b, 0);
		case "avg": return values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
		case "max": return values.length ? Math.max(...values) : NaN;
		case "min": return values.length ? Math.min(...values) : NaN;
		default: return values.length;
	}
}

/** The value of one cell, or null when it is text or cannot be worked out. */
export function cellValue(cells: string[][], row: number, col: number, trail: string[] = []): number | null {
	const raw = cells[row]?.[col];
	if (raw === undefined) return null;
	if (!isFormula(raw)) return cellNumber(raw);
	const key = `${row}:${col}`;
	if (trail.includes(key)) return null;
	const inside = [...trail, key];
	const at = (ref: string): [number, number] => {
		const match = /^([a-z])(\d{1,2})$/i.exec(ref)!;
		return [Number(match[2]) - 1, match[1].toLowerCase().charCodeAt(0) - 97];
	};
	const numbers = (list: [number, number][]): number[] =>
		list.map(([r, c]) => cellValue(cells, r, c, inside)).filter((v): v is number => v !== null);
	const range = (from: string, to: string): number[] => {
		const [r0, c0] = at(from), [r1, c1] = at(to), list: [number, number][] = [];
		for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) list.push([r, c]);
		return numbers(list);
	};
	let source = plain(raw).replace(/^\s*=\s*/, "").trim();
	try {
		if (NAMES[source.replace(/\(\s*\)$/, "")]) {
			const above: [number, number][] = [];
			for (let r = 0; r < row; r++) above.push([r, col]);
			const value = reduce(NAMES[source.replace(/\(\s*\)$/, "")], numbers(above));
			return Number.isFinite(value) ? value : null;
		}
		source = source.replace(/([a-z]+)\(([^()]*)\)/g, (whole: string, name: string, args: string) => {
			const kind = NAMES[name];
			if (!kind) return whole;
			const values: number[] = [];
			for (const part of args.split(/[;,]/).map(p => p.trim()).filter(Boolean)) {
				const span = /^([a-z]\d{1,2})\s*:\s*([a-z]\d{1,2})$/.exec(part);
				if (span) values.push(...range(span[1], span[2]));
				else if (/^[a-z]\d{1,2}$/.test(part)) values.push(...numbers([at(part)]));
				else { const n = cellNumber(part); if (n !== null) values.push(n); }
			}
			const value = reduce(kind, values);
			if (!Number.isFinite(value)) throw new Error("empty");
			return `(${value})`;
		});
		source = source.replace(/\b([a-z]\d{1,2})\b/g, (ref: string) => {
			const value = cellValue(cells, ...at(ref), inside);
			if (value === null) throw new Error("text");
			return `(${value})`;
		});
		const value = evaluate(source, "deg");
		return Number.isFinite(value) ? value : null;
	} catch {
		return null;
	}
}

/** What a cell shows: its own words, or the result of its formula. */
export function cellText(cells: string[][], row: number, col: number): string {
	const raw = cells[row]?.[col] ?? "";
	if (!isFormula(raw)) return raw;
	const value = cellValue(cells, row, col);
	if (value === null) return "—";
	const text = formatNumber(Math.round(value * 1e4) / 1e4);
	// With the comma a Spanish table is written with.
	return getLocale() === "es" ? text.replace(".", ",") : text;
}

/** The same table with every formula replaced by its result, for charts, exports and copies. */
export function resolvedCells(cells: string[][]): string[][] {
	return cells.map((line, row) => line.map((_, col) => cellText(cells, row, col)));
}

export function toMarkdownTable(cells: string[][]): string {
	const clean = (text: string) => text.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();
	const rows = resolvedCells(cells).map(line => `| ${line.map(clean).join(" | ")} |`);
	if (!rows.length) return "";
	return [rows[0], `|${cells[0].map(() => " --- |").join("")}`, ...rows.slice(1)].join("\n");
}

/** Rows in the order of one column: numbers by size, words by the alphabet, blanks last. */
export function sortRows(rows: string[][], order: number[], col: number, descending: boolean): number[] {
	return [...order].sort((a, b) => {
		const x = cellText(rows, a, col).trim(), y = cellText(rows, b, col).trim();
		if (!x || !y) return x ? -1 : y ? 1 : 0;
		const nx = cellNumber(x), ny = cellNumber(y);
		const by = nx !== null && ny !== null ? nx - ny : x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
		return descending ? -by : by;
	});
}
