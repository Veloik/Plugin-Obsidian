// What is written in a document must survive a bad moment: a disk that refuses,
// a tab closed while saving, the app sent to the background, a file changed elsewhere.
// Run after npm run build: node dev-harness/office-safety.mjs
import puppeteer from "puppeteer-core";
import path from "node:path";
import { unzipSync } from "fflate";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const ok = (label, cond, extra = "") => { console.log(`${cond ? "✓" : "✗"} ${label}${extra ? "  " + extra : ""}`); if (!cond) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--allow-file-access-from-files", "--disable-web-security", "--hide-scrollbars"] });

let NAME = "";
/** A fresh board with a blank document on it and the caret in its last paragraph. */
const open = async () => {
	const page = await browser.newPage();
	page.on("pageerror", e => ok("sin errores de página", false, e.message));
	await page.setViewport({ width: 1300, height: 900 });
	await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch { /* nothing to forget */ } window.__presetSettings = { showAssistantPet: false }; });
	await page.goto(pathToFileURL(path.join(here, "index.html")).href, { waitUntil: "load" });
	await page.waitForFunction(() => window.__ready || window.__bootError, { timeout: 20000 });
	await page.evaluate(() => {
		const vault = window.__view.app.vault, store = window.__store = {};
		window.__fail = 0; window.__slow = 0;
		vault.getFileByPath = vault.getAbstractFileByPath = (p) => store[p]?.file ?? null;
		vault.readBinary = async (f) => store[f.path].data.buffer.slice(0);
		vault.modifyBinary = async (f, buf) => {
			if (window.__fail-- > 0) throw new Error("disk full");
			if (window.__slow) await new Promise(r => setTimeout(r, window.__slow));
			store[f.path].data = new Uint8Array(buf); f.stat.mtime += 1;
		};
		vault.createBinary = async (p, data) => { const f = new window.__TFile(p); f.stat = { mtime: 1 }; store[p] = { data: new Uint8Array(data), file: f }; return f; };
	});
	await page.evaluate(() => window.__view.insertNewOffice("docx", "blank"));
	await page.waitForSelector(".notelens-office-para", { timeout: 8000 });
	await new Promise(r => setTimeout(r, 400));
	await page.evaluate(() => { const ps = document.querySelectorAll("p.notelens-office-para"); ps[ps.length - 1].focus(); });
	NAME = await page.evaluate(() => Object.keys(window.__store)[0]);
	return page;
};
const files = async (page) => {
	const raw = await page.evaluate(() => Object.fromEntries(Object.entries(window.__store).map(([p, e]) => [p, Array.from(e.data)])));
	return Object.fromEntries(Object.entries(raw).map(([p, d]) => [p, new TextDecoder().decode(unzipSync(Uint8Array.from(d))["word/document.xml"])]));
};
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const close = (page) => page.evaluate(() => { window.__view.data.embeds.length = 0; window.__view.renderAll(); });

{
	const page = await open();
	await page.evaluate(() => { window.__fail = 1; });
	await page.keyboard.type("sobrevive al disco");
	await wait(2400);
	ok("el fallo se dice", await page.evaluate(() => window.__notices.some(n => n.includes("No se pudo guardar"))));
	await wait(4500);
	ok("tras un fallo de disco se guarda solo al volver", (await files(page))[NAME].includes("sobrevive al disco"));
	await page.close();
}
{
	const page = await open();
	await page.evaluate(() => { window.__slow = 1200; });
	await page.keyboard.type("primera ");
	await wait(2200);
	await page.keyboard.type("segunda");
	await close(page);
	await wait(3200);
	ok("cerrar mientras se guarda no pierde lo último", (await files(page))[NAME].includes("primera segunda"));
	await page.close();
}
{
	const page = await open();
	await page.keyboard.type("me voy a otra app");
	await page.evaluate(() => {
		Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
		document.dispatchEvent(new Event("visibilitychange"));
	});
	await wait(200);
	ok("al pasar a segundo plano se guarda en el acto", (await files(page))[NAME].includes("me voy a otra app"));
	await page.close();
}
{
	const page = await open();
	await page.evaluate((n) => { window.__store[n].file.stat.mtime += 50; }, NAME);
	await page.keyboard.type("mi versión");
	await wait(2200);
	const before = await files(page);
	ok("si el archivo cambió fuera no se pisa", !before[NAME].includes("mi versión"));
	await close(page);
	await wait(400);
	const after = await files(page);
	const copy = Object.keys(after).find(p => p !== NAME);
	ok("y al cerrar lo escrito queda en una copia", !!copy && after[copy].includes("mi versión") && !after[NAME].includes("mi versión"), copy);
	await page.close();
}
{
	const page = await open();
	await page.keyboard.type("escrito justo antes");
	const seen = await page.evaluate(async () => {
		for (let i = 0; i < 4; i++) window.__view.renderAll();                    // an undo, a table recoloured, a page turned…
		await new Promise(r => setTimeout(r, 900));
		return { text: document.querySelector(".notelens-office-page").textContent, frames: document.querySelectorAll(".notelens-office-app").length, alive: window.__view.embedCleanups.length };
	});
	ok("redibujar la pizarra no devuelve el documento a la versión anterior", seen.text.includes("escrito justo antes"));
	ok("ni deja editores viejos detrás", seen.frames === 1 && seen.alive === 1, JSON.stringify([seen.frames, seen.alive]));
	await page.evaluate(() => { const ps = document.querySelectorAll("p.notelens-office-para"); ps[ps.length - 1].focus(); });
	await page.keyboard.type("y después");
	await wait(2300);
	ok("y se puede seguir escribiendo y guardando", (await files(page))[NAME].includes("y después"));
	await page.close();
}
await browser.close();
