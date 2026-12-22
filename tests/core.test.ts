import { arrange } from "../src/arrange";
import { cellNumber, cellText, sortRows, toMarkdownTable } from "../src/table-formulas";
import { daysUntil, grade, isDue } from "../src/review";
import { matchCommands } from "../src/command-palette";
import { buildStarter } from "../src/starters";
import { paperLayers } from "../src/paper";
import { localDay, localStamp } from "../src/local-date";
import { screenshotEquation } from "./ink-screenshot";

test("screenshot reconstruction reads two thirds minus five across scale and stroke direction", () => {
    for (const scale of [0.5, 1, 2]) {
        for (const width of [1, 620 / 526]) {
        for (const reversed of [false, true]) {
            const strokes = screenshotEquation.map(stroke => ({ points: (reversed ? [...stroke.points].reverse() : stroke.points).map(p => ({ x: p.x * scale * width + 37, y: p.y * scale - 90 })) }));
            const result = recognizeInkFormula(strokes);
            assert.equal(result.source.replace(/\s+/g, ""), "\\frac{2}{3}-5");
            assert.equal(result.unknown, 0);
        }
        }
    }
});

test("digit variants do not turn a spiral into a number", () => {
    const points = Array.from({ length: 80 }, (_, i) => ({ x: 100 + Math.cos(i * .3) * i, y: 100 + Math.sin(i * .3) * i }));
    // Whatever it guesses, it must not pass a doodle off as a sure number: it
    // is either flagged as unknown or offered for review.
    const result = recognizeInkFormula([{ points }]);
    const token = result.tokens[0];
    assert.ok(!/^[0-9]$/.test(result.source), `spiral read as ${result.source}`);
    assert.ok(token.unknown || token.confidence < 0.72, `spiral read confidently as ${result.source}`);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { tidyFormulaText } from "../src/formula-text";
import { clipInkToRect, inkHitsPoint } from "../src/ink-region";
import { spliceRuns, styleAcross, styleRange } from "../src/rich-editor";
import { runsToPlain } from "../src/rich-text";
import { formulaTokenPositions } from "../src/formula-candidates";

test("board notation uses the complete math parser and is idempotent", () => {
    for (const input of ["sqrt(1+sqrt(x))", "sum_(i=1)^n i", "int_0^1 x^2 dx", "x² + y₁", "x=1\ny=2", "(a+b)/(c+d)"]) {
        const result = tidyFormulaText(input);
        assert.equal(result, toRenderableLatex(input));
        assert.equal(tidyFormulaText(result), result);
    }
    assert.equal(tidyFormulaText("$$\\sqrt{x}+\\pi$$"), "\\sqrt{x}+\\pi");
    assert.equal(tidyFormulaText("Xx2"), toRenderableLatex("Xx2"), "typed variable names are not OCR guesses");
});

test("region capture clips crossing segments and keeps disconnected pieces apart", () => {
    const rect = { x: 0, y: 0, w: 10, h: 10 };
    assert.deepEqual(clipInkToRect({ width: 3, points: [{ x: -5, y: 5 }, { x: 15, y: 5 }] }, rect), [{ width: 3, points: [{ x: 0, y: 5 }, { x: 10, y: 5 }] }]);
    assert.equal(clipInkToRect({ points: [{ x: -5, y: -5 }, { x: 15, y: -5 }] }, rect).length, 0);
    assert.equal(clipInkToRect({ points: [{ x: 5, y: 5 }] }, rect).length, 1);
    assert.equal(clipInkToRect({ points: [] }, rect).length, 0);
    const parts = clipInkToRect({ points: [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 5, y: 8 }] }, rect);
    assert.equal(parts.length, 2);
});

test("candidate locations skip command names and preserve repeated glyph order", () => {
    const source = "\\frac{a}{a}+r";
    assert.deepEqual(formulaTokenPositions(source, ["a", "a", "+", "r"]), [6, 9, 11, 12]);
    assert.deepEqual(formulaTokenPositions("\\sqrt{x}", ["r", "x"]), [-1, 6]);
    // A recognised command is found as itself, so it can be corrected too.
    assert.deepEqual(formulaTokenPositions("\\alpha+\\beta^{2}", ["\\alpha", "+", "\\beta", "2"]), [0, 6, 7, 14]);
    assert.deepEqual(formulaTokenPositions("\\pi", ["\\p"]), [-1]);
});

test("eraser hits the middle of sparse strokes without erasing nearby ink", () => {
    const stroke = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] };
    assert.equal(inkHitsPoint(stroke, { x: 50, y: 5 }, 14), true);
    assert.equal(inkHitsPoint(stroke, { x: 50, y: 20 }, 14), false);
    assert.equal(inkHitsPoint({ points: [] }, { x: 0, y: 0 }, 14), false);
});
import { toRenderableLatex } from "../src/asciimath";
import { recognizeInkFormula } from "../src/ink-math";
import { forgetInk, inkMemorySize, loadInkMemory, rememberInk } from "../src/ink-memory";
import { runLocalStudyTool } from "../src/local-intelligence";
import { createEmptyDocument, migrateDocument } from "../src/types";
import { hexToRgba, setColorAlpha, toRemoteVideoEmbed } from "../src/tools";
import { setLocale, tr } from "../src/i18n";
import { mergeRuns, notePreview, parseInline, planListToggle, runsFromInline, runsToMarked, stripInlineMarks } from "../src/rich-text";
import { en } from "../src/locales/en";
import { PersistenceManager } from "../src/persistence";
import { conflictOriginal, mergeCollection, mergeDocuments } from "../src/sync";
import { CanvasRenderer } from "../src/renderer";
import { unpackShareArchive } from "../src/share-archive";
import { zipSync, strToU8, strFromU8 } from "fflate";

test("share archives stop at the expanded memory limit before importing files", () => {
	const bytes = zipSync({ "notelens.json": strToU8('{"document":{}}'), "assets/data": new Uint8Array(1000) });
	assert.equal(strFromU8(unpackShareArchive(bytes)["notelens.json"]), '{"document":{}}');
	assert.throws(() => unpackShareArchive(bytes, 100), /memoria/);
});

test("mobile share URLs keep playable IDs, timestamps and private Vimeo hashes", () => {
	assert.match(toRemoteVideoEmbed("Mira esto https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s")!.embedUrl, /start=90/);
	const embedded = toRemoteVideoEmbed("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=12")!;
	assert.match(embedded.originalUrl, /watch\?v=dQw4w9WgXcQ/);
	assert.match(embedded.embedUrl, /start=12/);
	assert.match(toRemoteVideoEmbed("https://vimeo.com/123456789/abcdef0123")!.embedUrl, /\?h=abcdef0123$/);
	assert.match(toRemoteVideoEmbed("https://player.vimeo.com/video/123456789?h=abcdef0123")!.embedUrl, /\?h=abcdef0123$/);
	for (const url of ["https://vm.tiktok.com/ABC123/", "https://vt.tiktok.com/ABC123/", "https://www.instagram.com/share/reel/ABC123/"]) {
		const result = toRemoteVideoEmbed(url)!;
		assert.ok(result);
		assert.equal(result.embedUrl, "", "unresolved share links must not pretend to be players");
		assert.equal(result.originalUrl, url);
	}
});

test("video providers reject lookalike hosts, credentials and unsafe schemes", () => {
	for (const url of ["https://evilyoutube.com/watch?v=dQw4w9WgXcQ", "https://eviltiktok.com/@u/video/123456789", "ftp://youtube.com/watch?v=dQw4w9WgXcQ", "https://user:password@youtube.com/watch?v=dQw4w9WgXcQ", "javascript:alert(1)", "https://example.com/?url=https://youtu.be/dQw4w9WgXcQ"]) {
		assert.equal(toRemoteVideoEmbed(url), null, url);
	}
});

test("canvas resize keeps the bitmap for unchanged or transient zero dimensions and caps high DPR", () => {
	const previous = globalThis.window;
	(globalThis as any).window = { devicePixelRatio: 4 };
	let resets = 0, width = 1, height = 1;
	const canvas = { style: {}, getContext: () => ({}) } as any;
	Object.defineProperties(canvas, {
		width: { get: () => width, set: v => { width = v; resets++; } },
		height: { get: () => height, set: v => { height = v; resets++; } }
	});
	try {
		const renderer = new CanvasRenderer({ createEl: () => canvas } as any);
		renderer.resize(820, 1180);
		assert.ok(width <= 4096 && height <= 4096 && width * height <= 8_000_000);
		const before = resets;
		renderer.resize(820, 1180);
		renderer.resize(0, 0);
		renderer.resize(Number.NaN, 1180);
		assert.equal(resets, before);
		renderer.resize(820, 500);
		assert.ok(resets > before);
	} finally { (globalThis as any).window = previous; }
});

test("failed saves remain pending, retry on flush, and cached history never crosses files", async () => {
	const previous = globalThis.window;
	(globalThis as any).window = globalThis;
	let fail = true, errors = 0;
	const written: string[] = [];
	const app = { vault: { process: async (_file: unknown, fn: (data: string) => string) => {
		if (fail) throw new Error("disk full");
		const text = fn("");
		written.push(text);
		return text;
	} } };
	const manager = new PersistenceManager(app as any, () => ({ path: "a.notelens" }) as any, () => errors++);
	const doc = createEmptyDocument();
	try {
		manager.scheduleSave(doc);
		assert.equal(await manager.flush(doc), false);
		assert.equal(errors, 1);
		assert.equal(manager.currentPayload(), null);
		fail = false;
		assert.equal(await manager.flush(doc), true);
		assert.equal(written.length, 1);
		assert.equal(manager.currentPayload(), JSON.stringify(doc));
		manager.reset();
		assert.equal(manager.currentPayload(), null);
	} finally { manager.reset(); (globalThis as any).window = previous; }
});

test("a failed save is tried again on its own and only complains once", async () => {
	const previous = globalThis.window;
	const waits: { fn: () => void; ms: number }[] = [];
	(globalThis as any).window = { setTimeout: (fn: () => void, ms: number) => waits.push({ fn, ms }), clearTimeout: () => {} };
	let left = 2, errors = 0, disk = "";
	const app = { vault: { process: async (_file: unknown, fn: (data: string) => string) => {
		if (left-- > 0) throw new Error("locked by a sync tool");
		return disk = fn(disk);
	} } };
	const manager = new PersistenceManager(app as any, () => ({ path: "a.notelens" }) as any, () => errors++);
	const doc = createEmptyDocument();
	try {
		manager.scheduleSave(doc);
		for (let i = 0; i < 3; i++) { waits.pop()!.fn(); await new Promise(resolve => setImmediate(resolve)); }
		assert.equal(disk, JSON.stringify(doc));
		assert.equal(errors, 1);
		assert.equal(manager.hasPendingChanges(), false);
		assert.equal(waits.length, 0);
	} finally { (globalThis as any).window = previous; }
});

test("what was read from disk is never handed over as an undo snapshot", () => {
	const manager = new PersistenceManager({} as any, () => null);
	manager.prime(JSON.stringify({ version: 1, texts: [] }));
	assert.equal(manager.currentPayload(), null);
	manager.prime("");
	assert.equal(manager.currentPayload(), null);
	assert.equal(manager.lastWritten(), "");
});

test("a board that arrives in a file opened empty is not overwritten", async () => {
	const previous = globalThis.window;
	(globalThis as any).window = globalThis;
	let disk = '{"version":10,"strokes":["from the tablet"]}';
	const arrived: string[] = [];
	const app = { vault: { process: async (_file: unknown, fn: (data: string) => string) => disk = fn(disk) } };
	const manager = new PersistenceManager(app as any, () => ({ path: "a.notelens" }) as any, undefined, content => arrived.push(content));
	const doc = createEmptyDocument();
	try {
		manager.prime("");
		manager.scheduleSave(doc);
		assert.equal(await manager.flush(doc), false);
		assert.deepEqual(arrived, [disk]);
		assert.match(disk, /from the tablet/);
	} finally { manager.reset(); (globalThis as any).window = previous; }
});

test("file names carry the day of the wall clock, not the one in UTC", () => {
	const late = new Date(2026, 11, 22, 0, 30, 5);
	assert.equal(localDay(late), "2026-12-22");
	assert.equal(localStamp(late), "2026-12-22T00-30-05");
});

test("document migration keeps editable content and normalizes legacy paper", () => {
	const migrated = migrateDocument({
		version: 1,
		background: "margin",
		marginEnabled: false,
		viewTransform: { x: 12, y: -8, scale: 12 },
		shapes: [{ id: "shape", kind: "rectangle", x: 1, y: 2, w: 80, h: 40, color: "#ffffff", width: 3, fill: "#ff0000", fillOpacity: 0.35 }],
		texts: [{ id: "text", x: 10, y: 20, text: "Apunte", fontSize: 20, color: "#ffffff" }]
	});
	assert.equal(migrated.version, 10);
	assert.equal(migrated.background, "lines");
	assert.equal(migrated.marginEnabled, true);
	assert.equal(migrated.viewTransform.scale, 4);
	assert.equal(migrated.shapes[0]?.fillOpacity, 0.35);
	assert.equal(migrated.texts[0]?.text, "Apunte");
	assert.equal(createEmptyDocument().pages.length, 1);
});

test("remote video links are normalized to safe provider embeds", () => {
	const cases: Array<[string, string]> = [
		["https://youtu.be/dQw4w9WgXcQ", "youtube"],
		["https://www.youtube.com/shorts/dQw4w9WgXcQ", "youtube"],
		["https://www.tiktok.com/@user/video/7123456789012345678", "tiktok"],
		["https://www.instagram.com/reel/ABC_def12/", "instagram"],
		["https://x.com/user/status/1234567890123456789", "x"],
		["https://vimeo.com/123456789", "vimeo"]
	];
	for (const [url, provider] of cases) {
		const embed = toRemoteVideoEmbed(url);
		assert.equal(embed?.provider, provider);
		assert.match(embed?.embedUrl ?? "", /^https:\/\//);
	}
	assert.equal(toRemoteVideoEmbed("https://example.com/video/123"), null);
});

test("inline marks style a fragment and survive a round trip", () => {
	const runs = parseInline("normal **negrita** y ==resaltado==");
	assert.deepEqual(runs.map(r => r.text), ["normal ", "negrita", " y ", "resaltado"]);
	assert.equal(runs[1]?.bold, true);
	assert.equal(runs[3]?.mark, true);
	// Marks nest, and an orphan marker is text, not formatting.
	const nested = parseInline("**==clave==**");
	assert.equal(nested.length, 1);
	assert.equal(nested[0]?.bold && nested[0]?.mark, true);
	assert.deepEqual(parseInline("2 * 3 * 4").map(r => r.text), ["2 * 3 * 4"]);
	assert.equal(stripInlineMarks("__hola__ `x` ~~no~~"), "hola x no");
});

test("a box written with marks opens as runs and is stored as marks again", () => {
	const runs = runsFromInline("La __entropia__ mide el **desorden**", "#fde68a");
	assert.deepEqual(runs.map(r => r.text), ["La ", "entropia", " mide el ", "desorden"]);
	assert.equal(runs[1]?.underline, true);
	assert.equal(runs[3]?.bold, true);
	assert.equal(runsToMarked(runs), "La __entropia__ mide el **desorden**");
	// A highlighted fragment keeps its own tint, which marks alone cannot say.
	assert.equal(runsFromInline("==clave==", "#bfdbfe")[0]?.mark, "#bfdbfe");
	// Blanks stay outside the marks, and neighbours that look alike become one run.
	assert.equal(runsToMarked([{ text: "hola ", bold: true }]), "**hola** ");
	assert.deepEqual(mergeRuns([{ text: "a", bold: true }, { text: "b", bold: true }, { text: "" }]), [{ text: "ab", bold: true }]);
});

test("a list prefix goes in and out line by line, keeping what is around it", () => {
	const text = "Primero\nSegundo\nTercero";
	// Nothing selected works on the whole box, and the numbers are counted as they go in.
	const put = planListToggle(text, 0, 0, "number");
	assert.deepEqual(put.map(e => e.text), ["1. ", "2. ", "3. "]);
	assert.deepEqual(put.map(e => e.from), [0, 8, 16]);
	// The same call on a bulleted box takes the bullets off instead.
	const bulleted = "• Primero\n• Segundo";
	const removed = planListToggle(bulleted, 0, 0, "bullet");
	assert.deepEqual(removed.map(e => [e.from, e.to, e.text]), [[0, 2, ""], [10, 12, ""]]);
	// A selection only covers the lines it touches, and blank lines are left alone.
	assert.equal(planListToggle("Uno\n\nDos", 0, 3, "dash").length, 1);
});

test("the preview of a note shows its words, not its machinery", () => {
	const note = [
		"---", "tags: [clase]", "---",
		"```js", "const suma = (a, b) => a + b;", "```",
		"<div class=\"callout\">",
		"# La entropía",
		"Mide el **desorden** de un sistema.",
		"- Repasar [[Induccion|la induccion]] y ![[diagrama.png]]",
		"| a | b |", "| --- | --- |"
	].join("\n");
	assert.equal(notePreview(note), "La entropía\nMide el desorden de un sistema.\nRepasar la induccion y");
	assert.equal(notePreview("uno\ndos\ntres", 2), "uno\ndos");
});

test("color alpha helpers preserve the selected transparency", () => {
	assert.equal(hexToRgba("#336699", 0.4), "rgba(51, 102, 153, 0.4)");
	assert.equal(setColorAlpha("rgb(1, 2, 3)", 0.25), "rgba(1, 2, 3, 0.25)");
	assert.equal(setColorAlpha("rgba(1, 2, 3, 0.9)", 0), "rgba(1, 2, 3, 0)");
});

test("local study actions and easy math work without a model", () => {
	const notes = "La fotosíntesis convierte energía luminosa en energía química. La clorofila absorbe la luz. Tarea: repasar la fase luminosa.";
	const summary = runLocalStudyTool("summary", notes);
	const tasks = runLocalStudyTool("tasks", notes);
	assert.ok(summary.content.includes("fotosíntesis"));
	assert.ok(tasks.content.includes("[ ]"));
	const latex = toRenderableLatex("x^2/2 + sqrt(x)");
	assert.match(latex, /\\frac|\\sqrt/);
});

test("vector ink recognizes a plus sign", () => {
	const line = (x1: number, y1: number, x2: number, y2: number) => ({
		points: Array.from({ length: 9 }, (_, index) => ({
			x: x1 + (x2 - x1) * index / 8,
			y: y1 + (y2 - y1) * index / 8
		}))
	});
	const result = recognizeInkFormula([line(10, 25, 50, 25), line(30, 5, 30, 45)]);
	assert.equal(result.source, "+");
	assert.ok(result.confidence > 0.5);
});

test("the English catalogue keeps every placeholder its message needs", () => {
	const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
	const broken: string[] = [];
	for (const [spanish, english] of Object.entries(en)) {
		if (!english.trim()) broken.push(`vacío: ${spanish}`);
		const wanted = placeholders(spanish).join(",");
		const got = placeholders(english).join(",");
		// A translation that drops {p0} silently prints a message with a hole in it.
		if (wanted !== got) broken.push(`${spanish} → ${english} (${wanted} ≠ ${got})`);
	}
	assert.deepEqual(broken, []);
	assert.ok(Object.keys(en).length > 400, "the catalogue should cover the interface");
});

test("the quick tags say nothing in Spanish to an English reader", () => {
	setLocale("en");
	// Everything the five tags print: their names, the wording of a task's steps
	// and the empty states of the summary pane.
	for (const spanish of [
		"Importante", "Duda", "Idea clave", "Tarea", "Nota flotante",
		"Escribe lo que quieras recordar…", "Vaciar el dibujo", "Buscar etiquetas…",
		"Paso", "Paso a mano", "paso a mano", "Paso escrito a mano", "Marcar paso {p0}",
		"hecho", "pendiente", "Duda pendiente", "Duda resuelta", "Tarea hecha",
		"Junto a: «{p0}»", "{p0} · Siguiente: {p1}", "No hay tareas ni dudas pendientes.",
		"Nada que mostrar con estos filtros.",
		"Dibuja aquí, o pega y suelta una imagen"
	]) {
		assert.notEqual(tr(spanish), spanish, `sin traducir: ${spanish}`);
	}
	// The tag files must not ask for a message the catalogue cannot answer;
	// a key made only of placeholders and punctuation reads the same either way.
	const untranslated: string[] = [];
	let checked = 0;
	for (const file of ["src/view.ts", "src/hover-note.ts", "src/ui.ts", "src/pdf-export.ts"]) {
		const source = fs.readFileSync(file, "utf8");
		for (const match of source.matchAll(/\btr\(\s*"((?:[^"\\]|\\.)*)"/g)) {
			const key = JSON.parse(`"${match[1]}"`) as string;
			if (!/\p{L}/u.test(key.replace(/\{\w+\}/g, ""))) continue;
			checked++;
			if (!(key in en)) untranslated.push(`${file}: ${key}`);
		}
	}
	assert.deepEqual(untranslated, []);
	// A scan that stops matching would pass silently; these files ask for hundreds.
	assert.ok(checked > 300, `only ${checked} messages scanned`);
	setLocale("es");
});

test("translation falls back to Spanish and fills placeholders", () => {
	setLocale("es");
	assert.equal(tr("Insertar tabla"), "Insertar tabla");
	assert.equal(tr("Paso {p0}", { p0: 3 }), "Paso 3");
	setLocale("en");
	assert.equal(tr("Insertar tabla"), "Insert table");
	assert.equal(tr("Paso {p0}", { p0: 3 }), "Step 3");
	// A message the catalogue does not carry must read as Spanish, never as a key.
	assert.equal(tr("Mensaje que no existe en el catálogo"), "Mensaje que no existe en el catálogo");
	setLocale("es");
});

test("a radical owns what is written under it", () => {
	const poly = (pts: [number, number][], steps = 6) => {
		const points: { x: number; y: number }[] = [];
		for (let i = 0; i < pts.length - 1; i++) {
			const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
			for (let s = 0; s <= steps; s++) points.push({ x: x1 + (x2 - x1) * s / steps, y: y1 + (y2 - y1) * s / steps });
		}
		return { points };
	};
	const line = (x1: number, y1: number, x2: number, y2: number) => poly([[x1, y1], [x2, y2]], 8);
	const radical = poly([[10, 30], [17, 48], [26, 6], [78, 6]]);

	// A plus sign under the vinculum: hard geometry reads both without a canvas.
	const inside = recognizeInkFormula([radical, line(36, 26, 60, 26), line(48, 14, 48, 38)]);
	assert.equal(inside.source, "\\sqrt{+}");
	assert.ok(inside.confidence > 0.5);

	// On its own it stays a symbol: an empty root would be worse.
	assert.equal(recognizeInkFormula([radical]).source, "\\sqrt{}");
});

test("two marks on the same line are not one glyph", () => {
	const line = (x1: number, y1: number, x2: number, y2: number) => ({
		points: Array.from({ length: 9 }, (_, index) => ({
			x: x1 + (x2 - x1) * index / 8,
			y: y1 + (y2 - y1) * index / 8
		}))
	});
	// Collinear segments make every cross product zero, so the classic sign test
	// called them crossing however far apart they were, merging the limits of an
	// integral into a single glyph.
	const apart = recognizeInkFormula([line(44, -14, 44, -2), line(44, 56, 44, 70)]);
	assert.equal(apart.tokens.length, 2);
});

/** A smooth line through control points, the way the bench draws its corpus. */
function penPath(controls: [number, number][], perSegment = 6): { x: number; y: number }[] {
	if (controls.length < 3) {
		return controls.flatMap(([x, y], index) => index === controls.length - 1 ? [{ x, y }] :
			Array.from({ length: 8 }, (_, s) => ({
				x: x + (controls[index + 1][0] - x) * s / 8,
				y: y + (controls[index + 1][1] - y) * s / 8
			})));
	}
	const pts = [controls[0], ...controls, controls[controls.length - 1]];
	const out: { x: number; y: number }[] = [];
	for (let i = 1; i < pts.length - 2; i++) {
		const [p0, p1, p2, p3] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]];
		for (let s = 0; s < perSegment; s++) {
			const t = s / perSegment, t2 = t * t, t3 = t2 * t;
			out.push({
				x: 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
				y: 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
			});
		}
	}
	out.push({ x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] });
	return out;
}

test("vector ink reads ordinary handwriting, not printed shapes", () => {
	// Comparing ink with font glyphs read every round shape as "b"; these are
	// the symbols that failed then, drawn the way a hand draws them.
	const cases: [string, [number, number][][]][] = [
		["3", [[[16, 10], [38, 4], [52, 16], [38, 30], [28, 32], [42, 34], [56, 48], [40, 64], [16, 60]]]],
		["5", [[[52, 8], [20, 8]], [[20, 8], [18, 32]], [[18, 32], [40, 28], [54, 42], [42, 62], [18, 58]]]],
		["9", [[[48, 20], [36, 8], [24, 18], [32, 32], [46, 28], [48, 16], [46, 40], [38, 64]]]],
		["c", [[[48, 30], [34, 24], [22, 34], [22, 50], [34, 62], [48, 56]]]],
		["7", [[[12, 8], [56, 8]], [[56, 8], [26, 64]]]]
	];
	for (const [expected, strokes] of cases) {
		const result = recognizeInkFormula(strokes.map(points => ({ points: penPath(points) })));
		assert.equal(result.source, expected, `handwritten ${expected} read as ${result.source}`);
	}
});

test("a six is not an integral, and a bracket is not a two", () => {
	// Both were claimed by geometry rules that were too eager: an integral
	// descends the whole way and a two lands on a base.
	const six = recognizeInkFormula([{ points: penPath([[48, 6], [30, 20], [22, 38], [24, 54], [38, 62], [50, 52], [44, 38], [28, 38], [22, 46]]) }]);
	assert.equal(six.source, "6");
	const bracket = recognizeInkFormula([{ points: penPath([[42, 8], [28, 24], [26, 40], [40, 62]]) }]);
	assert.equal(bracket.source, "(");
});

test("strokes that meet at a corner are one symbol", () => {
	// A seven came out as "-" then "/", and a flagged one as "x", because any
	// touch counted as a crossing and no touch counted as a join.
	const seven = recognizeInkFormula([
		{ points: penPath([[12, 8], [56, 8]]) },
		{ points: penPath([[56, 8], [26, 64]]) }
	]);
	assert.equal(seven.source, "7");
	const one = recognizeInkFormula([
		{ points: penPath([[18, 16], [32, 6]]) },
		{ points: penPath([[32, 6], [32, 64]]) }
	]);
	assert.equal(one.source, "1");
	const tee = recognizeInkFormula([
		{ points: penPath([[32, 6], [32, 62]]) },
		{ points: penPath([[16, 24], [48, 24]]) }
	]);
	assert.equal(tee.source, "t");
});

test("styling a stretch splits the runs it lands in and merges what matches", () => {
	const runs = [{ text: "hola " }, { text: "mundo", italic: true }];
	// bold from the middle of the first run into the middle of the second
	const bolded = styleRange(runs, 2, 8, run => ({ ...run, bold: true }));
	assert.equal(runsToPlain(bolded), "hola mundo");
	assert.deepEqual(bolded.map(r => [r.text, !!r.bold, !!r.italic]), [
		["ho", false, false],
		["la ", true, false],
		["mun", true, true],
		["do", false, true]
	]);
});

test("text put into a box wears the style it is typed after", () => {
	const runs = [{ text: "uno ", bold: true }, { text: "dos" }];
	const typed = spliceRuns(runs, 4, 4, "y ");
	assert.equal(runsToPlain(typed), "uno y dos");
	assert.equal(typed.find(r => r.text.includes("y"))?.bold, true);
	// deleting across a boundary keeps what is left of both sides
	const cut = spliceRuns(runs, 2, 6, "");
	assert.equal(runsToPlain(cut), "uns");
	assert.deepEqual(cut.map(r => [r.text, !!r.bold]), [["un", true], ["s", false]]);
});

test("a toolbar reads the style a selection agrees on, and nothing where it differs", () => {
	const runs = [{ text: "aa", bold: true, mark: "#ff0" }, { text: "bb", bold: true }, { text: "cc" }];
	assert.equal(styleAcross(runs, 0, 4).bold, true);
	assert.equal(styleAcross(runs, 0, 4).mark, undefined, "only one half is highlighted");
	assert.equal(styleAcross(runs, 0, 2).mark, "#ff0");
	assert.equal(styleAcross(runs, 0, 6).bold, undefined, "the last run is not bold");
	// A caret carries on with the run it sits at the end of.
	assert.equal(styleAcross(runs, 2, 2).bold, true);
	assert.equal(styleAcross(runs, 6, 6).bold, undefined);
});

test("a three-way merge keeps each device's additions, honours deletions and lets an edit beat a deletion", () => {
	const item = (id: string, v = 1) => ({ id, v });
	const base = [item("a"), item("b"), item("c"), item("d")];
	const local = [item("a"), item("b", 2), item("d"), item("x")];          // edited b, deleted c, added x
	const remote = [item("a", 3), item("b"), item("c", 5), item("y"), item("d")]; // edited a, edited c, added y before d
	const merged = mergeCollection(base, local, remote);
	assert.deepEqual(merged.map(i => `${i.id}${i.v}`), ["a3", "b2", "c5", "y1", "d1", "x1"]);
	// Without an ancestor it is a union where the local version wins.
	const union = mergeCollection(undefined, [item("a", 1), item("b")], [item("a", 9), item("c")]);
	assert.deepEqual(union.map(i => `${i.id}${i.v}`), ["a1", "c1", "b1"]);
	// A remote deletion of an untouched element goes through; a local one too.
	assert.deepEqual(mergeCollection(base, base, [item("a")]).map(i => i.id), ["a"]);
	assert.deepEqual(mergeCollection(base, [item("a")], base).map(i => i.id), ["a"]);
});

test("document merge reconciles every collection and keeps a valid active page", () => {
	const local = createEmptyDocument();
	const remote = JSON.parse(JSON.stringify(local)) as typeof local;
	local.strokes.push({ id: "s1", pageId: "page_1", type: "pen", color: "#fff", width: 2, points: [{ x: 0, y: 0, pressure: 1 }] } as any);
	remote.strokes.push({ id: "s2", pageId: "page_1", type: "pen", color: "#000", width: 2, points: [{ x: 1, y: 1, pressure: 1 }] } as any);
	remote.pages.push({ ...remote.pages[0], id: "page_2", title: "Dos" });
	local.activePageId = "gone";
	const merged = mergeDocuments(createEmptyDocument(), local, remote);
	assert.deepEqual(merged.strokes.map(s => s.id), ["s1", "s2"]);
	assert.deepEqual(merged.pages.map(p => p.id), ["page_1", "page_2"]);
	assert.equal(merged.activePageId, "page_1");
});

test("conflict copies from sync tools point back at their board", () => {
	assert.equal(conflictOriginal("Apuntes/Física.sync-conflict-20260913-101010-ABCDEFG.notelens"), "Apuntes/Física.notelens");
	assert.equal(conflictOriginal("Física (conflicted copy 2026-09-13).notelens"), "Física.notelens");
	assert.equal(conflictOriginal("Física (Copia en conflicto de Portátil 2026-09-13).notelens"), "Física.notelens");
	assert.equal(conflictOriginal("Física (conflicto 2026-09-13 10-10-10).notelens"), "Física.notelens");
	assert.equal(conflictOriginal("Física.notelens"), null);
	assert.equal(conflictOriginal("Física (2).notelens"), null);
	assert.equal(conflictOriginal("sin-extension"), null);
});

test("a save never overwrites a version of the file this device did not write", async () => {
	const previous = globalThis.window;
	(globalThis as any).window = globalThis;
	let disk = "";
	const external: string[] = [];
	const app = { vault: { process: async (_file: unknown, fn: (data: string) => string) => { disk = fn(disk); return disk; } } };
	const manager = new PersistenceManager(app as any, () => ({ path: "a.notelens" }) as any, () => {}, content => external.push(content));
	const doc = createEmptyDocument();
	try {
		manager.prime(JSON.stringify(doc));
		disk = JSON.stringify(doc);
		doc.strokes.push({ id: "mine" } as any);
		manager.scheduleSave(doc);
		assert.equal(await manager.flush(doc), true);
		assert.equal(disk, JSON.stringify(doc));
		// Another device lands between two saves: the file keeps its version and the owner is told.
		disk = "{\"version\":10,\"pages\":[],\"strokes\":[{\"id\":\"theirs\"}]}";
		doc.strokes.push({ id: "mine-2" } as any);
		manager.scheduleSave(doc);
		assert.equal(await manager.flush(doc), false);
		assert.equal(external.length, 1);
		assert.ok(disk.includes("theirs") && !disk.includes("mine-2"));
		// Once the owner has taken the external version in, the next save goes through.
		manager.prime(disk);
		assert.equal(await manager.flush(doc), true);
		assert.ok(disk.includes("mine-2"));
	} finally { manager.reset(); (globalThis as any).window = previous; }
});

test("the recogniser learns a hand from its corrections, and forgets on request", () => {
	loadInkMemory([], () => { /* nothing to persist in a test */ });
	// An odd way of writing: a loop with a tail, which the network reads as
	// something else entirely.
	const odd = (dx: number, wobble: number) => [{
		points: Array.from({ length: 40 }, (_, i) => {
			const t = i / 39 * Math.PI * 2.4;
			return { x: 50 + dx + Math.cos(t) * 20 + i * 0.8, y: 50 + Math.sin(t) * 12 + Math.sin(i) * wobble };
		})
	}];
	const before = recognizeInkFormula(odd(0, 0)).source;
	assert.notEqual(before, "k");
	rememberInk(odd(0, 0).map(s => s.points), "k");
	assert.equal(inkMemorySize(), 1);
	assert.equal(recognizeInkFormula(odd(0, 0)).source, "k");
	assert.equal(recognizeInkFormula(odd(30, 0.6)).source, "k", "a second drawing of the same shape is recognised too");
	forgetInk();
	assert.equal(recognizeInkFormula(odd(0, 0)).source, before);
});

import { foldForSearch, inkRuns, inkTextMatches } from "../src/ink-search";

test("handwriting search forgives accents, case and one misread letter", () => {
	assert.equal(foldForSearch("Energía, total."), "energia total");
	assert.ok(inkTextMatches("la energia total", "Energía"));
	assert.ok(inkTextMatches("velocldad media", "velocidad"));
	assert.ok(!inkTextMatches("velocldad media", "vxlxcxdud"));
	// Short words must match exactly: one letter off is another word.
	assert.ok(!inkTextMatches("sal", "sol"));
});

test("ink runs are lines: words side by side join, the line below stays apart", () => {
	const stroke = (id: string, x: number, y: number) => ({ id, type: "pen" as const, color: "#000", width: 2, points: [{ x, y, p: 0.5 }, { x: x + 20, y: y + 30, p: 0.5 }] });
	const runs = inkRuns([stroke("a", 0, 0), stroke("b", 30, 2), stroke("c", 80, 0), stroke("d", 0, 60), stroke("e", 400, 0)]);
	const keys = runs.map(r => r.key).sort();
	assert.deepEqual(keys, ["a|b|c", "d", "e"]);
});

import { recognizeShape } from "../src/ink-shape";
import { DEFAULT_CHART, parseChartData } from "../src/charts";

test("chart defaults leave scatter bounds open and parseChartData handles headers and decimal commas", () => {
	assert.equal(DEFAULT_CHART.xMin, undefined);
	assert.equal(DEFAULT_CHART.xMax, undefined);
	const parsed = parseChartData("Mes; Ventas; Gastos\nEnero; 12,5; 8\nFebrero; 15; 9.5");
	assert.deepEqual(parsed.labels, ["Enero", "Febrero"]);
	assert.deepEqual(parsed.series, [
		{ name: "Ventas", values: [12.5, 15] },
		{ name: "Gastos", values: [8, 9.5] }
	]);
});

test("ink to shape reads hand-drawn shapes and leaves other ink alone", () => {
	let seed = 3;
	const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 3;
	const polyline = (corners: [number, number][], closed = true, per = 20) => {
		const ring = closed ? [...corners, corners[0]] : corners;
		const out: { x: number; y: number }[] = [];
		for (let i = 0; i < ring.length - 1; i++) for (let k = 0; k < per; k++) {
			const t = k / per;
			out.push({ x: ring[i][0] + (ring[i + 1][0] - ring[i][0]) * t + jitter(), y: ring[i][1] + (ring[i + 1][1] - ring[i][1]) * t + jitter() });
		}
		out.push({ x: ring[ring.length - 1][0] + jitter(), y: ring[ring.length - 1][1] + jitter() });
		return out;
	};
	const oval = (rx: number, ry: number, turn = 0) => Array.from({ length: 80 }, (_, i) => {
		const t = i / 79 * Math.PI * 2 * 1.02;
		const x = Math.cos(t) * rx, y = Math.sin(t) * ry;
		return { x: 200 + x * Math.cos(turn) - y * Math.sin(turn) + jitter(), y: 200 + x * Math.sin(turn) + y * Math.cos(turn) + jitter() };
	});
	assert.equal(recognizeShape(oval(80, 80))?.kind, "ellipse");
	const tilted = recognizeShape(oval(120, 50, 0.6));
	assert.equal(tilted?.kind, "ellipse");
	assert.ok(Math.abs((tilted?.rotation ?? 0) - 34) < 6, `rotación ${tilted?.rotation}`);
	assert.equal(recognizeShape(polyline([[0, 0], [200, 0], [200, 120], [0, 120]]))?.kind, "rectangle");
	const leaning = recognizeShape(polyline([[100, 0], [273, 100], [213, 204], [40, 104]]));
	assert.equal(leaning?.kind, "rectangle");
	assert.ok(Math.abs((leaning?.rotation ?? 0) - 30) < 5, `rotación ${leaning?.rotation}`);
	assert.equal(recognizeShape(polyline([[100, 0], [200, 160], [0, 160]]))?.kind, "triangle");
	assert.equal(recognizeShape(polyline([[100, 0], [200, 100], [100, 200], [0, 100]]))?.kind, "diamond");
	assert.equal(recognizeShape(polyline([[0, 0], [300, 40]], false))?.kind, "line");
	assert.equal(recognizeShape(polyline([[0, 0], [300, 0], [270, -25], [300, 0], [270, 25]], false))?.kind, "arrow");
	// A 2, an S and a spiral are writing, not shapes.
	assert.equal(recognizeShape(polyline([[0, 20], [30, 0], [60, 20], [0, 100], [70, 100]], false)), null);
	const s = Array.from({ length: 60 }, (_, i) => { const t = i / 59; return { x: 40 * Math.sin(t * Math.PI * 2), y: t * 120 }; });
	assert.equal(recognizeShape(s), null);
	const spiral = Array.from({ length: 120 }, (_, i) => { const t = i / 119 * Math.PI * 6; return { x: Math.cos(t) * t * 8, y: Math.sin(t) * t * 8 }; });
	assert.equal(recognizeShape(spiral), null);
});

test("everything a board holds comes back from disk as it was", () => {
	const doc = createEmptyDocument();
	const pageId = doc.activePageId;
	doc.background = doc.pages[0].background = "cornell";
	doc.texts.push({ id: "t", pageId, x: 1, y: 2, w: 200, h: 40, text: "Respuesta", fontSize: 20, color: "#111827", cover: true, study: { level: 3, due: 1_800_000_000_000 } });
	doc.tables.push({ id: "tab", pageId, x: 0, y: 0, w: 500, h: 900, rows: 38, cols: 22, cells: Array.from({ length: 38 }, (_, r) => Array.from({ length: 22 }, (_, c) => `${r}.${c}`)), header: true, color: "violet", striped: false });
	const back = migrateDocument(JSON.parse(JSON.stringify(doc)));
	assert.equal(back.texts[0].cover, true);
	assert.deepEqual(back.texts[0].study, { level: 3, due: 1_800_000_000_000 });
	assert.equal(back.tables[0].color, "violet");
	assert.equal(back.tables[0].striped, false);
	assert.equal(back.tables[0].cells[37][21], "37.21");
	assert.equal(back.background, "cornell");
	assert.equal(back.pages[0].background, "cornell");
});

test("cells work things out: totals, ranges, references and loops", () => {
	const cells = [["Mes", "Gasto", "IVA"], ["Ene", "1.200,50", "=B2*0,21".replace(",", ".")], ["Feb", "300 €", "=B3*0.21"], ["Total", "=suma", "=suma(C2:C3)"], ["Media", "=media(B2:B3)", "=C5"]];
	assert.equal(cellNumber("1.200,50"), 1200.5);
	assert.equal(cellNumber("1,200.50"), 1200.5);
	assert.equal(cellNumber("hola"), null);
	assert.equal(cellText(cells, 3, 1), "1500,5");
	assert.equal(cellText(cells, 1, 2), "252,105");
	assert.equal(cellText(cells, 3, 2), "315,105");
	assert.equal(cellText(cells, 4, 1), "750,25");
	assert.equal(cellText(cells, 4, 2), "—");
	assert.equal(cellText(cells, 0, 0), "Mes");
	assert.match(toMarkdownTable(cells), /^\| Mes \| Gasto \| IVA \|\n\| --- \| --- \| --- \|\n/);
});

test("rows sort by size when they are numbers and by the alphabet when they are not", () => {
	const cells = [["10"], ["9"], [""], ["100"]];
	assert.deepEqual(sortRows(cells, [0, 1, 2, 3], 0, false), [1, 0, 3, 2]);
	assert.deepEqual(sortRows(cells, [0, 1, 2, 3], 0, true), [3, 0, 1, 2]);
	assert.deepEqual(sortRows([["Óscar"], ["ana"], ["Zoe"]], [0, 1, 2], 0, false), [1, 0, 2]);
});

test("a card known waits longer each time and one missed comes back today", () => {
	const now = new Date(2026, 11, 22, 23, 30).getTime();
	let state = grade(undefined, true, now);
	assert.equal(daysUntil(state, now), 1);
	// Due from the first hour of the next day, however late it was answered.
	assert.equal(isDue({ study: state }, new Date(2026, 11, 23, 0, 5).getTime()), true);
	assert.equal(isDue({ study: state }, now), false);
	state = grade(state, true, now);
	assert.equal(daysUntil(state, now), 3);
	state = grade(state, false, now);
	assert.equal(state.level, 0);
	assert.equal(isDue({ study: state }, now), true);
	assert.equal(isDue({}, now), true);
});

test("arranging lines things up and spreads them with equal gaps", () => {
	const boxes = [{ id: "a", x: 0, y: 5, w: 10, h: 10 }, { id: "b", x: 100, y: 40, w: 20, h: 10 }, { id: "c", x: 30, y: 90, w: 10, h: 10 }];
	assert.deepEqual(arrange(boxes, "left").map(m => m.dx), [0, -100, -30]);
	assert.deepEqual(arrange(boxes, "bottom").map(m => m.dy), [85, 50, 0]);
	const spread = arrange(boxes, "spread-x");
	const x = (id: string) => boxes.find(b => b.id === id)!.x + spread.find(m => m.id === id)!.dx;
	assert.equal(x("c") - 10, 100 - (x("c") + 10));
	assert.equal(arrange(boxes.slice(0, 1), "left").length, 0);
});

test("actions are found by any of their words, without minding accents", () => {
	const list = [{ label: "Insertar ecuación", group: "Insertar" }, { label: "Exportar a PDF A4", group: "Herramientas" }, { label: "Insertar PDF de la bóveda", group: "Insertar" }];
	assert.equal(matchCommands(list, "ecuacion")[0].label, "Insertar ecuación");
	assert.equal(matchCommands(list, "pdf exp")[0].label, "Exportar a PDF A4");
	assert.equal(matchCommands(list, "zzz").length, 0);
	assert.equal(matchCommands(list, "(").length >= 0, true);
});

test("starters and papers are complete", () => {
	for (const id of ["cornell", "map", "week", "problem"] as const) {
		const built = buildStarter(id, { ink: "#111827", pageId: "p", today: new Date(2026, 11, 27) });
		assert.ok(built.texts.length + built.tables.length + built.shapes.length > 0);
		for (const item of [...built.texts, ...built.tables, ...built.shapes]) assert.equal(item.pageId, "p");
	}
	// A Sunday belongs to the week that is ending, not to the next one.
	const week = buildStarter("week", { ink: "#111827", pageId: "p", today: new Date(2026, 11, 27) }).tables[0];
	assert.match(week.cells[0][1], /21$/);
	assert.match(week.cells[0][7], /27$/);
	for (const kind of ["dots", "grid", "lines", "cornell", "isometric", "music"] as const) assert.ok(paperLayers(kind, "red", "blue", 26, { x: 0, y: 0, scale: 1 }).length);
	assert.equal(paperLayers("blank", "red", "blue", 26, { x: 0, y: 0, scale: 1 }).length, 0);
});
