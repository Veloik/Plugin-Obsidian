// Every control against Obsidian's own styles, the rubber, the paper panel and the recorder.
// Run after npm run build: node dev-harness/clean-controls.mjs
import puppeteer from "puppeteer-core";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const ok = (label, cond, extra = "") => { console.log(`${cond ? "✓" : "✗"} ${label}${extra ? "  " + extra : ""}`); if (!cond) process.exitCode = 1; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--allow-file-access-from-files", "--disable-web-security", "--hide-scrollbars", "--autoplay-policy=no-user-gesture-required"] });
const open = async (width = 1400, height = 880, phone = false) => {
	const page = await browser.newPage();
	page.on("pageerror", e => ok("sin errores de página", false, e.message));
	await page.setViewport({ width, height, isMobile: phone, hasTouch: phone });
	await page.evaluateOnNewDocument((phone) => {
		try { localStorage.clear(); } catch { /* nothing to forget */ }
		window.__presetPlatform = { isMobile: phone, isDesktop: !phone, isPhone: phone, isIosApp: phone };
		window.__presetSettings = { showAssistantPet: false };
	}, phone);
	await page.goto(pathToFileURL(path.join(here, "index.html")).href, { waitUntil: "load" });
	await page.waitForFunction(() => window.__ready || window.__bootError, { timeout: 20000 });
	return page;
};
const get = (page, fn, ...args) => page.evaluate(fn, ...args);

// --- nothing wears the app's plate, and no name is cut, in any panel ---
for (const [paper, phone] of [["#0b0e14", false], ["#ffffff", false], ["#ffffff", true]]) {
	const page = await open(phone ? 390 : 1400, phone ? 844 : 880, phone);
	const bad = await get(page, async (paper) => {
		const v = window.__view, d = v.data, pageId = d.activePageId, rest = (ms) => new Promise(r => setTimeout(r, ms));
		v.setBackgroundColor(paper);
		d.texts.push({ id: "t1", pageId, x: 90, y: 100, text: "hola", fontSize: 20, color: "#888888", w: 200, h: 40 }, { id: "t2", pageId, x: 90, y: 300, variant: "code", language: "python", text: "x = 1", fontSize: 15, color: "#e2e8f0", w: 300, h: 60 });
		d.tables.push({ id: "tb", pageId, x: 400, y: 300, w: 460, h: 180, title: "T", header: true, rows: 3, cols: 3, cells: [["a", "b", "c"], ["1", "2", "3"], ["4", "5", "6"]], color: "violet" });
		v.renderAll();
		const found = new Set();
		const look = (where) => {
			for (const el of document.querySelectorAll(".onenote-workspace :is(button, input, select, textarea)")) {
				if (!el.getClientRects().length) continue;
				const style = getComputedStyle(el), name = `${where}: ${el.className || el.parentElement.className}`;
				if (style.backgroundColor === "rgb(255, 0, 255)") found.add(`placa ${name}`);
				if (el.tagName === "BUTTON" && el.scrollHeight > el.clientHeight + 3 && !el.matches(".is-drawn, .notelens-pages-toggle, .notelens-review-btn")) found.add(`cortado ${name}`);
			}
		};
		const click = (selector, text) => { const el = [...document.querySelectorAll(selector)].find(e => !text || `${e.title}${e.textContent}`.includes(text)); el?.click(); return !!el; };
		look("base");
		for (const tool of ["pen", "highlighter", "eraser", "text", "shape", "select"]) {
			click(`.onenote-ribbon-dock [data-tool=${tool}]`); await rest(20);
			if (!document.querySelector(".notelens-pen-panel").getClientRects().length) click(`.onenote-ribbon-dock [data-tool=${tool}]`);
			await rest(20); look(tool);
		}
		click(".onenote-ribbon-dock [data-tool=select]");
		for (const [selector, text] of [[".notelens-settings-btn"], [".notelens-pages-dock button"], [".notelens-bookmarks-dock button"], ...["alcul", "óveda", "raduc", "rabar", "epasar"].map(t => [".notelens-insert-dock button, .notelens-document-dock button", t]), [".onenote-quick-tags button", "Resumen"], [".notelens-navigation-controls button", "Atajos"]]) {
			if (!click(selector, text)) { found.add(`no está ${text ?? selector}`); continue; }
			await rest(60); look(text ?? selector); click(selector, text); await rest(20);
		}
		v.setSelectionMode("rect"); v.selTexts.add("t1"); v.renderSelectionBox(); await rest(20); look("selección");
		return [...found];
	}, paper);
	ok(`ningún botón enseña el estilo de Obsidian ni corta su nombre (${paper}${phone ? ", móvil" : ""})`, bad.length === 0, bad.slice(0, 12).join(" | "));
	await page.close();
}

const page = await open();
const scene = () => get(page, () => ({ strokes: window.__view.data.strokes.map(s => s.id), shapes: window.__view.data.shapes.map(s => s.id), tool: window.__view.currentTool }));
const reset = () => get(page, () => {
	const v = window.__view, pageId = v.data.activePageId, line = (id, x, type = "pen") => ({ id, pageId, type, color: type === "pen" ? "#ffffff" : "#facc1580", width: type === "pen" ? 3 : 20, points: [{ x, y: 250, p: 0.5 }, { x, y: 350, p: 0.5 }] });
	v.data.strokes = [line("a", 300), line("b", 420), line("c", 540), line("m", 480, "highlighter")];
	v.data.shapes = [{ id: "frame", pageId, kind: "rectangle", x: 700, y: 200, w: 400, h: 300, color: "#fff", width: 3, fillOpacity: 0 }, { id: "full", pageId, kind: "rectangle", x: 300, y: 500, w: 200, h: 120, color: "#fff", width: 3, fill: "#38bdf8", fillOpacity: 0.3 }];
	v.setEraserMode("stroke"); v.setEraserOnly("all"); v.setEraserReturns(false); v.setEraserSize(12); v.setTool("pen"); v.setTool("eraser"); v.renderAll();
});
const swipe = async (points) => { await page.mouse.move(...points[0]); await page.mouse.down(); for (const p of points.slice(1)) await page.mouse.move(...p); await page.mouse.up(); await wait(30); };

// --- the rubber ---
await reset(); await swipe([[900, 350], [905, 352]]);
ok("el hueco de un marco no es el marco", (await scene()).shapes.includes("frame"));
await swipe([[700, 350], [701, 350]]);
ok("su línea sí se borra", !(await scene()).shapes.includes("frame"));
await swipe([[400, 560], [401, 560]]);
ok("una forma rellena se borra por dentro", !(await scene()).shapes.includes("full"));
await reset(); await swipe([[260, 300], [600, 300]]);
ok("una pasada rápida no se salta ningún trazo", (await scene()).strokes.length === 0, (await scene()).strokes.join());
await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
ok("y se deshace de una vez", (await scene()).strokes.length === 4);
await reset(); await get(page, () => window.__view.setEraserOnly("highlighter")); await swipe([[260, 300], [600, 300]]);
ok("solo el subrayador respeta la letra", (await scene()).strokes.join() === "a,b,c", (await scene()).strokes.join());
await reset(); await page.mouse.move(420, 300); await wait(30);
ok("antes de tocar enseña lo que se irá", await get(page, () => document.querySelector(".notelens-erase-ghost")?.getAttribute("data-stroke") === "b"));
await page.mouse.move(360, 420); await wait(30);
ok("y deja de enseñarlo al apartarse", await get(page, () => !document.querySelector(".notelens-erase-ghost")));
await reset(); await get(page, () => window.__view.setEraserReturns(true)); await swipe([[300, 300], [301, 300]]);
ok("vuelve al lápiz al levantarla", (await scene()).tool === "pen");
await reset(); await get(page, () => window.__view.eraseAllInk());
ok("limpiar la página quita la tinta y deja las formas", (await scene()).strokes.length === 0 && (await scene()).shapes.length === 2);
await get(page, () => window.__view.setEraserSize(30)); await wait(650);
ok("la goma se recuerda", await get(page, () => window.__plugin.settings.eraserSize === 30));
ok("elegir otra tinta no cambia el grosor", await get(page, async () => { const v = window.__view; v.setTool("pen"); v.setStrokeWidth(8); v.setPenColor("#123456"); await new Promise(r => setTimeout(r, 700)); return v.strokeWidth === 8; }));

// --- paper ---
await get(page, () => document.querySelector(".notelens-settings-btn").click());
const paper = await get(page, () => {
	const pick = (text) => [...document.querySelectorAll(".notelens-paper-choice")].find(b => b.textContent === text).click();
	pick("Rayas"); [...document.querySelectorAll(".is-page .notelens-paper-swatch")].find(b => b.title === "#fff8ed").click(); document.querySelector(".notelens-settings-panel .notelens-switch-row").click(); document.querySelector(".notelens-settings-action").click();
	const v = window.__view, s = window.__plugin.settings, sheet = document.querySelector(".notelens-paper-choice.active .notelens-paper-sheet");
	return { board: [v.data.background, v.data.backgroundColor, v.data.marginEnabled].join(), kept: [s.defaultBackground, s.defaultPageColor, s.defaultMargin].join(), sheet: getComputedStyle(sheet).backgroundColor, width: sheet.getBoundingClientRect().width };
});
ok("el papel se elige, se ve en su miniatura y sirve para las pizarras nuevas", paper.board === "lines,#fff8ed,true" && paper.kept === paper.board && paper.sheet === "rgb(255, 248, 237)" && paper.width > 50, JSON.stringify(paper));

// --- the recorder ---
await get(page, () => {
	const v = window.__view; window.__sounds = {};
	navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(), o = c.createOscillator(), out = c.createMediaStreamDestination(); o.connect(out); o.start(); return out.stream; };
	const find = (p) => window.__sounds[p]?.file ?? null;
	Object.assign(v.app.vault, {
		createBinary: async (p, d) => { const file = new window.__TFile(p); file.stat = { mtime: 1, size: d.byteLength }; window.__sounds[p] = { file, data: d, url: URL.createObjectURL(new Blob([d])) }; return file; },
		getAbstractFileByPath: find, getFileByPath: find, getResourcePath: f => window.__sounds[f.path]?.url ?? f.path, readBinary: async f => window.__sounds[f.path].data.slice(0)
	});
	[...document.querySelectorAll(".notelens-insert-dock button")].find(b => b.textContent.includes("Grabar")).click();
});
const state = () => get(page, () => ({ state: document.querySelector(".notelens-recorder").dataset.state, clock: document.querySelector(".notelens-recorder-clock").textContent, height: Math.round(document.querySelector(".notelens-recorder").getBoundingClientRect().height), files: Object.keys(window.__sounds) }));
const press = (cls) => get(page, (cls) => document.querySelector(`.notelens-recorder-${cls}`).click(), cls);
await press("record"); await wait(1500);
let now = await state();
ok("mientras graba es una tira fina con el tiempo", now.state === "recording" && now.height < 60 && now.clock === "0:01", JSON.stringify(now));
await press("pause"); const paused = (await state()).clock; await wait(1300);
ok("en pausa el tiempo no corre", (await state()).clock === paused && (await state()).state === "paused");
await press("pause"); await wait(300); await press("stop");
await page.waitForFunction(() => document.querySelector(".notelens-recorder").dataset.state === "saved", { timeout: 20000 });
now = await state();
ok("se guarda como MP3 y queda en la pizarra", now.files.length === 1 && now.files[0].endsWith(".mp3") && await get(page, () => window.__view.data.embeds.at(-1)?.kind === "audio" && !!document.querySelector(".notelens-audio-play")), now.files.join());
await wait(300);
const player = await get(page, async () => { const audio = document.querySelector("audio"), rest = (ms) => new Promise(r => setTimeout(r, ms)); document.querySelector(".notelens-audio-play").click(); await rest(500); const at = audio.currentTime; document.querySelector(".notelens-audio-speed").click(); document.querySelector(".notelens-audio-play").click(); return { at, paused: audio.paused, rate: audio.playbackRate, time: document.querySelector(".notelens-audio-time").textContent }; });
ok("el reproductor suena, se para y cambia de velocidad", player.at > 0 && player.paused && player.rate === 1.25, JSON.stringify(player));
await get(page, () => { window.__decode = AudioContext.prototype.decodeAudioData; AudioContext.prototype.decodeAudioData = async () => { throw new Error("no memory"); }; });
await press("record"); await wait(700); await press("stop");
await page.waitForFunction(() => document.querySelector(".notelens-recorder").dataset.state === "saved", { timeout: 20000 });
now = await state();
ok("si no se puede convertir, se guarda tal como se grabó", now.files.length === 2 && /\.(webm|ogg|m4a)$/.test(now.files[1]) && await get(page, () => window.__view.data.embeds.at(-1).kind === "audio"), now.files.join());
await get(page, () => { AudioContext.prototype.decodeAudioData = window.__decode; });
await press("record"); await wait(700); await get(page, () => window.__view.onClose()); await wait(100);
ok("cerrar la pestaña a mitad no pierde la grabación", (await state()).files.length === 3, (await state()).files.join());
await browser.close();
