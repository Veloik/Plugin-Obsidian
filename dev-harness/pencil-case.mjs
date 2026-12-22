// The bars, pages, review, starters, images and formulas in tables, as a person uses them.
// Run after npm run build: node dev-harness/pencil-case.mjs
import puppeteer from "puppeteer-core";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const ok = (label, cond, extra = "") => { console.log(`${cond ? "✓" : "✗"} ${label}${extra ? "  " + extra : ""}`); if (!cond) process.exitCode = 1; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--allow-file-access-from-files", "--disable-web-security", "--hide-scrollbars"] });
const open = async (width, height, phone = false) => {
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
	await page.evaluate(() => { window.__files = {}; window.__view.app.vault.createBinary = async (p, d) => { window.__files[p] = Array.from(new Uint8Array(d)); return new window.__TFile(p); }; });
	return page;
};
const get = (page, fn, ...args) => page.evaluate(fn, ...args);
const menu = (page, text) => get(page, (text) => { const item = [...document.querySelectorAll(".menu-item")].find(i => i.textContent.includes(text)); item?.click(); return !!item; }, text);

// --- nothing on top of anything, at every width the board is used at ---
for (const [w, h] of [[1700, 950], [1400, 880], [1240, 760], [1024, 768], [820, 1180], [768, 1024], [700, 678], [560, 700], [390, 844], [320, 640]]) {
	const page = await open(w, h, w < 480);
	const clash = await get(page, () => {
		const bars = [".onenote-ribbon-dock", ".notelens-insert-dock", ".notelens-document-dock", ".onenote-quick-tags", ".notelens-navigation-controls", ".notelens-board-title", ".notelens-pages-toggle", ".notelens-bookmarks-dock > .notelens-bookmarks-toggle", ".notelens-focus-toggle", ".notelens-settings-btn"]
			.map(s => [s, document.querySelector(s)]).filter(([, el]) => el && el.getClientRects().length).map(([s, el]) => [s, el.getBoundingClientRect()]);
		const out = [];
		for (const [s, r] of bars) if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) out.push(`${s} fuera`);
		for (let i = 0; i < bars.length; i++) for (let j = i + 1; j < bars.length; j++) {
			const a = bars[i][1], b = bars[j][1];
			if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`${bars[i][0]} × ${bars[j][0]}`);
		}
		return out;
	});
	ok(`${w}×${h}: ninguna barra pisa a otra`, clash.length === 0, clash.join(", "));
	if (w >= 480 && w <= 700) {
		// Beside Obsidian's sidebar the sheets of a phone must not stretch across the board.
		const wide = await get(page, () => {
			window.__view.setTool("pen"); document.querySelector('[data-tool="pen"].is-drawn, .notelens-pen-btn')?.click();
			document.querySelector(".notelens-settings-btn").click();
			return [".notelens-pen-panel", ".notelens-settings-panel"].map(s => Math.round(document.querySelector(s).getBoundingClientRect().width));
		});
		ok(`${w}×${h}: los paneles no se estiran`, wide.every(x => x <= 420), wide.join(", "));
	}
	await page.close();
}

const page = await open(1400, 880);
// --- a stroke can begin on top of a starter; a tap chooses it ---
const card = await (await page.$('[data-starter="map"]')).boundingBox();
await page.mouse.move(card.x + 40, card.y + 40); await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(card.x + 40 + i * 12, card.y + 40);
await page.mouse.up();
let state = await get(page, () => ({ strokes: window.__view.data.strokes.length, points: window.__view.data.strokes[0]?.points.length, shapes: window.__view.data.shapes.length }));
ok("un trazo que empieza sobre una plantilla escribe", state.strokes === 1 && state.points > 4 && state.shapes === 0, JSON.stringify(state));
await get(page, () => window.__view.undo());
await wait(100);
await page.click('[data-starter="map"]');
state = await get(page, () => ({ strokes: window.__view.data.strokes.length, shapes: window.__view.data.shapes.length, texts: window.__view.data.texts.length, hint: !!document.querySelector(".notelens-empty-hint") }));
ok("un toque la elige", state.strokes === 0 && state.shapes === 9 && state.texts === 5 && !state.hint, JSON.stringify(state));

// --- inks ---
await get(page, () => window.__view.setTool("pen"));
await page.click(".notelens-tray-ink:nth-child(3)");
ok("una tinta de la bandeja cambia el color", await get(page, () => window.__view.penColorHex) === "#e5484d");
ok("y se ve en la punta del útil", await get(page, () => document.querySelector(".is-drawn[data-tool=pen]").style.getPropertyValue("--ink")) === "#e5484d");
await get(page, () => window.__view.setPenColor("#123456"));
ok("un color nuevo ocupa el sitio de la última tinta usada", (await get(page, () => window.__view.plugin.settings.trayInks[1])) === "#123456");
await page.click(".notelens-tray-ink:nth-child(1)");
await get(page, () => window.__view.setBackgroundColor("#ffffff"));
ok("la tinta automática sigue al papel", (await get(page, () => window.__view.penColorHex)) === "#1f2937");
ok("y las barras también", (await get(page, () => getComputedStyle(document.querySelector(".onenote-ribbon-dock")).backgroundColor)) === "rgb(255, 255, 255)");

// --- pages ---
await get(page, () => { const v = window.__view; v.duplicateDocumentPage(v.data.activePageId); v.addDocumentPage(); });
let pages = await get(page, () => { const v = window.__view; const [a, b] = v.data.pages; const on = p => v.data.shapes.filter(s => s.pageId === p.id).length; const ids = v.data.shapes.map(s => s.id); return { titles: v.data.pages.map(p => p.title), a: on(a), b: on(b), unique: new Set(ids).size === ids.length }; });
ok("duplicar una página copia lo que tiene", pages.a === 9 && pages.b === 9 && pages.unique && pages.titles.length === 3, JSON.stringify(pages));
await page.keyboard.press("Escape");
const thumbs = await get(page, () => [...document.querySelectorAll(".notelens-page-thumbnail canvas")].map(c => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4) seen.add(d[i] >> 4 << 8 | d[i + 1] >> 4 << 4 | d[i + 2] >> 4); return seen.size; }));
ok("cada página enseña su dibujo", thumbs.length === 3 && thumbs[0] > 6 && thumbs[1] > 6 && thumbs[2] <= 2, thumbs.join());
const boxes = await get(page, () => [...document.querySelectorAll(".notelens-page-item")].map(i => { const r = i.getBoundingClientRect(); return [r.left + r.width / 2, r.top + 40, r.left + 8]; }));
const third = await get(page, () => window.__view.data.pages[2].id);
await page.mouse.move(boxes[2][0], boxes[2][1]); await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(boxes[2][0] + (boxes[0][2] - boxes[2][0]) * i / 8, boxes[2][1] + (boxes[0][1] - boxes[2][1]) * i / 8);
await page.mouse.up(); await wait(60);
ok("arrastrarla la cambia de sitio", await get(page, (id) => window.__view.data.pages[0].id === id, third));
await get(page, () => window.__view.undo());
ok("y se deshace", await get(page, (id) => window.__view.data.pages[2].id === id, third));

// --- the actions by name ---
await get(page, () => { document.querySelector(".notelens-pages-panel").classList.add("hidden"); document.activeElement?.blur(); });
await page.keyboard.down("Control"); await page.keyboard.press("k"); await page.keyboard.up("Control");
await page.keyboard.type("isometr");
const first = await get(page, () => document.querySelector(".notelens-palette-item.is-active")?.textContent);
await page.keyboard.press("Enter");
ok("Ctrl+K encuentra y hace", (await get(page, () => window.__view.data.background)) === "isometric", first);

// --- tables ---
const tableId = await get(page, () => {
	const v = window.__view, id = "tab";
	v.goToDocumentPage(v.data.pages[2].id);
	v.data.tables.push({ id, pageId: v.data.activePageId, x: 300, y: 200, w: 420, h: 200, rows: 4, cols: 2, header: true, cells: [["Cosa", "Precio"], ["Pan", "2,5"], ["Arroz", "10"], ["Leche", "1"]] });
	v.renderAll();
	return id;
});
const cellMenu = (row, col) => get(page, (id, row, col) => { document.querySelectorAll(".menu").forEach(m => m.remove()); document.querySelectorAll(`[data-id="${id}"] .notelens-table-cell`)[row * 2 + col].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 500, clientY: 300 })); }, tableId, row, col);
await cellMenu(1, 1); await menu(page, "Sumar esta columna");
await cellMenu(1, 1); await menu(page, "de menor a mayor");
const cells = () => get(page, (id) => [...document.querySelectorAll(`[data-id="${id}"] .notelens-table-cell`)].map(c => c.value), tableId);
let shown = await cells();
ok("ordenar respeta el encabezado y deja el total al final", shown.join("|") === "Cosa|Precio|Leche|1|Pan|2,5|Arroz|10|Total|13,5", shown.join("|"));
const cell = await get(page, (id) => { const r = document.querySelectorAll(`[data-id="${id}"] .notelens-table-cell`)[3].getBoundingClientRect(); return [r.left + 20, r.top + 8]; }, tableId);
await get(page, () => window.__view.setTool("select"));
await page.mouse.click(cell[0], cell[1], { clickCount: 3 });
await page.keyboard.type("5"); await page.keyboard.press("Tab");
shown = await cells();
ok("el total se recalcula al cambiar un número", shown[9] === "17,5", shown.join("|"));

// --- pictures ---
await get(page, () => { const v = window.__view; v.data.texts.push({ id: "tx", pageId: v.data.activePageId, x: 300, y: 80, w: 300, h: 60, text: "Hola", fontSize: 40, color: "#ff0000", variant: "text" }); v.data.strokes.push({ id: "ink", pageId: v.data.activePageId, type: "pen", color: "#0000ff", width: 12, points: Array.from({ length: 20 }, (_, i) => ({ x: 300 + i * 20, y: 520, pressure: 0.6 })) }); v.renderAll(); return v.exportImage("save"); });
const png = await get(page, async () => {
	const name = Object.keys(window.__files).find(n => n.endsWith(".png"));
	if (!name) return null;
	const image = await createImageBitmap(new Blob([Uint8Array.from(window.__files[name])], { type: "image/png" }));
	const c = document.createElement("canvas"); c.width = image.width; c.height = image.height;
	const x = c.getContext("2d"); x.drawImage(image, 0, 0);
	const d = x.getImageData(0, 0, c.width, c.height).data; let red = 0, blue = 0, dark = 0;
	for (let i = 0; i < d.length; i += 4) { if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] < 60) red++; else if (d[i + 2] > 200 && d[i] < 60 && d[i + 1] < 60) blue++; else if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 110) dark++; }
	return { w: c.width, h: c.height, red, blue, dark, corner: [...d.slice(0, 3)] };
});
ok("la página se guarda como imagen con su texto, su tinta y su tabla", !!png && png.w > 900 && png.red > 500 && png.blue > 2000 && png.dark > 500 && png.corner.join() === "255,255,255", JSON.stringify(png));
if (process.env.SHOT) { const fs = await import("node:fs"); const raw = await get(page, () => window.__files[Object.keys(window.__files).find(n => n.endsWith(".png"))]); fs.writeFileSync(process.env.SHOT, Buffer.from(raw)); }

// --- arranging ---
await get(page, () => {
	const v = window.__view; v.addDocumentPage(); v.applyStarter; v.data.shapes.push(...[[300, 200], [420, 330], [350, 480]].map(([x, y], i) => ({ id: "s" + i, pageId: v.data.activePageId, kind: "rectangle", x, y, w: 80, h: 50, color: "#111827", width: 2, fillOpacity: 0 })));
	v.renderAll(); v.setSelectionMode("rect"); v.selectAll();
});
await get(page, () => document.querySelector(".notelens-selection-action[title^='Alinear']").click());
await menu(page, "Alinear a la izquierda");
ok("alinear pone las cosas en fila", (await get(page, () => window.__view.data.shapes.filter(s => /^s\d$/.test(s.id)).map(s => s.x).join())) === "300,300,300");

// --- review ---
await get(page, () => {
	const v = window.__view;
	for (const [i, t] of ["Uno", "Dos"].entries()) v.data.texts.push({ id: "c" + i, pageId: v.data.pages[i].id, x: 400, y: 300, w: 220, h: 50, text: t, fontSize: 20, color: "#111827", variant: "text", cover: true });
	v.renderAll(); v.syncToolbar();
});
ok("el botón de repasar dice cuántas tocan", (await get(page, () => document.querySelector(".notelens-due-count").textContent)) === "2");
await page.click(".notelens-review-btn"); await wait(500);
const press = (cls) => get(page, (cls) => document.querySelector(`.notelens-review-button.${cls}`)?.click(), cls);
ok("abre la página de la primera tarjeta", await get(page, () => window.__view.data.activePageId === window.__view.data.pages[0].id && !!document.querySelector(".is-study-current")));
await press("is-main"); ok("ver la respuesta la destapa", await get(page, () => !!document.querySelector('[data-id="c0"].is-revealed')));
await press("is-again"); await wait(50); await press("is-main"); await press("is-known"); await wait(50);
await press("is-main"); await press("is-known"); await wait(50);
const end = await get(page, () => ({ text: document.querySelector(".notelens-review-text").textContent, levels: ["c0", "c1"].map(id => window.__view.data.texts.find(t => t.id === id).study.level), due: document.querySelector(".notelens-due-count").classList.contains("hidden") }));
ok("la que se falla vuelve en la misma sesión y al final se cuenta", end.text.includes("1 de 2") && end.levels.join() === "1,1", JSON.stringify(end));
await press("is-main");
ok("hoy ya no queda ninguna", (await get(page, () => window.__view.dueStudyCards())) === 0 && await get(page, () => document.querySelector(".notelens-due-count").classList.contains("hidden")));
await page.close();

// --- a phone: the rails are sheets with names ---
const phone = await open(390, 844, true);
await phone.click(".notelens-tray-more[title='Insertar']"); await wait(80);
let sheet = await get(phone, () => { const d = document.querySelector(".notelens-insert-dock"), r = d.getBoundingClientRect(); return { on: getComputedStyle(d).display, names: [...d.querySelectorAll(".notelens-rail-name")].filter(n => n.getClientRects().length && n.scrollWidth <= n.clientWidth + 1).length, inside: r.top > 0 && r.bottom < innerHeight, tags: getComputedStyle(document.querySelector(".onenote-quick-tags")).display }; });
ok("en el móvil, + abre la hoja de insertar con nombres y etiquetas", sheet.on === "grid" && sheet.names === 14 && sheet.inside && sheet.tags === "flex", JSON.stringify(sheet));
await phone.click(".notelens-insert-dock .onenote-dock-btn"); await wait(80);
ok("elegir algo lo inserta y cierra la hoja", await get(phone, () => window.__view.data.texts.length === 1 && getComputedStyle(document.querySelector(".notelens-insert-dock")).display === "none"));
await browser.close();
if (!process.exitCode) console.log("todo correcto");
