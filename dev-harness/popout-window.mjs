// A board moved to a window of its own ("Move to new window") must work like in
// the main one: the pen, the keyboard, dragging and the panels.
// Run after npm run build: node dev-harness/popout-window.mjs
import puppeteer from "puppeteer-core";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await puppeteer.launch({
	executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
	headless: true,
	args: ["--allow-file-access-from-files", "--disable-web-security", "--hide-scrollbars", "--disable-popup-blocking"]
});
const ok = (label, cond, extra = "") => { console.log(`${cond ? "✓" : "✗"} ${label}${extra ? "  " + extra : ""}`); if (!cond) process.exitCode = 1; };

try {
	const main = await browser.newPage();
	main.on("pageerror", e => ok("sin errores de página", false, e.message));
	await main.setViewport({ width: 1200, height: 800 });
	await main.evaluateOnNewDocument(() => {
		window.__presetPlatform = { isMobile: false, isDesktop: true, isPhone: false, isIosApp: false };
		window.__presetSettings = { showAssistantPet: false };
	});
	await main.goto(pathToFileURL(path.join(here, "index.html")).href, { waitUntil: "load" });
	await main.waitForFunction(() => window.__ready || window.__bootError, { timeout: 20000 });

	const target = browser.waitForTarget(t => t.type() === "page" && t.opener() !== undefined && t !== main.target());
	await main.evaluate(() => {
		const pop = window.__pop = window.open("about:blank", "_blank", "width=1100,height=760");
		pop.document.head.innerHTML = `<link rel="stylesheet" href="${new URL("../styles.css", location.href)}">`;
		for (const style of document.querySelectorAll("style")) pop.document.head.append(pop.document.importNode(style, true));
		window.__installDom(pop);
		window.__migrate(window.__view.containerEl, pop);
	});
	const pop = await (await target).page();
	pop.on("pageerror", e => ok("sin errores en la ventana", false, e.message));
	await pop.setViewport({ width: 1100, height: 760 });
	await pop.bringToFront();
	await new Promise(r => setTimeout(r, 400));

	const drag = async (x0, y0, x1, y1) => {
		await pop.mouse.move(x0, y0);
		await pop.mouse.down();
		for (let i = 1; i <= 8; i++) await pop.mouse.move(x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8);
		await pop.mouse.up();
	};
	const strokes = () => main.evaluate(() => window.__view.data.strokes.map(s => s.points.length));

	await main.evaluate(() => window.__view.setTool("pen"));
	await drag(420, 420, 640, 500);
	let ink = await strokes();
	ok("el lápiz dibuja un trazo entero", ink.length === 1 && ink[0] > 4, JSON.stringify(ink));

	await pop.keyboard.down("Control"); await pop.keyboard.press("z"); await pop.keyboard.up("Control");
	ink = await strokes();
	ok("Ctrl+Z llega a la pizarra", ink.length === 0, JSON.stringify(ink));

	const table = await main.evaluate(() => {
		const v = window.__view;
		v.addStickyNote(); v.commitTextEditor();
		const tb = v.data.texts[0];
		v.setSelectionMode("rect"); v.clearSelection();
		const r = v.pageElement(tb.id).getBoundingClientRect();
		return { x: tb.x, at: [r.left + r.width / 2, r.top + r.height / 2] };
	});
	await drag(table.at[0], table.at[1], table.at[0] + 120, table.at[1] + 40);
	const moved = await main.evaluate(() => window.__view.data.texts[0].x);
	ok("un objeto se arrastra", Math.abs(moved - table.x) > 60, `${Math.round(table.x)} → ${Math.round(moved)}`);

	await main.evaluate(() => window.__view.toggleCalculator());
	const head = () => pop.evaluate(() => { const r = document.querySelector(".notelens-calculator-title").getBoundingClientRect(); return [r.left + 5, r.top + 5]; });
	const before = await head();
	await drag(before[0], before[1], before[0] - 150, before[1] + 60);
	const after = await head();
	ok("la calculadora se arrastra", Math.abs(after[0] - before[0] + 150) < 3, `${Math.round(after[0] - before[0])}`);

	await main.evaluate(() => { window.__view.toggleCalculator(); });
	await pop.setViewport({ width: 900, height: 620 });
	await new Promise(r => setTimeout(r, 400));
	const fit = await main.evaluate(() => [parseFloat(window.__view.renderer.canvas.style.width), window.__view.workspaceEl.getBoundingClientRect().width]);
	ok("la tinta sigue el tamaño de la ventana", Math.abs(fit[0] - fit[1]) < 2, JSON.stringify(fit));

	// And back home: "Move to main window" must hand everything back.
	await main.evaluate(() => { window.__migrate(window.__view.containerEl, window); window.__view.setTool("pen"); });
	await main.bringToFront();
	const count = (await strokes()).length;
	await main.mouse.move(300, 560); await main.mouse.down();
	for (let i = 1; i <= 8; i++) await main.mouse.move(300 + i * 20, 560);
	await main.mouse.up();
	ink = await strokes();
	ok("de vuelta a la ventana principal dibuja una sola vez", ink.length === count + 1, JSON.stringify(ink));
} finally {
	await browser.close();
}
