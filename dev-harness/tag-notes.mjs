// A tag's drawing can be read on any paper, and its editor undoes, rubs out and saves.
// Run after npm run build: node dev-harness/tag-notes.mjs
import puppeteer from "puppeteer-core";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const ok = (label, cond, extra = "") => { console.log(`${cond ? "✓" : "✗"} ${label}${extra ? "  " + extra : ""}`); if (!cond) process.exitCode = 1; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--allow-file-access-from-files", "--disable-web-security", "--hide-scrollbars"] });
const page = await browser.newPage();
page.on("pageerror", e => ok("sin errores de página", false, e.message));
await page.setViewport({ width: 1300, height: 860 });
await page.evaluateOnNewDocument(() => { window.__presetPlatform = { isMobile: false, isDesktop: true }; window.__presetSettings = { showAssistantPet: false }; });
await page.goto(pathToFileURL(path.join(here, "index.html")).href, { waitUntil: "load" });
await page.waitForFunction(() => window.__ready || window.__bootError, { timeout: 20000 });

// --- a drawing from before: white ink, saved over a blackboard, in one corner ---
const old = await page.evaluate(() => {
	const c = document.createElement("canvas"); c.width = 1120; c.height = 640;
	const x = c.getContext("2d"); x.strokeStyle = "#f8fafc"; x.lineWidth = 10; x.beginPath(); x.moveTo(100, 100); x.lineTo(300, 200); x.stroke();
	const v = window.__view; v.data.badges.push({ id: "old", pageId: v.data.activePageId, x: 500, y: 480, tagId: "tag_star", label: "Importante", title: "Importante", sketch: c.toDataURL() });
	return c.toDataURL();
});
const card = async (paper) => {
	await page.evaluate((paper) => { const v = window.__view; v.setBackgroundColor(paper); v.renderAll(); v.showHoverTooltip(v.data.badges.find(b => b.id === "old")); }, paper);
	await page.waitForSelector(".onenote-top-tooltip-sketch canvas", { timeout: 5000 });
	return page.evaluate(() => {
		const c = document.querySelector(".onenote-top-tooltip-sketch canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
		let sum = 0, n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { sum += (d[i] + d[i + 1] + d[i + 2]) / 3; n++; }
		const box = document.querySelector(".onenote-top-tooltip").getBoundingClientRect();
		return { ink: Math.round(sum / n), w: Math.round(box.width), h: Math.round(box.height), text: document.querySelector(".onenote-top-tooltip-head").textContent };
	});
};
const light = await card("#f2eadf"), dark = await card("#0b0e14");
ok("sobre papel claro la tinta blanca se ve oscura", light.ink < 80, `tinta ${light.ink}`);
ok("y sobre pizarra sigue siendo clara", dark.ink > 200, `tinta ${dark.ink}`);
ok("la tarjeta mide lo que hay dibujado, no la pizarra entera", light.w < 260 && light.h < 200, `${light.w}×${light.h}`);
ok("y no dice dos veces lo mismo", light.text === "Importante", light.text);

// --- the editor ---
await page.evaluate(() => { window.__view.setBackgroundColor("#ffffff"); document.querySelector(".onenote-top-tooltip-edit").click(); });
await wait(300);
const box = async () => page.evaluate(() => { const r = document.querySelector(".notelens-hover-note-board canvas").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const line = async (from, to) => { const b = await box(), at = ([x, y]) => [b.x + x * b.w, b.y + y * b.h]; await page.mouse.move(...at(from)); await page.mouse.down(); await page.mouse.move(...at(to), { steps: 6 }); await page.mouse.up(); await wait(60); };
const ink = () => page.evaluate(() => { const c = document.querySelector(".notelens-hover-note-board canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++; return n; });
const tool = (icon) => page.evaluate((title) => [...document.querySelectorAll(".notelens-hover-note-tool")].find(b => b.title === title).click(), icon);
const start = await ink();
await line([0.5, 0.5], [0.8, 0.5]); const drawn = await ink();
ok("se dibuja", drawn > start, `${start} → ${drawn}`);
await tool("Goma"); await line([0.65, 0.4], [0.65, 0.6]); const rubbed = await ink();
ok("la goma quita solo lo que toca", rubbed < drawn && rubbed > start, `${drawn} → ${rubbed}`);
await tool("Deshacer"); await wait(60); ok("deshacer lo devuelve", await ink() === drawn);
await tool("Rehacer"); await wait(60); ok("rehacer lo repite", await ink() === rubbed);
await tool("Vaciar el dibujo"); await wait(60); const empty = await ink(); await tool("Deshacer"); await wait(60);
ok("vaciar también se deshace", empty === 0 && await ink() === rubbed);
await page.evaluate(() => [...document.querySelectorAll(".notelens-hover-note-footer button")].find(b => b.textContent === "Guardar").click()); await wait(200);
const saved = await page.evaluate(async () => {
	const src = window.__view.data.badges.find(b => b.id === "old").sketch, image = new Image(); image.src = src; await image.decode();
	const c = document.createElement("canvas"); c.width = image.width; c.height = image.height; const x = c.getContext("2d"); x.drawImage(image, 0, 0);
	const d = x.getImageData(0, 0, c.width, c.height).data; let top = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) top = Math.max(top, d[i]); return { top, src: src.length };
});
ok("se guarda en tinta de pizarra, así vale para cualquier papel", saved.top > 230, `claridad ${saved.top}`);

// --- a new tag, written and emptied ---
await page.evaluate(() => { const v = window.__view; v.editBadgeNote(v.data.badges[0]); }); await wait(200);
await tool("Vaciar el dibujo"); await page.evaluate(() => [...document.querySelectorAll(".notelens-hover-note-footer button")].find(b => b.textContent === "Guardar").click()); await wait(100);
ok("vaciado y guardado, la etiqueta queda sin dibujo", await page.evaluate(() => window.__view.data.badges[0].sketch === undefined));
await browser.close();
