// The video of the README, filmed from the real plugin in the harness: one study
// session from a blank page to a board full of notes. Nothing is mocked up; the
// strip under the board says what is going on. There is one film in Spanish and
// one in English, each with the plugin speaking its language.
//
// The page is not recorded live. Every frame moves the pointer, the clock and the
// animations 1/30 s and takes a picture, so the film is smooth on any machine.
//
//   node dev-harness/promo-video.mjs es|en [scene,scene…]
//
// Each scene is a file of its own in dev-harness/video/<language>/; naming some redoes only
// those and joins them all again. Needs ffmpeg on the PATH. The handwriting in
// promo-strokes.json comes from the Hershey script font (Dr. A. V. Hershey, U.S.
// National Bureau of Standards; format by James Hurt, Cognition Inc.).
import puppeteer from "puppeteer-core";
import path from "node:path";
import fs from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const lang = process.argv[2] === "en" ? "en" : "es";
const out = path.join(here, "..", "assets", lang === "en" ? "notelens-promo.mp4" : "notelens-promo-es.mp4");
/** What the film writes on the board, and what the interface calls things in this language. */
const say2 = (es, en) => lang === "en" ? en : es;
const catalogue = Object.fromEntries([...fs.readFileSync(path.join(here, "..", "src", "locales", "en.ts"), "utf8").matchAll(/^\s*"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)"/gm)].map(m => [m[1], m[2]]));
const ui = (spanish) => lang === "en" ? catalogue[spanish] ?? spanish : spanish;
const only = process.argv[3]?.split(",");
/** QUICK=1 takes one picture in twenty into a folder of its own: enough to check a scene before filming it. */
const quick = process.env.QUICK ? 20 : 1;
const parts = path.join(here, "video", quick > 1 ? `${lang}-quick` : lang);
fs.mkdirSync(parts, { recursive: true });
const hand = JSON.parse(fs.readFileSync(path.join(here, "promo-strokes.json"), "utf8"));
const letters = {
	NoteLens: hand.NoteLens, tema: hand[say2("Tema 3", "Unit 3")], Fuerza: hand[say2("Fuerza", "Force")], masa: hand[say2("masa", "mass")],
	examen: hand[say2("examen", "exam")], lunes: hand[say2("lunes", "Monday")], repasar: hand[say2("repasar", "review")]
};
const FPS = 30, STEP = 1000 / FPS, W = 1280, H = 720, STRIP = 84, BOARD = H - STRIP;
const CREAM = "#fff8ed", NIGHT = "#0f141d";
const rest = (ms) => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({
	executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
	headless: true,
	args: ["--allow-file-access-from-files", "--disable-web-security", "--hide-scrollbars", "--autoplay-policy=no-user-gesture-required"],
	defaultViewport: { width: W, height: H, deviceScaleFactor: 1.5 }
});

/** One fresh board with its camera. */
async function studio(name, { paper = CREAM, pattern = "blank", fade = true } = {}) {
	const page = await browser.newPage();
	page.on("pageerror", e => { console.log(`✗ ${name}: ${e.message}`); process.exitCode = 1; });
	await page.evaluateOnNewDocument((language) => {
		try { localStorage.clear(); } catch { /* nothing to forget */ }
		window.__presetPlatform = { isMobile: false, isDesktop: true };
		window.__presetSettings = { showAssistantPet: false, language };
		const real = performance.now.bind(performance);
		performance.now = () => window.__clock ?? real();
	}, lang);
	await page.goto(pathToFileURL(path.join(here, "index.html")).href, { waitUntil: "load" });
	await page.waitForFunction(() => window.__ready);
	await page.evaluate((paper, pattern, strip, title) => {
		const v = window.__view, store = window.__store = {};
		const find = (p) => store[p]?.file ?? null;
		Object.assign(v.app.vault, {
			getFileByPath: find, getAbstractFileByPath: find, getFolderByPath: () => ({}),
			readBinary: async (f) => store[f.path].data.slice(0), modifyBinary: async (f, d) => { store[f.path].data = d; f.stat.mtime++; },
			getResourcePath: (f) => store[f.path]?.url ?? f.path,
			createBinary: async (p, d) => { const file = new window.__TFile(p); file.stat = { mtime: 1, ctime: 1, size: d.byteLength }; store[p] = { file, data: d, url: URL.createObjectURL(new Blob([d], { type: "audio/mpeg" })) }; return file; }
		});
		v.app.fileManager.getAvailablePathForAttachment = async (p) => p;
		const style = document.createElement("style");
		style.textContent = `
		.view-container { bottom: ${strip}px !important; }
		.modal-container { inset: 0 0 ${strip}px !important; } .modal { zoom: 0.84; } .modal.modal.notelens-ink-equation-modal { zoom: 0.8; }
		.notelens-empty-hint, .notice { display: none !important; }
		#strip { position: fixed; left: 0; right: 0; bottom: 0; z-index: 100000; height: ${strip}px; display: flex; flex-direction: column; justify-content: center; padding: 0 34px; background: #12151c; font-family: Inter, "Segoe UI", system-ui, sans-serif; }
		#strip b { color: #ffffff; font-size: 25px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.25; }
		#strip span { color: #9aa6b8; font-size: 15.5px; line-height: 1.35; }
		#pen { position: fixed; z-index: 100001; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%; background: rgba(37, 99, 235, 0.25); box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.85); opacity: 0; pointer-events: none; }
		#pen.down { width: 11px; height: 11px; margin: -5.5px 0 0 -5.5px; background: rgba(37, 99, 235, 0.75); }
		#curtain { position: fixed; inset: 0 0 ${strip}px; z-index: 99999; background: #12151c; pointer-events: none; }`;
		document.head.appendChild(style);
		for (const id of ["strip", "pen", "curtain"]) { const el = document.createElement("div"); el.id = id; document.body.appendChild(el); }
		const pen = document.getElementById("pen");
		document.addEventListener("pointermove", e => { pen.style.left = `${e.clientX}px`; pen.style.top = `${e.clientY}px`; }, true);
		document.addEventListener("pointerdown", () => pen.classList.add("down"), true);
		document.addEventListener("pointerup", () => pen.classList.remove("down"), true);
		v.getBoardTitle = () => title;
		v.setBackgroundColor(paper); v.setBackground(pattern); v.strokeWidth = 3.4; v.handleResize?.();
		v.renderAll(); v.syncToolbar?.(); document.querySelector(".notelens-board-title-name")?.replaceChildren(title);
		// Animations belong to the film's clock, not to the machine's.
		const born = new WeakMap();
		window.__advance = (now) => {
			window.__clock = now;
			for (const a of document.getAnimations()) {
				if (!born.has(a)) { born.set(a, now - 16); a.pause(); }
				const end = a.effect?.getComputedTiming().endTime ?? 0, at = now - born.get(a);
				if (at >= end && Number.isFinite(end)) a.finish(); else a.currentTime = at;
			}
		};
	}, paper, pattern, STRIP, say2("Física", "Physics"));
	await rest(500);

	const file = path.join(parts, `${name}.mp4`), draft = path.join(parts, `${name}.part.mp4`);
	const encoder = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-", "-vf", "format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-r", String(FPS), draft], { stdio: ["pipe", "inherit", "inherit"] });
	const cdp = await page.createCDPSession();
	let clock = 1000, last = null, frames = 0, at = [640, 300], mouseDown = false;
	const put = async (picture) => { if (frames++ % quick || !picture) return; if (!encoder.stdin.write(picture)) await new Promise(r => encoder.stdin.once("drain", r)); };
	const frame = async () => {
		clock += STEP;
		await page.evaluate((now) => new Promise(done => { window.__advance(now); requestAnimationFrame(() => done()); }), clock);
		if (frames % quick) { frames++; return; }
		last = Buffer.from((await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 92, clip: { x: 0, y: 0, width: W, height: H, scale: 1.5 } })).data, "base64");
		await put(last);
	};
	const s = {
		page,
		v: (fn, ...args) => page.evaluate(fn, ...args),
		frame,
		/** Moving time: for whatever is still animating. */
		play: async (ms) => { for (let i = 0; i < Math.round(ms / STEP); i++) await frame(); },
		/** Still time: a few frames for what is settling, and then the same picture. */
		hold: async (ms) => { const n = Math.round(ms / STEP), live = Math.min(n, 9); for (let i = 0; i < live; i++) await frame(); for (let i = live; i < n; i++) { clock += STEP; await put(last); } },
		say: async (title, more) => { await page.evaluate((title, more) => { document.getElementById("strip").innerHTML = `<b>${title}</b><span>${more}</span>`; }, title, more); },
		pen: (on) => page.evaluate((on) => { document.getElementById("pen").style.opacity = on ? 1 : 0; }, on),
		glide: async (x, y, ms = 420) => {
			const n = Math.max(2, Math.round(ms / STEP)), [x0, y0] = at;
			for (let i = 1; i <= n; i++) { const t = i / n, e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; await page.mouse.move(x0 + (x - x0) * e, y0 + (y - y0) * e); await frame(); }
			at = [x, y];
		},
		where: async (selector, text) => {
			const spot = await page.evaluate((selector, text) => {
				const el = [...document.querySelectorAll(selector)].find(e => e.getClientRects().length && (!text || `${e.title}${e.textContent}`.includes(text)));
				if (!el) return null;
				const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];
			}, selector, text);
			if (!spot) { console.log(`✗ ${name}: no encuentro ${selector} ${text ?? ""}`); process.exitCode = 1; return [640, 300]; }
			return spot;
		},
		press: async (selector, text, ms) => { const [x, y] = await s.where(selector, text); await s.glide(x, y, ms); await page.mouse.down(); await frame(); await page.mouse.up(); await rest(40); await s.play(130); },
		drag: async (from, to, ms = 600) => { await s.glide(...from, 350); await page.mouse.down(); await s.glide(...to, ms); await page.mouse.up(); await rest(40); await frame(); },
		/** Writes with the pen, `speed` pixels a frame. */
		write: async (strokes, [ox, oy], k = 1, speed = 26, restAtEnd = 0) => {
			for (const stroke of strokes) {
				const pts = smooth(stroke.map(([x, y]) => [ox + x * k, oy + y * k]));
				const hop = Math.hypot(pts[0][0] - at[0], pts[0][1] - at[1]);
				if (hop > 60) await s.glide(...pts[0], Math.min(300, 60 + hop)); else await page.mouse.move(...pts[0]);
				await page.mouse.down(); mouseDown = true;
				let walked = 0;
				for (let i = 1; i < pts.length; i++) {
					await page.mouse.move(...pts[i]);
					walked += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
					if (walked >= speed || i === pts.length - 1) { walked = 0; await frame(); }
				}
				at = pts[pts.length - 1];
				if (restAtEnd) { await rest(restAtEnd); await s.play(500); }
				await page.mouse.up(); mouseDown = false;
			}
		},
		type: async (text, every = 2) => { for (const c of text) { await page.keyboard.type(c); for (let i = 0; i < every; i++) await frame(); } },
		curtain: async (from, to, n) => { for (let i = 1; i <= n; i++) { await page.evaluate((o) => { document.getElementById("curtain").style.opacity = o; }, from + (to - from) * i / n); await frame(); } },
		end: async () => {
			if (fade) await s.curtain(0, 1, 7);
			encoder.stdin.end();
			const code = await new Promise(r => encoder.on("close", r));
			if (code) throw new Error(`ffmpeg: ${code}`);
			fs.renameSync(draft, file);
			console.log(`${name}: ${(frames / FPS).toFixed(1)} s`);
			await page.close();
		}
	};
	return s;
}

/** Points close together along a Catmull-Rom curve, the way a hand passes through them. */
function smooth(points) {
	if (points.length < 3) { const [a, b] = points; return Array.from({ length: 10 }, (_, i) => [a[0] + (b[0] - a[0]) * i / 9, a[1] + (b[1] - a[1]) * i / 9]); }
	const p = [points[0], ...points, points[points.length - 1]], made = [];
	for (let i = 1; i < p.length - 2; i++) {
		const span = Math.max(1, Math.round(Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) / 5));
		for (let k = 0; k < span; k++) {
			const t = k / span;
			made.push([0, 1].map(c => 0.5 * (2 * p[i][c] + (p[i + 1][c] - p[i - 1][c]) * t + (2 * p[i - 1][c] - 5 * p[i][c] + 4 * p[i + 1][c] - p[i + 2][c]) * t * t + (3 * p[i][c] - p[i - 1][c] - 3 * p[i + 1][c] + p[i + 2][c]) * t ** 3)));
		}
	}
	made.push(points[points.length - 1]);
	return made;
}
const oval = (cx, cy, rx, ry, n = 40) => Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + i / (n - 1) * Math.PI * 2.03; return [cx + Math.cos(a) * rx + Math.sin(i * 1.7) * 2, cy + Math.sin(a) * ry + Math.cos(i * 1.3) * 2]; });
const along = (corners, n = 9) => corners.flatMap((p, i) => i ? Array.from({ length: n }, (_, j) => [corners[i - 1][0] + (p[0] - corners[i - 1][0]) * (j + 1) / n + Math.sin(j * 2) * 1.2, corners[i - 1][1] + (p[1] - corners[i - 1][1]) * (j + 1) / n + Math.cos(j * 2) * 1.2]) : [p]);
/** x² + 1 = 3/A, in the strokes a hand gives it: what the reader of formulas is shown. */
const FORMULA = [
	[[60, 140], [78, 162], [96, 186]], [[96, 140], [78, 162], [60, 186]],
	[[104, 112], [113, 103], [125, 106], [124, 118], [106, 134], [130, 134]],
	[[146, 163], [182, 162]], [[164, 146], [164, 180]],
	[[203, 150], [214, 140], [214, 186]],
	[[238, 156], [272, 156]], [[238, 172], [272, 172]],
	[[302, 104], [320, 96], [336, 106], [322, 119], [338, 131], [322, 145], [300, 140]],
	[[290, 160], [352, 160]],
	[[318, 172], [304, 199], [336, 199]], [[328, 176], [328, 216]]
];

const scenes = {
	async "01-title"() {
		const s = await studio("01-title", { pattern: "lines" });
		await s.say(say2("Tu cuaderno para estudiar, dentro de Obsidian", "A notebook to study in, inside Obsidian"), say2("Una página infinita para el lápiz", "An infinite page for your stylus"));
		await s.v(() => { const v = window.__view; v.setTool("pen"); v.setPenStyle("fountain"); v.setStrokeWidth(6); });
		await s.curtain(1, 0, 10); await s.pen(true);
		await s.write(letters.NoteLens, [290, 215], 1.35, 44);
		await s.v(() => window.__view.setPenColor("#e5484d"));
		await s.write([[[0, 6], [160, -4], [340, 2], [520, -6], [690, 0]]], [292, 385], 1, 60);
		await s.pen(false); await s.hold(1500); await s.end();
	},
	async "02-pens"() {
		const s = await studio("02-pens");
		await s.say(say2("Un estuche, no una barra de botones", "A pencil case, not a toolbar"), say2("Cinco puntas, subrayador y tus tintas a mano", "Five nibs, a highlighter and your inks at hand"));
		await s.v(() => window.__view.setTool("select"));
		await s.curtain(1, 0, 8); await s.pen(true);
		await s.press(".onenote-ribbon-dock [data-tool=pen]");
		await s.write(letters.tema, [330, 190], 1.5, 34);
		await s.press(".onenote-ribbon-dock [data-tool=pen]", undefined, 500);
		await s.press(".notelens-nib", ui("Rotulador")); await s.hold(500);
		await s.press(".notelens-panel-close", undefined, 300);
		await s.press(".notelens-tray-ink:nth-child(2)");
		await s.write(letters.Fuerza, [330, 330], 1.7, 40);
		await s.press(".onenote-ribbon-dock [data-tool=highlighter]", undefined, 450);
		await s.write([say2([[0, 0], [90, -3], [180, 2], [275, -2]], [[0, 0], [75, -3], [150, 2], [212, -2]])], [320, 362], 1, 26);
		await s.pen(false); await s.hold(900); await s.end();
	},
	async "03-shapes"() {
		const s = await studio("03-shapes", { pattern: "dots" });
		await s.say(say2("Dibuja y espera un instante: forma limpia", "Draw, hold for a moment: a clean shape"), say2("Círculos, rectángulos, triángulos y flechas", "Circles, rectangles, triangles and arrows"));
		await s.v(() => { const v = window.__view; v.setTool("pen"); v.setPenColor("#3b82f6"); });
		await s.curtain(1, 0, 8); await s.pen(true);
		await s.write([oval(330, 310, 120, 85)], [0, 0], 1, 40, 900);
		await s.v(() => window.__view.setPenColor("#30a46c"));
		await s.write([along([[560, 220], [790, 226], [786, 400], [556, 396], [562, 224]])], [0, 0], 1, 46, 900);
		await s.v(() => window.__view.setPenColor("#e5484d"));
		await s.write([along([[990, 215], [1095, 402], [885, 400], [992, 219]])], [0, 0], 1, 46, 900);
		await s.pen(false); await s.hold(900); await s.end();
	},
	async "04-formula"() {
		const s = await studio("04-formula", { pattern: "grid" });
		await s.say(say2("Tu letra se convierte en fórmula", "Your handwriting becomes a formula"), say2("Se lee en tu equipo, sin conexión, y queda en LaTeX", "Read on your device, offline, and kept as LaTeX"));
		await s.v(() => { const v = window.__view; v.setTool("pen"); v.setStrokeWidth(4); });
		await s.curtain(1, 0, 8); await s.pen(true);
		await s.write(FORMULA, [300, 20], 1.75, 34);
		await s.v(() => window.__view.setTool("select"));
		await s.drag([360, 165], [980, 430], 600);
		await s.press(`.notelens-selection-action[title='${ui("Convertir la tinta en fórmula (LaTeX)")}']`);
		await rest(1200); await s.hold(1300);
		await s.press(".modal button.mod-cta", ui("Insertar")); await rest(700);
		await s.glide(1050, 520, 300); await s.v(() => window.__view.clearSelection()); await s.pen(false); await s.hold(1700); await s.end();
	},
	async "05-tables"() {
		const s = await studio("05-tables");
		await s.say(say2("Tablas que calculan", "Tables that do the sums"), say2("Medias, totales y operaciones entre celdas", "Averages, totals and sums between cells"));
		await s.v((title, cells) => { const v = window.__view; v.data.tables.push({ id: "tb", pageId: v.data.activePageId, x: 300, y: 150, w: 680, h: 300, rows: 5, cols: 3, header: true, title, color: "sky", striped: true, cells });; v.setTool("select"); v.renderAll(); }, say2("Notas del trimestre", "Marks this term"), say2([["Asignatura", "Examen", "Peso"], ["Física", "8,5", "3"], ["Mates", "7", "4"], ["Inglés", "", ""], ["Media", "", ""]], [["Subject", "Exam", "Weight"], ["Physics", "8.5", "3"], ["Maths", "7", "4"], ["English", "", ""], ["Average", "", ""]]));
		await s.curtain(1, 0, 8); await s.pen(true);
		const cell = async (i, ms) => { const c = await s.v((i) => { const r = document.querySelectorAll('[data-id="tb"] .notelens-table-cell')[i].getBoundingClientRect(); return [r.x + r.width * 0.5, r.y + r.height / 2]; }, i); await s.glide(...c, ms); await s.page.mouse.down(); await s.page.mouse.up(); await s.frame(); };
		await cell(10); await s.type(say2("8,5", "8.5"), 3); await s.page.keyboard.press("Tab"); await s.type("2", 3);
		await cell(13, 380); await s.type(say2("=media(B2:B4)", "=avg(B2:B4)"), 2); await s.hold(300);
		await s.page.keyboard.press("Tab"); await s.type(say2("=suma(C2:C4)", "=sum(C2:C4)"), 2);
		await s.v(() => document.activeElement?.blur()); await s.glide(1120, 560, 400); await s.pen(false); await s.hold(1700); await s.end();
	},
	async "06-eraser"() {
		const s = await studio("06-eraser", { pattern: "dots" });
		await s.say(say2("Una goma que avisa antes de borrar", "An eraser that warns you first"), say2("El trazo que se irá palidece antes de tocarlo", "The stroke that would go turns pale before you touch it"));
		await s.v((letters) => {
			const v = window.__view, pageId = v.data.activePageId, ink = (strokes, x, y, k, color, width = 7) => strokes.forEach((pts, i) => v.data.strokes.push({ id: `${x}-${y}-${i}`, pageId, type: "pen", color, width, points: pts.map(([a, b]) => ({ x: x + a * k, y: y + b * k, p: 0.5 })) }));
			ink(letters.Fuerza, 300, 150, 2, "#1f2937"); ink(letters.masa, 720, 180, 2.1, "#2563eb");
			v.data.strokes.push({ id: "wave", pageId, type: "pen", color: "#e5484d", width: 8, points: Array.from({ length: 80 }, (_, i) => ({ x: 300 + i * 8.6, y: 400 + Math.sin(i / 6) * 34, p: 0.5 })) });
			v.renderAll(); v.setTool("eraser"); v.setEraserSize(16);
		}, letters);
		await s.curtain(1, 0, 8);
		await s.glide(640, 408, 500); await s.hold(1000);
		await s.v(() => window.__view.setEraserMode("partial"));
		await s.glide(480, 330, 400); await s.page.mouse.down(); await s.glide(470, 470, 380); await s.page.mouse.up(); await s.frame();
		await s.glide(700, 340, 300); await s.page.mouse.down(); await s.glide(690, 480, 380); await s.page.mouse.up(); await s.frame();
		await s.v(() => window.__view.setEraserMode("stroke"));
		await s.glide(560, 372, 450); await s.hold(700); await s.page.mouse.down(); await s.frame(); await s.page.mouse.up(); await s.glide(640, 520, 300);
		await s.hold(900); await s.end();
	},
	async "07-tags"() {
		const s = await studio("07-tags", { pattern: "lines" });
		await s.say(say2("Etiquetas con notas y dibujos dentro", "Tags that carry notes and drawings"), say2("Importante, duda, idea clave, tarea y nota", "Important, question, key idea, task and note"));
		await s.v((letters, title) => {
			const v = window.__view, pageId = v.data.activePageId;
			letters.Fuerza.forEach((pts, i) => v.data.strokes.push({ id: `a${i}`, pageId, type: "pen", color: "#1f2937", width: 7, points: pts.map(([a, b]) => ({ x: 340 + a * 2, y: 420 + b * 2, p: 0.5 })) }));
			v.data.badges.push({ id: "tag", pageId, x: 790, y: 440, tagId: "tag_star", label: "Importante", title, scale: 1.25 }); v.setTool("select"); v.renderAll(); v.editBadgeNote(v.data.badges[0]);
		}, letters, say2("Entra en el examen", "In the exam"));
		await s.press(".notelens-hover-note-tab", ui("Dibujo"), 60);
		await s.curtain(1, 0, 8); await s.pen(true);
		const pad = await s.v(() => { const r = document.querySelector(".notelens-hover-note-board canvas").getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
		await s.write(letters.examen, [pad[0] + pad[2] * 0.12, pad[1] + pad[3] * 0.24], 1.35, 26);
		await s.press(".notelens-hover-note-swatch:nth-child(3)", undefined, 350);
		await s.write(letters.lunes, [pad[0] + pad[2] * 0.5, pad[1] + pad[3] * 0.5], 1.5, 26);
		await s.press(".notelens-hover-note-footer button.mod-cta", ui("Guardar"), 400);
		await s.glide(870, 458, 400); await rest(500); await s.hold(2000); await s.pen(false); await s.end();
	},
	async "08-review"() {
		const s = await studio("08-review");
		await s.say(say2("Tapa la respuesta y repásala cuando toca", "Cover the answer, revise it when it is due"), say2("Vuelve a los 1, 3, 7, 16, 35 u 80 días", "It comes back after 1, 3, 7, 16, 35 or 80 days"));
		await s.v((words) => {
			const v = window.__view, pageId = v.data.activePageId, text = (id, y, words, more) => v.data.texts.push({ id, pageId, x: 330, y, text: words, fontSize: 26, color: "#1f2937", variant: "text", w: 640, h: 46, ...more });
			text("q1", 120, words[0]); text("a1", 172, words[1], { cover: true, fontSize: 23 });
			text("q2", 290, words[2]); text("a2", 342, "F = m a", { cover: true, variant: "math", fontSize: 34, w: 240, h: 74 }); v.setTool("select"); v.renderAll();
		}, say2(["**¿Qué dice la segunda ley de Newton?**", "La fuerza neta es la masa por la ==aceleración==.", "**¿Y su fórmula?**"], ["**What does Newton's second law say?**", "Net force is mass times ==acceleration==.", "**And its formula?**"]));
		await s.curtain(1, 0, 8); await s.pen(true); await s.hold(300);
		await s.press(".notelens-review-btn"); await s.hold(500);
		for (const [then] of [[ui("La sabía")], [ui("La sabía")]]) { await s.press(".notelens-review-button", ui("Ver respuesta"), 330); await s.hold(900); await s.press(".notelens-review-button", then, 260); await s.hold(260); }
		await s.pen(false); await s.hold(1300); await s.end();
	},
	async "09-recorder"() {
		const s = await studio("09-recorder", { pattern: "lines" });
		await s.say(say2("Graba la clase mientras escribes", "Record the lesson while you write"), say2("El audio se queda en la página, con su onda", "The sound stays on the page, with its wave"));
		await s.v((name) => {
			const v = window.__view; v.setTool("pen"); v.setStrokeWidth(4);
			navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(), o = c.createOscillator(), g = c.createGain(), d = c.createMediaStreamDestination(); o.connect(g).connect(d); o.start(); for (let i = 0; i < 3000; i++) g.gain.setValueAtTime(Math.max(0, 0.32 * Math.abs(Math.sin(i * 0.31)) * (0.4 + 0.6 * Math.abs(Math.sin(i * 1.7))) * (Math.sin(i * 0.045) > -0.7 ? 1 : 0.05)), c.currentTime + i * 0.05); return d.stream; };
			[...document.querySelectorAll(".notelens-insert-dock button")].find(b => b.textContent.includes(name)).click();
			Object.assign(document.querySelector(".notelens-recorder").style, { left: "80px", top: "70px", right: "auto", bottom: "auto" });
		}, ui("Grabar"));
		await s.curtain(1, 0, 8); await s.pen(true);
		await s.press(".notelens-recorder-record", undefined, 450); await rest(500); await s.play(500);
		await s.write(letters.Fuerza, [430, 210], 1.7, 24); await s.write(letters.masa, [770, 240], 1.7, 24);
		await s.press(".notelens-recorder-stop", undefined, 450); await rest(1500); await s.frame(); await rest(900);
		await s.v(() => { const v = window.__view; if (v.isRecorderOpen()) v.toggleRecorder(); v.data.embeds[0].x = 425; v.data.embeds[0].y = 390; v.clearSelection(); v.renderAll(); }); await rest(900);
		await s.glide(448, 470, 450); await s.v(() => { const a = document.querySelector("audio"); let now = 0;
			// The film's seconds are not the microphone's: the player is given the length the strip showed.
			for (const [name, get] of Object.entries({ paused: () => false, duration: () => 5, currentTime: () => now })) Object.defineProperty(a, name, { get, set: (t) => { now = t; } });
			a.dispatchEvent(new Event("play")); });
		for (let i = 1; i <= 50; i++) { await s.v((t) => { document.querySelector("audio").currentTime = t; }, 5 * i / 65); await rest(12); await s.frame(); }
		await s.pen(false); await s.hold(400); await s.end();
	},
	async "10-papers"() {
		const s = await studio("10-papers");
		await s.say(say2("Siete papeles y el color que quieras", "Seven papers, in any colour you like"), say2("Cornell, isométrico, pentagrama…", "Cornell, isometric, music staves…"));
		await s.v((letters) => { const v = window.__view, pageId = v.data.activePageId; letters.repasar.forEach((pts, i) => v.data.strokes.push({ id: `r${i}`, pageId, type: "pen", color: "#2f7cf6", width: 9, points: pts.map(([a, b]) => ({ x: 520 + a * 3, y: 250 + b * 3, p: 0.5 })) })); v.renderAll(); v.setTool("select"); }, letters);
		await s.curtain(1, 0, 8); await s.pen(true);
		await s.press(".notelens-settings-btn", undefined, 350);
		for (const name of ["Rejilla", "Isométrico", "Pentagrama", "Cornell"]) { await s.press(".notelens-paper-choice", ui(name), 280); await s.hold(330); }
		await s.press('.is-page .notelens-paper-swatch[title="#e8f7ee"]', undefined, 300); await s.hold(350);
		await s.press('.is-page .notelens-paper-swatch[title="#172033"]', undefined, 280); await s.hold(1100); await s.pen(false); await s.end();
	},
	async "11-word"() {
		const s = await studio("11-word", { paper: NIGHT, pattern: "dots" });
		await s.say(say2("Word y PowerPoint, abiertos en la pizarra", "Word and PowerPoint, open on the board"), say2("Se editan aquí y se guardan en su formato", "Edited here and saved in their own format"));
		await s.v(() => window.__view.insertNewOffice("docx", "notes")); await s.page.waitForSelector(".notelens-office-para");
		await s.v(() => { const v = window.__view, e = v.data.embeds[0]; Object.assign(e, { x: 330, y: 60, w: 620, h: 560 }); v.clearSelection(); v.renderAll(); }); await s.page.waitForSelector(".notelens-office-para"); await rest(900);
		await s.curtain(1, 0, 8); await s.pen(true);
		const p = await s.v(() => { const el = [...document.querySelectorAll(".notelens-office-para")][1], r = el.getBoundingClientRect(); return [r.x + 60, r.y + r.height / 2]; });
		await s.glide(...p, 450);
		await s.v(() => { const el = [...document.querySelectorAll(".notelens-office-para")][1]; el.focus(); const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); });
		await s.type(say2(" Física, tema 3", " Physics, unit 3"), 2); await s.hold(1500); await s.pen(false); await s.end();
	},
	async "12-everything"() {
		const s = await studio("12-everything", { pattern: "dots" });
		await s.say(say2("Todo en la misma página", "Everything on the same page"), say2("Y Ctrl+K encuentra cualquier acción por su nombre", "And Ctrl+K finds any action by its name"));
		await s.v((letters, w) => {
			const v = window.__view, pageId = v.data.activePageId, ink = (strokes, x, y, k, color, width = 7) => strokes.forEach((pts, i) => v.data.strokes.push({ id: `${x}-${y}-${i}`, pageId, type: "pen", color, width, points: pts.map(([a, b]) => ({ x: x + a * k, y: y + b * k, p: 0.5 })) }));
			ink(letters.tema, 90, 80, 1.2, "#1f2937"); ink(letters.Fuerza, 350, 80, 1.2, "#2563eb");
			v.data.strokes.push({ id: "hl", pageId, type: "highlighter", color: "rgba(250, 204, 21, 0.5)", width: 22, points: [{ x: 345, y: 106, p: 0.5 }, { x: w.end, y: 104, p: 0.5 }] });
			v.data.tables.push({ id: "t", pageId, x: 90, y: 165, w: 440, h: 180, rows: 4, cols: 3, header: true, title: w.laws, color: "violet", cells: w.cells });
			v.data.texts.push({ id: "p", pageId, x: 90, y: 395, text: w.law, fontSize: 20, color: "#1f2937", variant: "text", w: 440, h: 64 }, { id: "m", pageId, x: 90, y: 465, text: "x = (-b +- sqrt(b^2-4ac))/(2a)", fontSize: 24, color: "#1f2937", variant: "math", autoWidth: true, w: 330, h: 80 }, { id: "n", pageId, x: 995, y: 95, text: w.note, fontSize: 18, color: "#302b19", stickyColor: "#fff2a8", variant: "text", fontFamily: "rounded", w: 190, h: 140 });
			v.data.embeds.push({ id: "c", pageId, kind: "chart", src: "", x: 580, y: 165, w: 385, h: 290, chart: { type: "bar", title: w.marks, data: w.subjects + "\nT1; 6.5; 5\nT2; 7.5; 6.5\nT3; 8; 7.2", showLegend: true, showGrid: true, xMin: -6, xMax: 6 } });
			v.data.badges.push({ id: "b", pageId, x: 600, y: 500, tagId: "tag_star", label: "Importante", title: w.star }, { id: "d", pageId, x: 790, y: 500, tagId: "tag_question", label: "Duda", title: w.doubt });
			v.setTool("select"); v.renderAll();
		}, letters, say2(
			{ end: 535, laws: "Leyes de Newton", cells: [["Ley", "Nombre", "Fórmula"], ["1ª", "Inercia", "ΣF = 0"], ["2ª", "Dinámica", "F = m·a"], ["3ª", "Acción y reacción", "F₁₂ = −F₂₁"]], law: "La fuerza neta es la masa por la ==aceleración==.", note: "Repasar los ejercicios 4 a 9 antes del viernes", marks: "Notas", subjects: "# Mates; Física", star: "Entra en el examen", doubt: "¿Y el rozamiento?" },
			{ end: 482, laws: "Newton's laws", cells: [["Law", "Name", "Formula"], ["1st", "Inertia", "ΣF = 0"], ["2nd", "Dynamics", "F = m·a"], ["3rd", "Action and reaction", "F₁₂ = −F₂₁"]], law: "Net force is mass times ==acceleration==.", note: "Go over exercises 4 to 9 before Friday", marks: "Marks", subjects: "# Maths; Physics", star: "In the exam", doubt: "What about friction?" })); await rest(700);
		await s.curtain(1, 0, 8); await s.hold(1700);
		await s.page.keyboard.down("Control"); await s.page.keyboard.press("k"); await s.page.keyboard.up("Control"); await rest(80); await s.play(250);
		await s.type(say2("imagen", "image"), 4); await s.hold(1300); await s.end();
	},
	async "13-end"() {
		const s = await studio("13-end", { paper: NIGHT, pattern: "dots", fade: true });
		await s.say(say2("Gratis y de código abierto", "Free and open source"), say2("Para ordenador, tableta y móvil", "For computers, tablets and phones"));
		await s.v(() => { const v = window.__view; v.toggleFocusMode?.(); v.setTool("pen"); v.setPenStyle("fountain"); v.setStrokeWidth(6); v.setPenColor("#f8fafc"); });
		await s.curtain(1, 0, 8); await s.pen(true);
		await s.write(letters.NoteLens, [355, 175], 1.1, 60); await s.pen(false);
		await s.v((where) => { const v = window.__view; v.data.texts.push({ id: "e", pageId: v.data.activePageId, x: 290, y: 350, text: where, fontSize: 28, color: "#cbd5e1", variant: "text", align: "center", w: 700, h: 50 }); v.renderAll(); }, say2("Obsidian › Plugins de la comunidad › NoteLens", "Obsidian › Community plugins › NoteLens"));
		await s.hold(2800); await s.end();
	}
};

const names = Object.keys(scenes);
for (const name of names) if (!only || only.some(o => name.includes(o))) await scenes[name]();
await browser.close();

const missing = names.filter(n => !fs.existsSync(path.join(parts, `${n}.mp4`)));
if (missing.length) { console.log("faltan:", missing.join()); process.exit(1); }
const list = path.join(parts, "scenes.txt");
fs.writeFileSync(list, names.map(n => `file '${path.join(parts, `${n}.mp4`).replace(/\\/g, "/")}'`).join("\n"));
const music = path.join(here, "video", `music-${lang}.m4a`);
fs.mkdirSync(path.dirname(out), { recursive: true });
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, ...(fs.existsSync(music) ? ["-i", music, "-map", "0:v", "-map", "1:a", "-c:a", "copy", "-shortest"] : []), "-c:v", "copy", "-movflags", "+faststart", out], { stdio: "inherit" });
console.log(`vídeo: ${out}`);
