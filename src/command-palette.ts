import { setIcon } from "obsidian";
import { shieldPanel } from "./panels";
import { tr } from "./i18n";

export interface BoardCommand { icon: string; label: string; group: string; keys?: string; run: () => void }

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Commands whose words all start with, or contain, what was typed; the best matches first. */
export function matchCommands<T extends { label: string; group: string }>(commands: T[], query: string): T[] {
	const words = plain(query).split(/\s+/).filter(Boolean);
	if (!words.length) return commands;
	const scored: { command: T; score: number; index: number }[] = [];
	commands.forEach((command, index) => {
		const label = plain(command.label), all = `${label} ${plain(command.group)}`;
		if (!words.every(word => all.includes(word))) return;
		let score = 0;
		for (const word of words) score += label.startsWith(word) ? 3 : new RegExp(`\\b${word.replace(/[^a-z0-9]/g, "")}`).test(label) ? 2 : label.includes(word) ? 1 : 0;
		scored.push({ command, score, index });
	});
	return scored.sort((a, b) => b.score - a.score || a.index - b.index).map(entry => entry.command);
}

/** Everything the board can do, by its name: type a few letters and press Enter. */
export function createCommandPalette(container: HTMLElement, list: () => BoardCommand[]): { toggle: () => void; close: () => void; isOpen: () => boolean } {
	const veil = container.createDiv({ cls: "notelens-palette-veil hidden" });
	const panel = veil.createDiv({ cls: "notelens-palette" });
	shieldPanel(panel);
	const row = panel.createDiv({ cls: "notelens-palette-search" });
	setIcon(row.createSpan(), "search");
	const input = row.createEl("input", { type: "text" });
	input.placeholder = tr("¿Qué quieres hacer?");
	input.setAttr("aria-label", tr("Buscar una acción"));
	input.setAttr("spellcheck", "false");
	const results = panel.createDiv({ cls: "notelens-palette-list" });
	results.setAttr("role", "listbox");
	let shown: BoardCommand[] = [], items: HTMLElement[] = [], at = 0, all: BoardCommand[] = [];

	const mark = (index: number) => {
		at = items.length ? (index + items.length) % items.length : 0;
		items.forEach((item, i) => { item.toggleClass("is-active", i === at); item.setAttr("aria-selected", String(i === at)); });
		items[at]?.scrollIntoView({ block: "nearest" });
	};
	const close = () => { veil.addClass("hidden"); input.value = ""; input.blur(); };
	const run = (command: BoardCommand | undefined) => { if (!command) return; close(); command.run(); };
	const paint = () => {
		results.empty();
		items = [];
		shown = matchCommands(all, input.value);
		if (!shown.length) { results.createDiv({ cls: "notelens-palette-none", text: tr("Ninguna acción se llama así.") }); return; }
		let group = "";
		// Sorted by how well they match, groups would jump about: they are only named in the full list.
		const grouped = !input.value.trim();
		const ordered = grouped ? [...new Set(shown.map(c => c.group))].flatMap(name => shown.filter(c => c.group === name)) : shown;
		shown = ordered;
		for (const command of ordered) {
			if (grouped && command.group !== group) { group = command.group; results.createDiv({ cls: "notelens-palette-group", text: group }); }
			const item = results.createDiv({ cls: "notelens-palette-item" });
			item.setAttr("role", "option");
			setIcon(item.createSpan({ cls: "notelens-palette-icon" }), command.icon);
			item.createSpan({ cls: "notelens-palette-label", text: command.label });
			if (!grouped) item.createSpan({ cls: "notelens-palette-where", text: command.group });
			if (command.keys) item.createEl("kbd", { text: command.keys });
			const index = items.length;
			item.addEventListener("pointermove", () => { if (at !== index) mark(index); });
			item.addEventListener("click", () => run(command));
			items.push(item);
		}
		mark(0);
	};
	input.addEventListener("input", paint);
	input.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown") { event.preventDefault(); mark(at + 1); }
		else if (event.key === "ArrowUp") { event.preventDefault(); mark(at - 1); }
		else if (event.key === "Enter") { event.preventDefault(); run(shown[at]); }
		else if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")) { event.preventDefault(); event.stopPropagation(); close(); }
	});
	veil.addEventListener("pointerdown", (event) => { event.stopPropagation(); if (event.target === veil) { event.preventDefault(); close(); } });
	veil.addEventListener("wheel", (event) => event.stopPropagation(), { passive: true });
	return {
		toggle: () => {
			if (!veil.hasClass("hidden")) { close(); return; }
			all = list();
			veil.removeClass("hidden");
			paint();
			input.focus();
		},
		close,
		isOpen: () => !veil.hasClass("hidden")
	};
}
