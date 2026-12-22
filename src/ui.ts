import { Menu, setIcon } from "obsidian";
import { PAPERS, paperLayers } from "./paper";
import { setPenArt } from "./pen-art";
import type { BoardCommand } from "./command-palette";
import { BackgroundPattern, CanvasFont, DocumentPage, GridSize, ShapeKind, ViewportBookmark, PenStyle, Stroke } from "./types";
import { CANVAS_FONTS } from "./fonts";
import { CanvasRenderer } from "./renderer";
import { tr } from "./i18n";

/**
 * Callbacks each panel stashes on the element it was built into, so the view
 * can drive a panel again without keeping a reference to every one it created.
 */
export interface PanelHooks {
	__refresh?: () => void;
	__refreshToolbar?: () => void;
	__refreshNavigation?: () => void;
	__refreshPaperSettings?: () => void;
	__refreshFocusMode?: () => void;
	/** `focusId` scrolls the freshly drawn list to that entry. */
	__refreshTitle?: () => void;
	__refreshPages?: (focusId?: string) => void;
	__refreshBookmarks?: (focusId?: string) => void;
	__closePenPanel?: () => void;
	__closePages?: () => void;
	__closeBookmarks?: () => void;
	__clearActiveTag?: () => void;
	/** What the bars can do, by name, for the command palette. */
	__commands?: BoardCommand[];
	__closeSheets?: () => void;
}

/** Reaches those slots without an `any` cast. */
export function panelHooks(el: HTMLElement): HTMLElement & PanelHooks {
	return el;
}


export type ToolId = "select" | "hand" | "pen" | "highlighter" | "eraser" | "text" | "shape" | "place_badge";
/** "stroke" removes whole strokes; "partial" cuts only what the eraser touches. */
export type EraserMode = "stroke" | "partial";
/** Rectangle drag or a free-hand lasso, like OneNote's lasso select. */
export type SelectionMode = "rect" | "lasso";

export interface QuickTag {
	id: string;
	label: string;
	icon: string;
	color: string;
}

export const QUICK_TAGS: QuickTag[] = [
	{ id: "tag_star", label: "Importante", icon: "star", color: "#eab308" },
	{ id: "tag_question", label: "Duda", icon: "help-circle", color: "#a855f7" },
	{ id: "tag_idea", label: "Idea clave", icon: "lightbulb", color: "#facc15" },
	{ id: "tag_todo", label: "Tarea", icon: "check-square", color: "#22c55e" },
	{ id: "tag_hover", label: "Nota flotante", icon: "message-square", color: "#38bdf8" }
];

const TAG_HINTS: Record<string, string> = {
	tag_star: "Importante: márcalo para encontrarlo al repasar",
	tag_question: "Duda: algo que preguntar o aclarar",
	tag_idea: "Idea clave: el concepto que hay que recordar",
	tag_todo: "Tarea: pendiente con casilla; clic para completarla",
	tag_hover: "Nota flotante: un aviso que aparece al pasar el ratón"
};

export function quickTagById(id: string): QuickTag {
	return QUICK_TAGS.find(t => t.id === id) ?? QUICK_TAGS[0];
}

export const PALETTE_COLORS = [
	"#e5e7eb", "#f8fafc", "#93c5fd", "#38bdf8", "#22d3ee",
	"#34d399", "#86efac", "#fde047", "#fbbf24", "#fb923c",
	"#f87171", "#fb7185", "#c084fc", "#a78bfa", "#94a3b8", "#0f172a"
];

export const HIGHLIGHTER_COLORS = [
	"#facc15", "#fde047", "#bef264", "#86efac", "#5eead4",
	"#67e8f9", "#93c5fd", "#c4b5fd", "#f0abfc", "#fda4af"
];

const WIDTH_PRESETS = [1, 2, 3.5, 5, 8, 12, 18];

/** Pen nibs: icon shown on the ribbon, label and a one-line description for the panel. */
export const PEN_STYLES: { id: PenStyle; icon: string; label: string; hint: string }[] = [
	{ id: "ballpoint", icon: "pen", label: "Bolígrafo", hint: "Trazo limpio y uniforme; la presión lo afina un poco." },
	{ id: "pencil", icon: "pencil", label: "Lápiz", hint: "Grafito suave con grano, ideal para bocetos y apuntes rápidos." },
	{ id: "fountain", icon: "feather", label: "Pluma", hint: "Engorda cuando vas despacio y se afina al correr, como una plumilla." },
	{ id: "marker", icon: "pen-line", label: "Rotulador", hint: "Punta de fieltro: grosor constante, sin importar la presión." },
	{ id: "brush", icon: "brush", label: "Pincel", hint: "La presión manda y los extremos se afinan; con ratón queda caligráfico." }
];
export const penStyleById = (id: PenStyle) => PEN_STYLES.find(p => p.id === id) ?? PEN_STYLES[0];
const HIGHLIGHTER_WIDTHS = [12, 18, 24, 32, 40];
const TEXT_SIZES = [12, 16, 20, 28, 36, 48];
const TEXT_COLORS = ["#f8fafc", "#111827", "#38bdf8", "#ef4444", "#22c55e", "#a855f7", "#eab308", "#fb923c"];

const LINE_COLORS = ["#64748b", "#94a3b8", "#cbd5e1", "#93c5fd", "#2563eb", "#14b8a6", "#ef4444"];

/** Six boards and seven papers; any other colour comes from the last swatch. */
const PAGE_COLORS = [
	"#0b0e14", "#172033", "#052f3d", "#123229", "#2b1d3f", "#3a2028", "#ffffff",
	"#fff8ed", "#f2eadf", "#e8f2ff", "#e8f7ee", "#f7ecff", "#ffe8ee"
];

/** A name, what it does and a switch, in one line that can be pressed anywhere. */
function createSwitchRow(parent: HTMLElement, label: string, hint: string, isOn: () => boolean, set: (on: boolean) => void): () => void {
	const row = parent.createEl("button", { cls: "notelens-switch-row", type: "button", attr: { role: "switch" } });
	const copy = row.createSpan({ cls: "notelens-switch-copy" });
	copy.createSpan({ cls: "notelens-switch-name", text: label });
	if (hint) copy.createSpan({ cls: "notelens-switch-hint", text: hint });
	row.createSpan({ cls: "notelens-switch" });
	const sync = () => { row.toggleClass("is-on", isOn()); row.setAttr("aria-checked", String(isOn())); };
	row.onclick = () => { set(!isOn()); sync(); };
	sync();
	return sync;
}

/** Tools that open the contextual options panel. */
const TOOLS_WITH_PANEL: ToolId[] = ["select", "pen", "highlighter", "eraser", "text", "shape"];

/** UI surface the panels need from the view. */
export interface ToolbarHost {
	currentTool: ToolId;
	strokeColor: string;
	penColorHex: string;
	highlighterColor: string;
	strokeWidth: number;
	strokeIntensity: number;
	penStyle: PenStyle;
	highlighterColorHex: string;
	highlighterWidth: number;
	highlighterIntensity: number;
	eraserSize: number;
	eraserMode: EraserMode;
	selectionMode: SelectionMode;
	textSize: number;
	textColor: string;
	textFont: CanvasFont;
	shapeKind: ShapeKind;
	shapeFillColor: string;
	shapeFillOpacity: number;
	shapeFillEnabled: boolean;
	background: BackgroundPattern;
	marginEnabled: boolean;
	backgroundColor: string;
	lineColor: string;
	gridSize: GridSize;
	recentColors: string[];
	setTool(tool: ToolId): void;
	setPenColor(hex: string): void;
	setHighlighterColor(hex: string): void;
	setStrokeWidth(w: number): void;
	setPenStyle(style: PenStyle): void;
	setStrokeIntensity(v: number): void;
	setEraserSize(v: number): void;
	setEraserMode(mode: EraserMode): void;
	eraserOnly: "all" | "highlighter";
	setEraserOnly(only: "all" | "highlighter"): void;
	eraserReturns: boolean;
	setEraserReturns(on: boolean): void;
	/** Wipes the ink of the page the rubber is allowed to take. */
	eraseAllInk(): void;
	setSelectionMode(mode: SelectionMode): void;
	fitToContent(): void;
	toggleTagSummary(): void;
	setTextSize(v: number): void;
	setTextColor(hex: string): void;
	setTextFont(font: CanvasFont): void;
	setShapeKind(kind: ShapeKind): void;
	setShapeFillColor(hex: string): void;
	setShapeFillOpacity(opacity: number): void;
	setShapeFillEnabled(enabled: boolean): void;
	setBackground(p: BackgroundPattern): void;
	setMarginEnabled(enabled: boolean): void;
	/** Opens NoteLens's own tab in Obsidian's settings window. */
	openPluginSettings(): void;
	setBackgroundColor(hex: string): void;
	setLineColor(hex: string): void;
	setGridSize(size: GridSize): void;
	/** New boards start with the paper of this one. */
	usePaperByDefault(): void;
	insertMathBlock(): void;
	toggleCalculator(): void;
	isCalculatorOpen(): boolean;
	resetView(): void;
	undo(): void;
	redo(): void;
	insertPdf(): void;
	insertVideo(): void;
	insertImage(): void;
	insertFile(): void;
	insertLink(): void;
	insertChart(): void;
	toggleNavigator(): void;
	isNavigatorOpen(): boolean;
	uploadFileFromDevice(): Promise<void>;
	insertNewOffice(kind: "docx" | "pptx", variant?: string): Promise<void>;
	insertTable(): void;
	insertCodeBlock(): void;
	startDictation(): void;
	toggleRecorder(): void;
	isRecorderOpen(): boolean;
	toggleRuler(): void;
	isRulerVisible(): boolean;
	isStraightLineOn(): boolean;
	toggleStraightLine(): void;
	getBoardTitle(): string;
	fingerDrawsOn(): boolean;
	toggleFingerDraws(): void;
	addViewportBookmark(): void;
	getViewportBookmarks(): ViewportBookmark[];
	goToViewportBookmark(id: string): void;
	renameViewportBookmark(id: string, label: string): void;
	deleteViewportBookmark(id: string): void;
	getDocumentPages(): DocumentPage[];
	getActivePageId(): string;
	getPageTitle(id?: string): string;
	addDocumentPage(): void;
	goToDocumentPage(id: string): void;
	renameDocumentPage(id: string, title: string): void;
	deleteDocumentPage(id: string): void;
	toggleA4Guides(): void;
	getTrayInks(): (string | null)[];
	useTrayInk(index: number): void;
	activeTrayInk(): number;
	duplicateDocumentPage(id: string): void;
	moveDocumentPage(id: string, to: number): void;
	drawPageThumbnail(id: string, canvas: HTMLCanvasElement, width: number, height: number): void;
	exportImage(to: "copy" | "save", onlySelection?: boolean): Promise<void>;
	toggleReview(): void;
	isReviewOpen(): boolean;
	dueStudyCards(): number;
	togglePalette(): void;
	getA4GuidesEnabled(): boolean;
	exportA4Pdf(): Promise<void>;
	exportSharePackage(): Promise<void>;
	importSharePackage(): Promise<void>;
	translateText(): void;
	isTranslatorOpen(): boolean;
	addStickyNote(): void;
	zoomIn(): void;
	zoomOut(): void;
	getZoomPercent(): number;
	toggleFocusMode(): void;
	getFocusModeEnabled(): boolean;
	toggleMiniMap(): void;
	getMiniMapVisible(): boolean;
	toggleFullscreen(): void;
	isFullscreen(): boolean;
}

/** UI overlays must never let clicks fall through to the canvas. */
function shield(el: HTMLElement): void {
	el.addEventListener("pointerdown", (e) => e.stopPropagation());
	el.addEventListener("pointerup", (e) => e.stopPropagation());
	el.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
}

/** Accent-insensitive text used by the large-document navigator panels. */
export function normalizePanelSearch(value: string): string {
	return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().trim();
}

export function matchesPanelSearch(query: string, ...values: Array<string | number | undefined>): boolean {
	const needle = normalizePanelSearch(query);
	if (!needle) return true;
	const haystack = normalizePanelSearch(values.filter(value => value !== undefined).join(" "));
	return needle.split(/\s+/).every(term => haystack.includes(term));
}

/** Shared compact search field for pages, bookmarks and the tag summary. */
export function createPanelSearch(
	parent: HTMLElement,
	placeholder: string,
	initialValue: string,
	onChange: (query: string) => void
): { input: HTMLInputElement; clear: () => void; setCount: (visible: number, total: number) => void } {
	const row = parent.createDiv({ cls: "notelens-panel-search" });
	row.setAttr("role", "search");
	setIcon(row.createSpan({ cls: "notelens-panel-search-icon" }), "search");
	const input = row.createEl("input", { cls: "notelens-panel-search-input", type: "search" });
	input.placeholder = placeholder;
	input.value = initialValue;
	input.setAttr("aria-label", placeholder.replace("…", ""));
	input.setAttr("autocomplete", "off");
	input.setAttr("spellcheck", "false");
	const count = row.createSpan({ cls: "notelens-panel-search-count" });
	count.setAttr("aria-live", "polite");
	const clearButton = row.createEl("button", { cls: "notelens-panel-search-clear" });
	setIcon(clearButton, "x");
	clearButton.title = tr("Limpiar búsqueda");
	clearButton.setAttr("aria-label", tr("Limpiar búsqueda"));

	const notify = () => {
		clearButton.toggleClass("hidden", !input.value);
		onChange(input.value);
	};
	const clear = () => {
		if (!input.value) return;
		input.value = "";
		notify();
		input.focus();
	};
	input.addEventListener("input", notify);
	input.addEventListener("keydown", event => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		event.stopPropagation();
		if (input.value) clear(); else input.blur();
	});
	clearButton.addEventListener("pointerdown", event => event.preventDefault());
	clearButton.onclick = clear;
	clearButton.toggleClass("hidden", !input.value);

	return {
		input,
		clear,
		setCount: (visible, total) => {
			count.setText(normalizePanelSearch(input.value) ? `${visible}/${total}` : String(total));
			count.title = tr("{p0} de {p1} elementos visibles", { p0: visible, p1: total });
		}
	};
}

// ---------------------------------------------------------------------------
// Main toolbar
// ---------------------------------------------------------------------------

export function createToolbar(host: ToolbarHost, container: HTMLElement): void {
	const bar = container.createDiv({ cls: "onenote-ribbon-dock" });
	shield(bar);
	const toolButtons = new Map<ToolId, HTMLElement>();

	const tools: { id: ToolId; icon: string; title: string }[] = [
		{ id: "select", icon: "mouse-pointer-2", title: tr("Seleccionar (V) — arrastra para seleccionar en rectángulo") },
		{ id: "hand", icon: "hand", title: tr("Mano (M) — arrastra con el lápiz o el dedo para moverte por la pizarra") },
		{ id: "pen", icon: "pencil", title: tr("Lápiz (P) — opciones al pulsar de nuevo") },
		{ id: "highlighter", icon: "highlighter", title: tr("Subrayador (H) — opciones al pulsar de nuevo") },
		{ id: "eraser", icon: "eraser", title: tr("Borrador (E) — opciones al pulsar de nuevo") },
		{ id: "text", icon: "type", title: tr("Cuadro de texto (T) — opciones al pulsar de nuevo") },
		{ id: "shape", icon: "shapes", title: tr("Formas (S) — líneas, flechas, rectángulos y elipses") }
	];

	// Contextual options panel (created before the buttons reference it)
	const panel = createOptionsPanel(host, container, () => closePanel());
	let panelOpen = false;
	function openPanel(): void {
		panelOpen = true;
		panel.toggleClass("hidden", false);
		panelHooks(panel).__refresh?.();
	}
	function closePanel(): void {
		panelOpen = false;
		panel.toggleClass("hidden", true);
	}

	for (const t of tools) {
		const btn = bar.createEl("button", {
			cls: `onenote-dock-btn ${TOOLS_WITH_PANEL.includes(t.id) ? "has-options" : ""} ${host.currentTool === t.id ? "active" : ""}`
		});
		btn.setAttr("data-tool", t.id);
		if (t.id === "pen") setPenArt(btn, host.penStyle);
		else if (t.id === "highlighter" || t.id === "eraser") setPenArt(btn, t.id);
		else setIcon(btn, t.icon);
		btn.toggleClass("is-drawn", ["pen", "highlighter", "eraser"].includes(t.id));
		btn.title = t.title;
		btn.onclick = () => {
			const reopening = host.currentTool === t.id;
			const wasOpen = panelOpen;
			host.setTool(t.id);
			refreshActive();
			if (TOOLS_WITH_PANEL.includes(t.id)) {
				// Selecting a tool leaves the canvas clear; pressing it again shows its options.
				if (reopening) { if (wasOpen) closePanel(); else openPanel(); }
				else closePanel();
			} else {
				closePanel();
			}
		};
		toolButtons.set(t.id, btn);
	}

	// The finger chooses between drawing and moving the board. Keep it beside
	// the drawing tools, rather than in the distant document utilities row.
	const fingerBtn = bar.createEl("button", { cls: "onenote-dock-btn notelens-finger-tool" });
	bar.insertBefore(fingerBtn, toolButtons.get("pen")!);
	const paintFinger = () => {
		const on = host.fingerDrawsOn();
		setIcon(fingerBtn, on ? "pencil" : "hand");
		fingerBtn.title = on
			? tr("El dedo dibuja. Pulsa para que mueva la pizarra.")
			: tr("El dedo mueve la pizarra. Pulsa para dibujar con él.");
		fingerBtn.setAttr("aria-label", fingerBtn.title);
		fingerBtn.toggleClass("active", on);
	};
	paintFinger();
	fingerBtn.toggleClass("hidden", !(navigator.maxTouchPoints > 0));
	fingerBtn.onclick = () => { host.toggleFingerDraws(); paintFinger(); };

	function refreshActive(): void {
		bar.setAttr("data-active-tool", host.currentTool);
		for (const [id, btn] of toolButtons) {
			btn.toggleClass("active", id === host.currentTool);
		}
		const penBtn = toolButtons.get("pen");
		if (penBtn && penBtn.getAttr("data-nib") !== host.penStyle) {
			const nib = penStyleById(host.penStyle);
			setPenArt(penBtn, nib.id);
			penBtn.setAttr("data-nib", nib.id);
			penBtn.title = tr("{p0} (P) — opciones al pulsar de nuevo", { p0: tr(nib.label) });
		}
	}
	refreshActive();

	// The inks at hand: one touch changes the colour, another on the same one opens the rest.
	bar.createDiv({ cls: "onenote-divider" });
	const inkRow = bar.createDiv({ cls: "notelens-tray-inks" });
	const paintInks = () => {
		const inks = host.getTrayInks(), active = host.activeTrayInk();
		while (inkRow.childElementCount > inks.length) inkRow.lastElementChild?.remove();
		inks.forEach((hex, index) => {
			let dot = inkRow.children[index] as HTMLElement | undefined;
			if (!dot) {
				dot = inkRow.createEl("button", { cls: "notelens-tray-ink" });
				dot.onclick = () => {
					if (host.activeTrayInk() === index && TOOLS_WITH_PANEL.includes(host.currentTool)) { if (panelOpen) closePanel(); else openPanel(); return; }
					host.useTrayInk(index);
				};
			}
			dot.toggleClass("is-auto", hex === null);
			dot.style.setProperty("--ink", hex ?? "");
			dot.toggleClass("active", index === active);
			dot.title = hex === null ? tr("Tinta automática: oscura en papel claro y clara en papel oscuro") : tr("Usar este color. Púlsalo otra vez para elegir otro.");
			dot.setAttr("aria-label", dot.title);
		});
	};
	const colorDot = bar.createDiv({ cls: "onenote-color-dot onenote-current-color" });
	colorDot.title = tr("Color y opciones del lápiz");
	const syncDot = () => {
		const activeHex = host.currentTool === "highlighter"
			? host.highlighterColorHex
			: host.currentTool === "text"
				? host.textColor
				: host.penColorHex;
		colorDot.style.backgroundColor = activeHex;
		bar.style.setProperty("--active-ink", activeHex);
		toolButtons.get("pen")?.style.setProperty("--ink", host.penColorHex);
		toolButtons.get("highlighter")?.style.setProperty("--ink", host.highlighterColorHex);
		paintInks();
	};
	syncDot();
	colorDot.onclick = () => {
		if (panelOpen) closePanel();
		else { if (!TOOLS_WITH_PANEL.includes(host.currentTool)) host.setTool("pen"); refreshActive(); openPanel(); }
	};

	bar.createDiv({ cls: "onenote-divider" });

	const undoBtn = bar.createEl("button", { cls: "onenote-dock-btn" });
	setIcon(undoBtn, "undo-2");
	undoBtn.title = tr("Deshacer (Ctrl+Z)");
	undoBtn.onclick = () => host.undo();

	const redoBtn = bar.createEl("button", { cls: "onenote-dock-btn" });
	setIcon(redoBtn, "redo-2");
	redoBtn.title = tr("Rehacer (Ctrl+Shift+Z)");
	redoBtn.onclick = () => host.redo();

	// On a narrow board the two side rails are sheets, opened from here.
	const commands: BoardCommand[] = [];
	type RailItem = { icon: string; name: string; title: string; run: (event: MouseEvent) => void; cls?: string } | null;
	const buildRail = (cls: string, group: string, items: RailItem[]): HTMLElement[] => {
		const rail = container.createDiv({ cls });
		shield(rail);
		const buttons: HTMLElement[] = [];
		for (const item of items) {
			if (!item) { rail.createDiv({ cls: "onenote-divider" }); continue; }
			const btn = rail.createEl("button", { cls: `onenote-dock-btn ${item.cls ?? ""}`.trim() });
			setIcon(btn, item.icon);
			btn.createSpan({ cls: "notelens-rail-name", text: item.name });
			btn.title = item.title;
			btn.setAttr("aria-label", item.title);
			const run = (event: MouseEvent) => { closeSheets(); item.run(event); };
			btn.onclick = run;
			buttons.push(btn);
			commands.push({ icon: item.icon, label: item.title.split(":")[0].split(" (")[0], group, run: () => btn.click() });
		}
		return buttons;
	};
	const sheets: { button: HTMLElement; rail: () => HTMLElement | null; cls: string }[] = [];
	const closeSheets = () => { for (const sheet of sheets) { container.removeClass(sheet.cls); sheet.button.removeClass("active"); sheet.button.setAttr("aria-expanded", "false"); } };
	bar.createDiv({ cls: "onenote-divider notelens-tray-more" });
	for (const [cls, icon, title, selector] of [
		["is-insert-open", "plus", tr("Insertar"), ".notelens-insert-dock"],
		["is-tools-open", "ellipsis", tr("Más herramientas"), ".notelens-document-dock"]
	] as const) {
		const button = bar.createEl("button", { cls: "onenote-dock-btn notelens-tray-more" });
		setIcon(button, icon);
		button.title = title;
		button.setAttr("aria-label", title);
		button.setAttr("aria-expanded", "false");
		button.onclick = () => {
			const opening = !container.hasClass(cls);
			closeSheets();
			closePanel();
			container.toggleClass(cls, opening);
			button.toggleClass("active", opening);
			button.setAttr("aria-expanded", String(opening));
		};
		sheets.push({ button, rail: () => container.querySelector<HTMLElement>(selector), cls });
	}
	container.addEventListener("pointerdown", (event) => {
		const target = event.target as Node;
		if (sheets.some(sheet => sheet.button.contains(target) || sheet.rail()?.contains(target))) return;
		if ((event.target as HTMLElement).closest(".onenote-quick-tags")) return;
		closeSheets();
	}, { capture: true });

	// Three groups, by where the thing comes from: what the vault or the device
	// already holds, what you make here on the board, and the two that act on
	// what is already on it.
	const newDocument = (event: MouseEvent) => {
		const menu = new Menu();
		menu.addItem(item => item.setTitle(tr("Documento de Word")).setIcon("file-text").onClick(() => void host.insertNewOffice("docx")));
		menu.addItem(item => item.setTitle(tr("Presentación de PowerPoint")).setIcon("presentation").onClick(() => void host.insertNewOffice("pptx")));
		menu.showAtMouseEvent(event);
	};
	const insertButtons = buildRail("notelens-insert-dock", tr("Insertar"), [
		{ icon: "sticky-note", name: tr("Nota"), title: tr("Nueva nota adhesiva"), run: () => host.addStickyNote() },
		{ icon: "table-2", name: tr("Tabla"), title: tr("Insertar tabla"), run: () => host.insertTable() },
		{ icon: "sigma", name: tr("Ecuación"), title: tr("Insertar ecuación: escríbela a mano y se convierte sola, o teclea la notación. También vale $x^2$ dentro de cualquier texto"), run: () => host.insertMathBlock() },
		{ icon: "bar-chart-3", name: tr("Gráfico"), title: tr("Insertar gráfico: barras, líneas, circular, dispersión o función y = f(x)"), run: () => host.insertChart() },
		{ icon: "code-2", name: tr("Código"), title: tr("Insertar bloque de código"), run: () => host.insertCodeBlock() },
		{ icon: "file-plus-2", name: tr("Word o PPT"), title: tr("Documento nuevo") + ": Word / PowerPoint", run: newDocument },
		null,
		{ icon: "file-text", name: tr("PDF"), title: tr("Insertar PDF de la bóveda"), run: () => host.insertPdf() },
		{ icon: "image-plus", name: tr("Imagen"), title: tr("Insertar imagen de la bóveda"), run: () => host.insertImage() },
		{ icon: "play-circle", name: tr("Vídeo"), title: tr("Insertar vídeo: YouTube, TikTok, Instagram, X, Vimeo, Dailymotion, Loom… o un archivo de vídeo local"), run: () => host.insertVideo() },
		{ icon: "paperclip", name: tr("Archivo"), title: tr("Adjuntar cualquier archivo de la bóveda"), run: () => host.insertFile() },
		{ icon: "link", name: tr("Enlace"), title: tr("Enlazar una nota o pizarra de la bóveda"), run: () => host.insertLink() },
		{ icon: "upload", name: tr("Subir"), title: tr("Subir archivo desde el dispositivo"), run: () => void host.uploadFileFromDevice() },
		null,
		{ icon: "mic", name: tr("Grabar"), title: tr("Grabar audio: se guarda como MP3 y se añade a la pizarra"), run: () => host.toggleRecorder() },
		{ icon: "languages", name: tr("Traducir"), title: tr("Traducir texto"), run: () => host.translateText() }
	]);
	const [recorderBtn, translateBtn] = insertButtons.slice(-2);

	// Three groups again: what helps you draw on the page, what you look things
	// up with, and what goes in and out of the vault.
	const [rulerBtn, straightBtn, a4Btn, reviewBtn, , navBtn, calcBtn] = buildRail("notelens-document-dock", tr("Herramientas"), [
		{ icon: "ruler", name: tr("Regla"), title: tr("Mostrar regla inteligente"), run: () => host.toggleRuler() },
		// Shift, for a hand that has no keyboard to hold it down with. It is a
		// switch rather than a press: holding a button with one thumb while the
		// other hand draws is more than a tablet asks of anyone. It sits beside the
		// ruler because it is the same kind of help.
		{ icon: "slash", name: tr("Recta"), title: tr("Líneas rectas"), cls: "notelens-straight-btn", run: () => { host.toggleStraightLine(); paintStraight(); } },
		{ icon: "file-stack", name: tr("Guías A4"), title: tr("Mostrar guías de página A4"), run: () => host.toggleA4Guides() },
		null,
		{ icon: "graduation-cap", name: tr("Repasar"), title: tr("Repasar las tarjetas tapadas"), cls: "notelens-review-btn", run: () => host.toggleReview() },
		{ icon: "bookmark-plus", name: tr("Marcar"), title: tr("Guardar marcador de sección"), run: () => host.addViewportBookmark() },
		{ icon: "folder-tree", name: tr("Bóveda"), title: tr("Navegar entre las pizarras y notas de la bóveda"), run: () => host.toggleNavigator() },
		{ icon: "calculator", name: tr("Calcular"), title: tr("Calculadora científica"), run: () => host.toggleCalculator() },
		null,
		{ icon: "file-down", name: tr("A PDF"), title: tr("Exportar a PDF A4"), run: () => void host.exportA4Pdf() },
		{ icon: "image-down", name: tr("A imagen"), title: tr("Guardar la página como imagen PNG"), run: () => void host.exportImage("save") },
		{ icon: "share-2", name: tr("Compartir"), title: tr("Exportar paquete editable de NoteLens"), run: () => void host.exportSharePackage() },
		{ icon: "package-open", name: tr("Importar"), title: tr("Importar paquete editable de NoteLens"), run: () => void host.importSharePackage() }
	]);
	const dueCount = reviewBtn.createSpan({ cls: "notelens-due-count hidden" });
	// A keyboard already has the key, so the button is only for what has none.
	straightBtn.toggleClass("hidden", !(navigator.maxTouchPoints > 0));
	const paintStraight = () => {
		const on = host.isStraightLineOn();
		straightBtn.toggleClass("active", on);
		straightBtn.title = on
			? tr("Líneas rectas activadas: todo lo que dibujes saldrá recto. Pulsa para desactivarlas.")
			: tr("Líneas rectas: púlsalo y todo lo que dibujes saldrá recto, como Mayús en el ordenador.");
		straightBtn.setAttr("aria-label", straightBtn.title);
		straightBtn.setAttr("aria-pressed", String(on));
	};
	paintStraight();

	panelHooks(container).__commands = [
		...tools.map(t => ({ icon: t.icon, label: t.title.split(" (")[0], keys: /\(([A-Z])\)/.exec(t.title)?.[1], group: tr("Dibujar"), run: () => toolButtons.get(t.id)?.click() })),
		{ icon: "undo-2", label: tr("Deshacer"), keys: "Ctrl+Z", group: tr("Editar"), run: () => host.undo() },
		{ icon: "redo-2", label: tr("Rehacer"), keys: "Ctrl+Y", group: tr("Editar"), run: () => host.redo() },
		...commands
	];
	panelHooks(container).__closeSheets = closeSheets;

	panelHooks(container).__refreshToolbar = () => {
		refreshActive();
		syncDot();
		rulerBtn.toggleClass("active", host.isRulerVisible());
		paintStraight();
		paintFinger();
		calcBtn.toggleClass("active", host.isCalculatorOpen());
		navBtn.toggleClass("active", host.isNavigatorOpen());
		recorderBtn.toggleClass("active", host.isRecorderOpen());
		translateBtn.toggleClass("active", host.isTranslatorOpen());
		a4Btn.toggleClass("active", host.getA4GuidesEnabled());
		reviewBtn.toggleClass("active", host.isReviewOpen());
		const due = host.dueStudyCards();
		dueCount.setText(String(due));
		dueCount.toggleClass("hidden", due === 0);
	};
	panelHooks(container).__closePenPanel = () => closePanel();
}

/**
 * Names the note the board belongs to, beside the pages and bookmarks it is
 * organised with. Obsidian writes the name on the tab, but a board opened
 * full screen on a tablet has no tab to read it from, and a vault of boards
 * that all look alike needs to say which one is on the glass.
 */
export function createBoardTitle(host: ToolbarHost, container: HTMLElement): void {
	const plaque = container.createDiv({ cls: "notelens-board-title" });
	shield(plaque);
	setIcon(plaque.createSpan({ cls: "notelens-board-title-icon" }), "file-text");
	const name = plaque.createSpan({ cls: "notelens-board-title-name" });
	const page = plaque.createSpan({ cls: "notelens-board-title-page" });

	const refresh = () => {
		const board = host.getBoardTitle();
		name.setText(board);
		// The page only earns its half of the plaque once there is more than one.
		const pages = host.getDocumentPages();
		const pageTitle = pages.length > 1 ? host.getPageTitle() : "";
		page.setText(pageTitle);
		page.toggleClass("hidden", !pageTitle);
		plaque.title = pageTitle ? tr("{p0} — {p1}", { p0: board, p1: pageTitle }) : board;
	};
	refresh();
	panelHooks(container).__refreshTitle = refresh;
}

/** Always-visible navigation, kept separate from drawing controls. */
export function createNavigationControls(host: ToolbarHost, container: HTMLElement): void {
	const controls = container.createDiv({ cls: "notelens-navigation-controls" });
	shield(controls);

	const zoomOut = controls.createEl("button", { cls: "notelens-nav-btn" });
	setIcon(zoomOut, "minus");
	zoomOut.title = tr("Alejar");
	zoomOut.onclick = () => host.zoomOut();

	const zoomLabel = controls.createEl("button", { cls: "notelens-zoom-label" });
	zoomLabel.title = tr("Restablecer zoom");
	zoomLabel.onclick = () => host.resetView();

	const zoomIn = controls.createEl("button", { cls: "notelens-nav-btn" });
	setIcon(zoomIn, "plus");
	zoomIn.title = tr("Acercar");
	zoomIn.onclick = () => host.zoomIn();

	const reset = controls.createEl("button", { cls: "notelens-nav-btn notelens-nav-reset" });
	setIcon(reset, "maximize");
	reset.title = tr("Restablecer vista");
	reset.onclick = () => host.resetView();

	const fit = controls.createEl("button", { cls: "notelens-nav-btn notelens-nav-fit" });
	setIcon(fit, "scan");
	fit.title = tr("Ajustar la vista a todo el contenido");
	fit.onclick = () => host.fitToContent();

	const map = controls.createEl("button", { cls: "notelens-nav-btn notelens-nav-map" });
	setIcon(map, "map");
	map.title = tr("Mostrar u ocultar el minimapa");
	map.onclick = () => host.toggleMiniMap();

	const full = controls.createEl("button", { cls: "notelens-nav-btn notelens-nav-fullscreen" });
	setIcon(full, "maximize-2");
	full.title = tr("Pizarra a pantalla completa (Esc para salir)");
	full.onclick = () => host.toggleFullscreen();

	const palette = controls.createEl("button", { cls: "notelens-nav-btn notelens-nav-palette" });
	setIcon(palette, "command");
	palette.title = tr("Todas las acciones, por su nombre (Ctrl+K)");
	palette.setAttr("aria-label", palette.title);
	palette.onclick = () => host.togglePalette();

	const help = controls.createEl("button", { cls: "notelens-nav-btn notelens-nav-help" });
	setIcon(help, "keyboard");
	help.title = tr("Atajos de teclado");
	const shortcuts = createShortcutsPanel(container);
	help.onclick = () => { shortcuts.toggle(); help.toggleClass("active", shortcuts.isOpen()); };

	const refresh = () => {
		zoomLabel.setText(`${host.getZoomPercent()}%`);
		map.toggleClass("active", host.getMiniMapVisible());
		full.toggleClass("active", host.isFullscreen());
		full.empty();
		setIcon(full, host.isFullscreen() ? "minimize-2" : "maximize-2");
	};
	refresh();
	panelHooks(container).__refreshNavigation = refresh;
}

/** Overlay listing every keyboard and mouse shortcut. */
function createShortcutsPanel(container: HTMLElement): { toggle: () => void; isOpen: () => boolean } {
	const panel = container.createDiv({ cls: "notelens-shortcuts hidden" });
	shield(panel);
	const header = panel.createDiv({ cls: "notelens-shortcuts-header" });
	header.createSpan({ text: tr("Atajos") });
	const closeBtn = header.createEl("button", { cls: "notelens-embed-close" });
	setIcon(closeBtn, "x");
	const groups: [string, [string, string][]][] = [
		["Herramientas", [["V", "Seleccionar"], ["L", "Lazo"], ["M", "Mano: arrastra para moverte por la pizarra"], ["P", "Lápiz (pulsa de nuevo: bolígrafo, lápiz, pluma, rotulador, pincel)"], ["H", "Subrayador"], ["E", "Goma"], ["T", "Texto"], ["S", "Formas"]]],
		["Edición", [["Ctrl+Z / Ctrl+Y", "Deshacer / rehacer"], ["Ctrl+A", "Seleccionar todo"], ["Ctrl+D", "Duplicar selección"], ["Ctrl+C / X / V", "Copiar, cortar y pegar"], ["Supr", "Borrar selección"], ["Flechas", "Mover selección (Shift: ×10)"], ["Ctrl+F", "Buscar en la pizarra"], ["Ctrl+K", "Todas las acciones, por su nombre"]]],
		["Dibujo y texto", [["Shift + lápiz", "Línea recta"], ["Doble clic", "Nuevo cuadro de texto"], ["Doble clic en objeto", "Editar tabla, fórmula o gráfico"], ["Asa circular", "Girar la selección (Shift: 15°)"], ["Tab", "Indentar en el editor"], ["Ctrl+Enter / Esc", "Terminar de editar"], ["$…$", "Fórmula LaTeX en un texto"], ["```lang", "Convertir en bloque de código"]]],
		["Vista", [["Rueda", "Desplazar (Shift: horizontal)"], ["Ctrl + rueda", "Zoom"], ["Alt + arrastrar", "Mover la página"], ["Botón del lápiz", "Mover la página sin cambiar de herramienta"], ["Dos dedos", "Mover la página y hacer zoom"], ["Esc", "Cerrar paneles"]]]
	];
	const body = panel.createDiv({ cls: "notelens-shortcuts-body" });
	for (const [title, rows] of groups) {
		const group = body.createDiv({ cls: "notelens-shortcuts-group" });
		group.createDiv({ cls: "notelens-panel-label", text: tr(title) });
		for (const [keys, label] of rows) {
			const row = group.createDiv({ cls: "notelens-shortcut" });
			row.createEl("kbd", { text: tr(keys) });
			row.createSpan({ text: tr(label) });
		}
	}
	let open = false;
	const toggle = () => { open = !open; panel.toggleClass("hidden", !open); };
	closeBtn.onclick = toggle;
	return { toggle, isOpen: () => open };
}

/** Compact section navigator for saved camera positions. */
export function createBookmarksControl(host: ToolbarHost, container: HTMLElement): void {
	const dock = container.createDiv({ cls: "notelens-bookmarks-dock" });
	shield(dock);
	const toggle = dock.createEl("button", { cls: "notelens-bookmarks-toggle" });
	setIcon(toggle, "book-open-check");
	toggle.title = tr("Marcadores de sección");
	const panel = dock.createDiv({ cls: "notelens-bookmarks-panel hidden" });
	const panelHeader = panel.createDiv({ cls: "notelens-bookmarks-header" });
	panelHeader.createSpan({ text: tr("Marcadores") });
	const headerButtons = panelHeader.createDiv({ cls: "notelens-bookmarks-header-buttons" });
	const add = headerButtons.createEl("button", { cls: "notelens-table-control" });
	setIcon(add, "plus");
	add.title = tr("Guardar posición actual");
	let clearSearch = () => {};
	add.onclick = () => { clearSearch(); host.addViewportBookmark(); };
	const closeBookmarks = headerButtons.createEl("button", { cls: "notelens-embed-close" });
	setIcon(closeBookmarks, "x");
	closeBookmarks.title = tr("Cerrar");
	closeBookmarks.onclick = () => panel.addClass("hidden");
	let searchQuery = "";
	let refresh: (renameId?: string) => void = () => {};
	const search = createPanelSearch(panel, "Buscar marcadores…", searchQuery, query => {
		searchQuery = query;
		refresh();
	});
	clearSearch = search.clear;
	// Page filter: "todas" by default, or just one page of the notebook.
	let pageFilter: string | null = null;
	const pageFilterRow = panel.createDiv({ cls: "notelens-panel-page-filter" });
	const pageFilterSelect = pageFilterRow.createEl("select", { cls: "notelens-panel-page-select" });
	pageFilterSelect.title = tr("Mostrar solo los marcadores de una página");
	pageFilterSelect.onchange = () => {
		pageFilter = pageFilterSelect.value === "__all__" ? null : pageFilterSelect.value;
		refresh();
	};
	const renderPageFilter = () => {
		const pages = host.getDocumentPages();
		pageFilterRow.toggleClass("hidden", pages.length < 2);
		if (pages.length < 2) { pageFilter = null; return; }
		if (pageFilter && !pages.some(page => page.id === pageFilter)) pageFilter = null;
		pageFilterSelect.empty();
		pageFilterSelect.createEl("option", { value: "__all__", text: tr("Todas las páginas ({p0})", { p0: pages.length }) });
		for (const page of pages) {
			const counted = host.getViewportBookmarks().filter(b => (b.pageId ?? host.getActivePageId()) === page.id).length;
			pageFilterSelect.createEl("option", { value: page.id, text: tr("{p0} ({p1})", { p0: host.getPageTitle(page.id), p1: counted }) });
		}
		pageFilterSelect.value = pageFilter ?? "__all__";
	};
	const list = panel.createDiv({ cls: "notelens-bookmarks-list" });
	let cancelActiveRename: (() => void) | null = null;

	/** Turns a bookmark row into an inline name editor; Enter saves, Esc cancels. */
	const startRename = (item: HTMLElement, go: HTMLElement, bookmark: ViewportBookmark) => {
		const input = item.createEl("input", { cls: "notelens-bookmark-rename", type: "text", value: bookmark.label });
		item.addClass("is-renaming");
		go.hide();
		item.insertBefore(input, go);
		let done = false;
		const finish = (commit: boolean) => {
			if (done) return;
			done = true;
			cancelActiveRename = null;
			const label = input.value.trim();
			input.remove();
			item.removeClass("is-renaming");
			go.show();
			if (commit && label && label !== bookmark.label) host.renameViewportBookmark(bookmark.id, label);
		};
		input.addEventListener("keydown", (event) => {
			if (event.key === "Enter") { event.preventDefault(); finish(true); }
			else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
			else event.stopPropagation();
		});
		input.addEventListener("blur", () => finish(true));
		input.addEventListener("pointerdown", (event) => event.stopPropagation());
		input.focus();
		input.select();
		cancelActiveRename = () => finish(false);
	};

	refresh = (renameId?: string) => {
		cancelActiveRename?.();
		if (renameId) panelHooks(container).__closePages?.();
		list.empty();
		renderPageFilter();
		const allBookmarks = host.getViewportBookmarks();
		const bookmarks = allBookmarks
			.map((bookmark, index) => ({ bookmark, index }))
			.filter(({ bookmark }) => pageFilter === null || (bookmark.pageId ?? host.getActivePageId()) === pageFilter)
			.filter(({ bookmark, index }) => matchesPanelSearch(searchQuery, bookmark.label, host.getPageTitle(bookmark.pageId), index + 1));
		search.setCount(bookmarks.length, allBookmarks.length);
		if (allBookmarks.length === 0) {
			list.createDiv({ cls: "notelens-bookmarks-empty", text: tr("Sin marcadores. Pulsa + para guardar la vista actual.") });
			return;
		}
		if (bookmarks.length === 0) {
			list.createDiv({
				cls: "notelens-bookmarks-empty",
				text: pageFilter && !searchQuery
					? `Sin marcadores en ${host.getPageTitle(pageFilter)}.`
					: "No hay marcadores que coincidan con la búsqueda."
			});
			return;
		}
		bookmarks.forEach(({ bookmark, index }) => {
			const item = list.createDiv({ cls: "notelens-bookmark-item" });
			const go = item.createEl("button", { cls: "notelens-bookmark-go" });
			go.createSpan({ cls: "notelens-bookmark-index", text: `${index + 1}` });
			const copy = go.createSpan({ cls: "notelens-bookmark-copy" });
			copy.createSpan({ cls: "notelens-bookmark-label", text: bookmark.label });
			if (host.getDocumentPages().length > 1) copy.createSpan({ cls: "notelens-bookmark-page", text: host.getPageTitle(bookmark.pageId) });
			go.title = tr("Ir a {p0} (doble clic para renombrar)", { p0: bookmark.label });
			go.onclick = () => {
				host.goToViewportBookmark(bookmark.id);
				panel.addClass("hidden");
			};
			go.ondblclick = (event) => { event.preventDefault(); startRename(item, go, bookmark); };
			const rename = item.createEl("button", { cls: "notelens-table-control" });
			setIcon(rename, "pencil");
			rename.title = tr("Renombrar marcador");
			rename.onclick = () => startRename(item, go, bookmark);
			const remove = item.createEl("button", { cls: "notelens-table-control" });
			setIcon(remove, "x");
			remove.title = tr("Eliminar marcador");
			remove.onclick = () => host.deleteViewportBookmark(bookmark.id);
			if (renameId === bookmark.id) {
				panel.removeClass("hidden");
				startRename(item, go, bookmark);
			}
		});
	};

	toggle.onclick = () => {
		const opening = panel.hasClass("hidden");
		if (opening) panelHooks(container).__closePages?.();
		panel.toggleClass("hidden", !opening);
	};
	// Capture phase: sibling docks stop pointerdown propagation, so a bubbling
	// listener never saw those clicks and two panels could overlap.
	container.addEventListener("pointerdown", (event) => {
		if (!panel.hasClass("hidden") && !panel.contains(event.target as Node) && !toggle.contains(event.target as Node)) {
			panel.addClass("hidden");
		}
	}, { capture: true });
	panelHooks(container).__refreshBookmarks = refresh;
	panelHooks(container).__closeBookmarks = () => panel.addClass("hidden");
	refresh();
}

/** Notebook page switcher. Every page is an independent infinite canvas. */
export function createPagesControl(host: ToolbarHost, container: HTMLElement): void {
	const dock = container.createDiv({ cls: "notelens-pages-dock" });
	shield(dock);
	const toggle = dock.createEl("button", { cls: "notelens-bookmarks-toggle notelens-pages-toggle" });
	setIcon(toggle, "files");
	toggle.title = tr("Páginas de la libreta");
	const count = toggle.createSpan({ cls: "notelens-pages-count" });

	const panel = dock.createDiv({ cls: "notelens-bookmarks-panel notelens-pages-panel hidden" });
	const header = panel.createDiv({ cls: "notelens-bookmarks-header" });
	header.createSpan({ text: tr("Páginas") });
	const actions = header.createDiv({ cls: "notelens-bookmarks-header-buttons" });
	const add = actions.createEl("button", { cls: "notelens-table-control" });
	setIcon(add, "file-plus-2");
	add.title = tr("Añadir página");
	let clearSearch = () => {};
	add.onclick = () => { clearSearch(); host.addDocumentPage(); };
	const close = actions.createEl("button", { cls: "notelens-embed-close" });
	setIcon(close, "x");
	close.title = tr("Cerrar");
	close.onclick = () => panel.addClass("hidden");
	let searchQuery = "";
	let refresh: (renameId?: string) => void = () => {};
	const search = createPanelSearch(panel, "Buscar páginas…", searchQuery, query => {
		searchQuery = query;
		refresh();
	});
	clearSearch = search.clear;
	const list = panel.createDiv({ cls: "notelens-bookmarks-list notelens-pages-list" });
	const THUMB_W = 116, THUMB_H = 82;
	let pictures: (() => void)[] = [];
	let dragged = false;
	let cancelActiveRename: (() => void) | null = null;

	const startRename = (item: HTMLElement, go: HTMLElement, page: DocumentPage) => {
		if (item.hasClass("is-renaming")) return;
		const input = item.createEl("input", { cls: "notelens-bookmark-rename", type: "text", value: page.title });
		item.addClass("is-renaming");
		go.hide();
		item.insertBefore(input, go);
		let done = false;
		const finish = (commit: boolean) => {
			if (done) return;
			done = true;
			cancelActiveRename = null;
			const title = input.value.trim();
			input.remove();
			item.removeClass("is-renaming");
			go.show();
			if (commit && title && title !== page.title) host.renameDocumentPage(page.id, title);
		};
		input.addEventListener("keydown", event => {
			if (event.key === "Enter") { event.preventDefault(); finish(true); }
			else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
			else event.stopPropagation();
		});
		input.addEventListener("blur", () => finish(true));
		input.addEventListener("pointerdown", event => event.stopPropagation());
		input.focus();
		input.select();
		cancelActiveRename = () => finish(false);
	};

	refresh = (renameId?: string) => {
		cancelActiveRename?.();
		if (renameId) panelHooks(container).__closeBookmarks?.();
		pictures = [];
		list.empty();
		const pages = host.getDocumentPages();
		const active = host.getActivePageId();
		count.setText(String(Math.max(1, pages.findIndex(page => page.id === active) + 1)));
		const visiblePages = pages
			.map((page, index) => ({ page, index }))
			.filter(({ page, index }) => matchesPanelSearch(searchQuery, page.title, index + 1, tr("Página {p0}", { p0: index + 1 })));
		search.setCount(visiblePages.length, pages.length);
		if (visiblePages.length === 0) {
			list.createDiv({ cls: "notelens-bookmarks-empty", text: tr("No hay páginas que coincidan con la búsqueda.") });
			return;
		}
		for (const { page, index } of visiblePages) {
			const item = list.createDiv({ cls: "notelens-bookmark-item notelens-page-item" });
			item.toggleClass("active", page.id === active);
			item.setAttr("data-page", page.id);
			const go = item.createEl("button", { cls: "notelens-bookmark-go" });
			const sheet = go.createSpan({ cls: "notelens-page-thumbnail" });
			const picture = sheet.createEl("canvas");
			pictures.push(() => host.drawPageThumbnail(page.id, picture, THUMB_W, THUMB_H));
			const copy = go.createSpan({ cls: "notelens-bookmark-copy" });
			copy.createSpan({ cls: "notelens-page-number", text: String(index + 1) });
			copy.createSpan({ cls: "notelens-bookmark-label", text: page.title });
			go.title = pages.length > 1 && !searchQuery
				? tr("Ir a {p0}. Arrastra para cambiarla de sitio; doble clic para renombrarla.", { p0: page.title })
				: tr("Ir a {p0}", { p0: page.title });
			if (page.id === active) go.setAttr("aria-current", "page");
			go.onclick = () => { if (!dragged) host.goToDocumentPage(page.id); };
			go.ondblclick = event => { event.preventDefault(); startRename(item, go, page); };
			go.addEventListener("keydown", event => {
				if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
				event.preventDefault();
				host.moveDocumentPage(page.id, index + (event.key === "ArrowUp" ? -1 : 1));
				list.querySelector<HTMLElement>(`[data-page="${page.id}"] .notelens-bookmark-go`)?.focus();
			});
			if (pages.length > 1 && !searchQuery) go.addEventListener("pointerdown", event => startPageDrag(event, item, page.id));
			const more = item.createEl("button", { cls: "notelens-table-control notelens-page-more" });
			setIcon(more, "ellipsis");
			more.title = tr("Opciones de {p0}", { p0: page.title });
			more.setAttr("aria-label", more.title);
			more.onclick = (event) => {
				const menu = new Menu();
				menu.addItem(entry => entry.setTitle(tr("Renombrar página")).setIcon("pencil").onClick(() => startRename(item, go, page)));
				menu.addItem(entry => entry.setTitle(tr("Duplicar página")).setIcon("copy-plus").onClick(() => host.duplicateDocumentPage(page.id)));
				menu.addItem(entry => entry.setTitle(tr("Mover antes")).setIcon("arrow-up").setDisabled(index === 0).onClick(() => host.moveDocumentPage(page.id, index - 1)));
				menu.addItem(entry => entry.setTitle(tr("Mover después")).setIcon("arrow-down").setDisabled(index === pages.length - 1).onClick(() => host.moveDocumentPage(page.id, index + 1)));
				menu.addSeparator();
				menu.addItem(entry => entry.setTitle(pages.length === 1 ? tr("Debe quedar al menos una página") : tr("Eliminar página")).setIcon("trash-2").setDisabled(pages.length === 1).onClick(() => host.deleteDocumentPage(page.id)));
				menu.showAtMouseEvent(event);
			};
			if (renameId === page.id) {
				panel.removeClass("hidden");
				startRename(item, go, page);
			}
		}
		paintPictures();
	};

	/** The pictures are only drawn while someone is looking at them. */
	const paintPictures = () => {
		if (panel.hasClass("hidden")) return;
		for (const paint of pictures) paint();
	};

	/** Carries a page to another place of the list; a line shows where it would land. */
	const startPageDrag = (event: PointerEvent, item: HTMLElement, id: string) => {
		dragged = false;
		if (event.button !== 0) return;
		const win = item.ownerDocument.defaultView ?? window;
		const touch = event.pointerType === "touch";
		let target = -1;
		const rows = () => Array.from(list.querySelectorAll<HTMLElement>(".notelens-page-item"));
		const clear = () => { for (const row of rows()) row.removeClass("is-drop-before", "is-drop-after"); };
		// A finger that slides is scrolling the list; it takes the page only after resting on it.
		let ready = !touch;
		const hold = touch ? win.setTimeout(() => { ready = true; item.addClass("is-lifted"); }, 320) : 0;
		const onMove = (move: PointerEvent) => {
			if (move.pointerId !== event.pointerId) return;
			const far = Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) > 6;
			if (!ready) { if (far) stop(); return; }
			if (!dragged && !far) return;
			move.preventDefault();
			dragged = true;
			item.addClass("is-lifted");
			clear();
			const all = rows(), from = all.indexOf(item);
			let at = all.length;
			for (let i = 0; i < all.length; i++) {
				const box = all[i].getBoundingClientRect();
				const before = box.top <= move.clientY && move.clientY <= box.bottom ? move.clientX < box.left + box.width / 2 : move.clientY < box.top;
				if (before) { at = i; break; }
			}
			if (at < all.length) all[at].addClass("is-drop-before"); else all[all.length - 1].addClass("is-drop-after");
			target = at > from ? at - 1 : at;
		};
		const stop = () => {
			win.clearTimeout(hold);
			win.removeEventListener("pointermove", onMove, true);
			win.removeEventListener("pointerup", onUp, true);
			win.removeEventListener("pointercancel", stop, true);
			item.removeClass("is-lifted");
			clear();
		};
		const onUp = (up: PointerEvent) => {
			if (up.pointerId !== event.pointerId) return;
			stop();
			if (!dragged) return;
			// The click that ends the drag must not also open the page.
			win.setTimeout(() => { dragged = false; }, 0);
			if (target >= 0) host.moveDocumentPage(id, target);
		};
		win.addEventListener("pointermove", onMove, true);
		win.addEventListener("pointerup", onUp, true);
		win.addEventListener("pointercancel", stop, true);
	};

	toggle.onclick = () => {
		const opening = panel.hasClass("hidden");
		if (opening) panelHooks(container).__closeBookmarks?.();
		panel.toggleClass("hidden", !opening);
		paintPictures();
	};
	container.addEventListener("pointerdown", event => {
		if (!panel.hasClass("hidden") && !panel.contains(event.target as Node) && !toggle.contains(event.target as Node)) panel.addClass("hidden");
	}, { capture: true });
	panelHooks(container).__refreshPages = refresh;
	panelHooks(container).__closePages = () => panel.addClass("hidden");
	refresh();
}

/** The one control left available while the canvas is deliberately cleared. */
export function createFocusModeControl(host: ToolbarHost, container: HTMLElement): void {
	const button = container.createEl("button", { cls: "notelens-focus-toggle" });
	shield(button);
	button.title = tr("Despejar la pantalla");
	button.onclick = () => host.toggleFocusMode();
	const refresh = () => {
		button.empty();
		setIcon(button, host.getFocusModeEnabled() ? "eye" : "eye-off");
		button.title = host.getFocusModeEnabled() ? tr("Mostrar controles") : tr("Despejar la pantalla");
		button.toggleClass("active", host.getFocusModeEnabled());
	};
	refresh();
	panelHooks(container).__refreshFocusMode = refresh;
}

// ---------------------------------------------------------------------------
// Contextual options panel (pen / highlighter / eraser / text)
// Choosing an option closes the panel and gives priority back to the canvas.
// ---------------------------------------------------------------------------

function createOptionsPanel(host: ToolbarHost, container: HTMLElement, close: () => void): HTMLElement {
	const panel = container.createDiv({ cls: "notelens-pen-panel hidden" });
	shield(panel);
	const panelClose = panel.createEl("button", { cls: "notelens-panel-close" });
	setIcon(panelClose, "x");
	panelClose.title = tr("Cerrar (Esc)");
	panelClose.setAttr("aria-label", panelClose.title);
	panelClose.onclick = () => close();

	function createPanelHeader(section: HTMLElement, icon: string, title: string): { heading: HTMLElement; iconWrap: HTMLElement; meta: HTMLElement } {
		const header = section.createDiv({ cls: "notelens-tool-panel-header" });
		const iconWrap = header.createDiv({ cls: "notelens-tool-panel-icon" });
		if (icon === "eraser" || icon === "highlighter") setPenArt(iconWrap, icon);
		else setIcon(iconWrap, icon);
		const heading = header.createDiv({ cls: "notelens-tool-heading", text: tr(title) });
		const meta = header.createSpan({ cls: "notelens-tool-meta" });
		return { heading, iconWrap, meta };
	}

	// ============================ SELECT ====================================
	const selectSection = panel.createDiv({ cls: "notelens-panel-section notelens-panel-select" });
	createPanelHeader(selectSection, "mouse-pointer-2", "Selección");
	selectSection.createDiv({ cls: "notelens-panel-label", text: tr("Modo") });
	const selectModeRow = selectSection.createDiv({ cls: "notelens-choice-row" });
	const selectModeBtns: [HTMLElement, SelectionMode][] = [];
	for (const mode of [
		{ id: "rect" as SelectionMode, icon: "box-select", label: "Rectángulo", hint: "Arrastra una caja" },
		{ id: "lasso" as SelectionMode, icon: "lasso", label: "Lazo (L)", hint: "Rodea a mano alzada" }
	]) {
		const b = selectModeRow.createEl("button", { cls: "notelens-choice-card" });
		const top = b.createDiv({ cls: "notelens-choice-top" });
		setIcon(top.createSpan({ cls: "notelens-mode-icon" }), mode.icon);
		top.createSpan({ cls: "notelens-choice-name", text: tr(mode.label) });
		b.createSpan({ cls: "notelens-choice-hint", text: tr(mode.hint) });
		b.onclick = () => { host.setSelectionMode(mode.id); refresh(); close(); };
		selectModeBtns.push([b, mode.id]);
	}
	selectSection.createDiv({ cls: "notelens-panel-hint", text: tr("Arrastra sobre la tinta para seleccionarla. Doble clic en un hueco crea un cuadro de texto.") });

	// ============================ PEN =======================================
	const penSection = panel.createDiv({ cls: "notelens-panel-section notelens-panel-pen" });

	const penHeader = createPanelHeader(penSection, "pen-tool", "Bolígrafo");
	const penHeading = penHeader.heading;
	const penHeadingIcon = penHeader.iconWrap;
	const penMeta = penHeader.meta;

	// Live sample of the current nib, colour and width.
	const previewWrap = penSection.createDiv({ cls: "notelens-pen-preview" });
	const previewRenderer = new CanvasRenderer(previewWrap);
	const PREVIEW_H = 46;
	const renderPreview = () => {
		const PREVIEW_W = Math.max(120, previewWrap.clientWidth - 2 || 264);
		previewRenderer.resize(PREVIEW_W, PREVIEW_H);
		const pts: Stroke["points"] = [];
		const n = 46;
		for (let i = 0; i <= n; i++) {
			const t = i / n;
			// Slower (denser) in the middle, faster at the ends, with a pressure swell.
			const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
			const x = 14 + eased * (PREVIEW_W - 28);
			const y = PREVIEW_H / 2 + Math.sin(t * Math.PI * 2) * 11;
			pts.push({ x, y, p: 0.25 + 0.75 * Math.sin(t * Math.PI) });
		}
		const sample: Stroke = { id: "preview", type: "pen", color: host.strokeColor, width: Math.min(host.strokeWidth, 12), style: host.penStyle, points: pts };
		previewRenderer.renderAll([sample], [], { x: 0, y: 0, scale: 1 });
	};

	penSection.createDiv({ cls: "notelens-panel-label", text: tr("Tipo de trazo") });
	const nibRow = penSection.createDiv({ cls: "notelens-nib-grid" });
	const nibButtons: [HTMLElement, PenStyle][] = [];
	const nibHint = penSection.createDiv({ cls: "notelens-panel-hint notelens-nib-hint" });
	for (const nib of PEN_STYLES) {
		const b = nibRow.createEl("button", { cls: "notelens-nib" });
		setPenArt(b.createSpan({ cls: "notelens-nib-art" }), nib.id);
		b.createSpan({ text: tr(nib.label) });
		b.title = tr(nib.hint);
		b.setAttr("aria-label", tr(nib.label));
		b.onclick = () => { host.setPenStyle(nib.id); refresh(); };
		nibButtons.push([b, nib.id]);
	}

	penSection.createDiv({ cls: "notelens-panel-label", text: tr("Punta") });
	const widthRow = penSection.createDiv({ cls: "notelens-width-presets notelens-ink-widths" });
	const widthDots: [HTMLElement, number][] = [];
	for (const w of WIDTH_PRESETS) {
		const dot = widthRow.createDiv({ cls: "notelens-width-dot notelens-pen-width" });
		const inner = dot.createDiv();
		const size = Math.min(4 + w * 1.1, 18);
		inner.style.width = `${size}px`;
		inner.style.height = `${size}px`;
		dot.title = `${w}px`;
		dot.onclick = () => { host.setStrokeWidth(w); close(); };
		widthDots.push([dot, w]);
	}

	penSection.createDiv({ cls: "notelens-panel-label", text: tr("Opacidad") });
	const intensityRow = penSection.createDiv({ cls: "notelens-intensity-row" });
	const slider = intensityRow.createEl("input", { cls: "onenote-width-slider notelens-tool-slider" });
	slider.type = "range";
	slider.min = "0.05";
	slider.max = "1";
	slider.step = "0.05";
	slider.value = String(host.strokeIntensity);
	const penOpacityValue = intensityRow.createSpan({ cls: "notelens-opacity-value" });
	slider.oninput = () => {
		host.setStrokeIntensity(parseFloat(slider.value));
		penOpacityValue.setText(`${Math.round(host.strokeIntensity * 100)}%`);
		renderPreview();
	};

	const recentLabel = penSection.createDiv({ cls: "notelens-panel-label", text: tr("Colores recientes") });
	const recentRow = penSection.createDiv({ cls: "notelens-color-grid" });

	penSection.createDiv({ cls: "notelens-panel-label", text: tr("Tinta") });
	const paletteGrid = penSection.createDiv({ cls: "notelens-color-grid" });
	const penSwatches: [HTMLElement, string][] = [];
	for (const c of PALETTE_COLORS) penSwatches.push([addColorSwatch(paletteGrid, c), c]);

	const customRow = penSection.createDiv({ cls: "notelens-custom-color" });
	const customIcon = customRow.createSpan({ cls: "notelens-mode-icon" });
	setIcon(customIcon, "pipette");
	customRow.createSpan({ text: tr(" Tinta personalizada...") });
	const colorInput = customRow.createEl("input");
	colorInput.type = "color";
	colorInput.value = host.penColorHex;
	colorInput.onchange = () => { host.setPenColor(colorInput.value); close(); };

	function addColorSwatch(parent: HTMLElement, c: string, onPick = (hex: string) => host.setPenColor(hex)): HTMLElement {
		const sw = parent.createDiv({ cls: "notelens-color-swatch" });
		sw.style.backgroundColor = c;
		sw.title = c;
		sw.onclick = () => { onPick(c); close(); };
		return sw;
	}

	// ============================ HIGHLIGHTER ===============================
	const highlighterSection = panel.createDiv({ cls: "notelens-panel-section notelens-panel-highlighter" });

	const hlHeader = createPanelHeader(highlighterSection, "highlighter", "Resaltador");
	const hlPreview = highlighterSection.createDiv({ cls: "notelens-highlighter-preview" });
	const hlSampleText = hlPreview.createSpan({ cls: "notelens-hl-preview-text", text: tr("Idea clave") });
	const hlSvg = hlPreview.createSvg("svg", { cls: "notelens-hl-preview-svg" });
	hlSvg.setAttr("viewBox", "0 0 260 44");
	hlSvg.setAttr("preserveAspectRatio", "none");
	const hlGroup = hlSvg.createSvg("g");
	hlGroup.setAttr("transform", "translate(10, 0) skewX(-14)");
	const hlBand = hlGroup.createSvg("path");
	hlBand.setAttr("d", "M 24 22 L 236 22");
	hlBand.setAttr("fill", "none");
	hlBand.setAttr("stroke-linecap", "butt");
	const refreshHighlighterPreview = () => {
		hlBand.setAttr("stroke", host.highlighterColorHex);
		hlBand.setAttr("stroke-opacity", String(host.highlighterIntensity));
		hlBand.setAttr("stroke-width", String(Math.max(10, Math.min(28, host.highlighterWidth * 0.7))));
		hlSampleText.setAttr("data-bright", String(host.highlighterIntensity > 0.55));
	};

	highlighterSection.createDiv({ cls: "notelens-panel-label", text: tr("Trazo ancho") });
	const highlighterWidthRow = highlighterSection.createDiv({ cls: "notelens-width-presets notelens-marker-widths" });
	const highlighterDots: [HTMLElement, number][] = [];
	for (const w of HIGHLIGHTER_WIDTHS) {
		const dot = highlighterWidthRow.createDiv({ cls: "notelens-width-dot notelens-width-dot-marker" });
		const inner = dot.createDiv();
		inner.style.width = `${Math.min(8 + w * 0.35, 22)}px`;
		inner.style.height = `${Math.max(4, Math.min(8 + w * 0.12, 14))}px`;
		dot.title = `${w}px`;
		dot.onclick = () => { host.setStrokeWidth(w); close(); };
		highlighterDots.push([dot, w]);
	}

	highlighterSection.createDiv({ cls: "notelens-panel-label", text: tr("Opacidad") });
	const highlighterIntensityRow = highlighterSection.createDiv({ cls: "notelens-intensity-row" });
	const highlighterSlider = highlighterIntensityRow.createEl("input", { cls: "onenote-width-slider notelens-tool-slider" });
	highlighterSlider.type = "range";
	highlighterSlider.min = "0.1";
	highlighterSlider.max = "0.9";
	highlighterSlider.step = "0.05";
	highlighterSlider.value = String(host.highlighterIntensity);
	const highlighterOpacityValue = highlighterIntensityRow.createSpan({ cls: "notelens-opacity-value" });
	highlighterSlider.oninput = () => {
		host.setStrokeIntensity(parseFloat(highlighterSlider.value));
		highlighterOpacityValue.setText(`${Math.round(host.highlighterIntensity * 100)}%`);
		hlHeader.meta.setText(`${host.highlighterWidth} px · ${Math.round(host.highlighterIntensity * 100)}%`);
		refreshHighlighterPreview();
	};

	highlighterSection.createDiv({ cls: "notelens-panel-label", text: tr("Color fluorescente") });
	const highlighterPalette = highlighterSection.createDiv({ cls: "notelens-color-grid" });
	const hlSwatches: [HTMLElement, string][] = [];
	for (const c of HIGHLIGHTER_COLORS) hlSwatches.push([addColorSwatch(highlighterPalette, c, (hex) => host.setHighlighterColor(hex)), c]);

	const highlighterCustomRow = highlighterSection.createDiv({ cls: "notelens-custom-color" });
	setIcon(highlighterCustomRow.createSpan({ cls: "notelens-mode-icon" }), "pipette");
	highlighterCustomRow.createSpan({ text: tr(" Fluor personalizado...") });
	const highlighterColorInput = highlighterCustomRow.createEl("input");
	highlighterColorInput.type = "color";
	highlighterColorInput.value = host.highlighterColorHex;
	highlighterColorInput.onchange = () => { host.setHighlighterColor(highlighterColorInput.value); close(); };

	// ============================ ERASER ====================================
	const eraserSection = panel.createDiv({ cls: "notelens-panel-section notelens-panel-eraser" });
	const eraserHeader = createPanelHeader(eraserSection, "eraser", "Goma");
	// A stroke with the eraser sitting on it: the mode decides whether the ink
	// survives around the disc, which is the whole difference between the two
	// and is far easier to see than to read.
	const INK_PATH = "M10 34 C 26 8, 44 8, 58 24 S 92 44, 112 22 S 142 10, 154 26";
	const maskId = `notelens-eraser-cut-${Math.random().toString(36).slice(2, 8)}`;
	const preview = eraserSection.createDiv({ cls: "notelens-eraser-preview" });
	const previewSvg = preview.createSvg("svg", { cls: "notelens-eraser-preview-svg" });
	previewSvg.setAttr("viewBox", "0 0 164 44");
	previewSvg.setAttr("preserveAspectRatio", "xMidYMid meet");
	const defs = previewSvg.createSvg("defs");
	const mask = defs.createSvg("mask");
	mask.setAttr("id", maskId);
	const maskField = mask.createSvg("rect");
	maskField.setAttr("x", "0"); maskField.setAttr("y", "0");
	maskField.setAttr("width", "164"); maskField.setAttr("height", "44");
	maskField.setAttr("fill", "#fff");
	const maskHole = mask.createSvg("circle");
	maskHole.setAttr("fill", "#000");
	const ghost = previewSvg.createSvg("path", { cls: "notelens-eraser-preview-ghost" });
	ghost.setAttr("d", INK_PATH);
	const inkLine = previewSvg.createSvg("path", { cls: "notelens-eraser-preview-ink" });
	inkLine.setAttr("d", INK_PATH);
	inkLine.setAttr("mask", `url(#${maskId})`);
	const previewDisc = previewSvg.createSvg("circle", { cls: "notelens-eraser-preview-disc" });

	const eraserSizeRow = eraserSection.createDiv({ cls: "notelens-size-row" });
	eraserSizeRow.createSpan({ cls: "notelens-size-dot" });
	const eraserSlider = eraserSizeRow.createEl("input", { type: "range", cls: "onenote-width-slider notelens-tool-slider" });
	eraserSlider.min = "4"; eraserSlider.max = "48"; eraserSlider.step = "1";
	eraserSlider.setAttr("aria-label", tr("Tamaño de la goma"));
	eraserSlider.oninput = () => { host.setEraserSize(Number(eraserSlider.value)); refresh(); };
	eraserSizeRow.createSpan({ cls: "notelens-size-dot is-big" });

	const eraserModeRow = eraserSection.createDiv({ cls: "notelens-choice-row" });
	const eraserModeBtns: [HTMLElement, EraserMode][] = [];
	for (const mode of [
		{ id: "stroke" as EraserMode, icon: "eraser", label: "Trazo entero", hint: "Desaparece al tocarlo" },
		{ id: "partial" as EraserMode, icon: "scissors", label: "Solo lo que tocas", hint: "Corta por donde pasas" }
	]) {
		const b = eraserModeRow.createEl("button", { cls: "notelens-choice-card" });
		const top = b.createDiv({ cls: "notelens-choice-top" });
		setIcon(top.createSpan({ cls: "notelens-mode-icon" }), mode.icon);
		top.createSpan({ cls: "notelens-choice-name", text: tr(mode.label) });
		b.createSpan({ cls: "notelens-choice-hint", text: tr(mode.hint) });
		b.onclick = () => { host.setEraserMode(mode.id); refresh(); };
		eraserModeBtns.push([b, mode.id]);
	}
	const eraserSwitches = eraserSection.createDiv({ cls: "notelens-switches" });
	const syncOnlyMarker = createSwitchRow(eraserSwitches, tr("Solo el subrayador"), tr("La letra queda a salvo"), () => host.eraserOnly === "highlighter", on => host.setEraserOnly(on ? "highlighter" : "all"));
	const syncReturns = createSwitchRow(eraserSwitches, tr("Volver al lápiz"), tr("Al levantar la goma"), () => host.eraserReturns, on => host.setEraserReturns(on));
	const wipe = eraserSection.createEl("button", { cls: "notelens-panel-action", type: "button" });
	setIcon(wipe.createSpan(), "trash-2");
	const wipeText = wipe.createSpan();
	wipe.onclick = () => { host.eraseAllInk(); close(); };

	/** Keeps the preview showing the size and mode that are actually selected. */
	const refreshEraserPreview = () => {
		const partial = host.eraserMode === "partial";
		// 8 px of board is about 3 px of this 164-wide drawing.
		const radius = Math.max(5, Math.min(19, host.eraserSize * 0.62));
		for (const [target, key] of [[previewDisc, "disc"], [maskHole, "hole"]] as const) {
			// On the curve, not floating above it: the disc has to overlap the
			// stroke for the cut to be visible at all.
			target.setAttr("cx", "83");
			target.setAttr("cy", "37");
			target.setAttr("r", key === "hole" ? `${radius + 1.5}` : `${radius}`);
		}
		preview.toggleClass("is-partial", partial);
		preview.toggleClass("is-whole", !partial);
	};

	// ============================ TEXT ======================================
	const textSection = panel.createDiv({ cls: "notelens-panel-section notelens-panel-text" });
	createPanelHeader(textSection, "type", "Texto");
	textSection.createDiv({ cls: "notelens-panel-label", text: tr("Tamaño de texto") });
	const textRow = textSection.createDiv({ cls: "notelens-text-sizes" });
	const textBtns: [HTMLElement, number][] = [];
	for (const s of TEXT_SIZES) {
		const b = textRow.createEl("button", { cls: "notelens-text-size-choice" });
		// A glyph sample for the size preview, not a word: never translated.
		b.createSpan({ text: "A" });
		b.style.setProperty("--text-preview-size", `${Math.max(12, Math.min(s, 25))}px`);
		b.title = `${s}px`;
		b.onclick = () => { host.setTextSize(s); close(); };
		textBtns.push([b, s]);
	}
	textSection.createDiv({ cls: "notelens-panel-label", text: tr("Tipografía") });
	const fontSelect = textSection.createEl("select", { cls: "notelens-font-select" });
	for (const font of CANVAS_FONTS) {
		const option = fontSelect.createEl("option", { text: tr(font.label), value: font.id });
		option.style.fontFamily = font.css;
	}
	fontSelect.onchange = () => { host.setTextFont(fontSelect.value as CanvasFont); };
	textSection.createDiv({ cls: "notelens-panel-label", text: tr("Color de texto") });
	const textColorRow = textSection.createDiv({ cls: "notelens-color-grid" });
	const textSwatches: [HTMLElement, string][] = [];
	for (const c of TEXT_COLORS) textSwatches.push([addColorSwatch(textColorRow, c, (hex) => host.setTextColor(hex)), c]);

	// ============================ SHAPES ====================================
	const shapeSection = panel.createDiv({ cls: "notelens-panel-section notelens-panel-shape" });
	const shapeHeader = createPanelHeader(shapeSection, "shapes", "Formas");
	shapeSection.createDiv({ cls: "notelens-panel-label", text: tr("Tipo de forma") });
	const shapeRow = shapeSection.createDiv({ cls: "notelens-shape-types" });
	const shapeButtons: [HTMLElement, ShapeKind][] = [];
	const shapes: { kind: ShapeKind; icon: string; title: string }[] = [
		{ kind: "line", icon: "minus", title: tr("Línea") },
		{ kind: "arrow", icon: "move-right", title: tr("Flecha") },
		{ kind: "rectangle", icon: "square", title: tr("Rectángulo") },
		{ kind: "rounded-rectangle", icon: "rectangle-horizontal", title: tr("Rectángulo redondeado") },
		{ kind: "ellipse", icon: "circle", title: tr("Elipse") },
		{ kind: "diamond", icon: "diamond", title: tr("Rombo") },
		{ kind: "triangle", icon: "triangle", title: tr("Triángulo") },
		{ kind: "callout", icon: "message-square", title: tr("Llamada") }
	];
	for (const shape of shapes) {
		const b = shapeRow.createEl("button", { cls: "notelens-shape-choice" });
		setIcon(b, shape.icon);
		b.title = shape.title;
		b.onclick = () => { host.setShapeKind(shape.kind); close(); };
		shapeButtons.push([b, shape.kind]);
	}
	shapeSection.createDiv({ cls: "notelens-panel-label", text: tr("Grosor") });
	const shapeWidthRow = shapeSection.createDiv({ cls: "notelens-width-presets notelens-ink-widths" });
	const shapeWidthDots: [HTMLElement, number][] = [];
	for (const w of WIDTH_PRESETS.slice(0, 6)) {
		const dot = shapeWidthRow.createDiv({ cls: "notelens-width-dot notelens-pen-width" });
		const inner = dot.createDiv();
		const size = Math.min(4 + w * 1.25, 18);
		inner.style.width = `${size}px`;
		inner.style.height = `${size}px`;
		dot.title = `${w}px`;
		dot.onclick = () => { host.setStrokeWidth(w); close(); };
		shapeWidthDots.push([dot, w]);
	}
	shapeSection.createDiv({ cls: "notelens-panel-label", text: tr("Color del contorno") });
	const shapeColors = shapeSection.createDiv({ cls: "notelens-color-grid" });
	const shapeBorderSwatches: [HTMLElement, string][] = [];
	for (const c of PALETTE_COLORS) shapeBorderSwatches.push([addColorSwatch(shapeColors, c), c]);

	const fillToggleRow = shapeSection.createEl("label", { cls: "notelens-fill-toggle" });
	const fillToggle = fillToggleRow.createEl("input");
	fillToggle.type = "checkbox";
	fillToggle.checked = host.shapeFillEnabled;
	fillToggleRow.createSpan({ text: tr("Rellenar forma") });
	fillToggle.onchange = () => host.setShapeFillEnabled(fillToggle.checked);

	shapeSection.createDiv({ cls: "notelens-panel-label", text: tr("Color del relleno") });
	const fillColors = shapeSection.createDiv({ cls: "notelens-color-grid notelens-fill-color-grid" });
	const shapeFillSwatches: [HTMLElement, string][] = [];
	for (const c of PALETTE_COLORS) shapeFillSwatches.push([addColorSwatch(fillColors, c, (hex) => host.setShapeFillColor(hex)), c]);

	shapeSection.createDiv({ cls: "notelens-panel-label", text: tr("Opacidad del relleno") });
	const fillOpacityRow = shapeSection.createDiv({ cls: "notelens-intensity-row" });
	const fillOpacity = fillOpacityRow.createEl("input", { cls: "onenote-width-slider notelens-tool-slider" });
	fillOpacity.type = "range";
	fillOpacity.min = "0";
	fillOpacity.max = "1";
	fillOpacity.step = "0.05";
	fillOpacity.value = String(host.shapeFillOpacity);
	const fillOpacityValue = fillOpacityRow.createSpan({ cls: "notelens-opacity-value" });
	fillOpacity.oninput = () => {
		host.setShapeFillOpacity(parseFloat(fillOpacity.value));
		fillOpacityValue.setText(`${Math.round(host.shapeFillOpacity * 100)}%`);
	};

	// ============================ refresh ===================================
	function refresh(): void {
		const tool = host.currentTool;
		panel.setAttr("data-tool", tool);
		selectSection.toggleClass("hidden", tool !== "select");
		for (const [b, mode] of selectModeBtns) b.toggleClass("active", host.selectionMode === mode);
		penSection.toggleClass("hidden", tool !== "pen");
		highlighterSection.toggleClass("hidden", tool !== "highlighter");
		eraserSection.toggleClass("hidden", tool !== "eraser");
		textSection.toggleClass("hidden", tool !== "text");
		shapeSection.toggleClass("hidden", tool !== "shape");

		for (const [dot, w] of widthDots) dot.toggleClass("active", Math.abs(host.strokeWidth - w) < 0.01);
		for (const [dot, w] of highlighterDots) dot.toggleClass("active", Math.abs(host.highlighterWidth - w) < 0.01);
		eraserSlider.value = String(host.eraserSize);
		syncOnlyMarker(); syncReturns();
		wipeText.setText(host.eraserOnly === "all" ? tr("Borrar toda la tinta de la página") : tr("Borrar todo el subrayado de la página"));
		for (const [b, mode] of eraserModeBtns) b.toggleClass("active", host.eraserMode === mode);
		refreshEraserPreview();
		for (const [b, v] of textBtns) b.toggleClass("active", host.textSize === v);
		fontSelect.value = host.textFont;
		for (const [b, kind] of shapeButtons) b.toggleClass("active", host.shapeKind === kind);
		for (const [dot, w] of shapeWidthDots) dot.toggleClass("active", Math.abs(host.strokeWidth - w) < 0.01);
		fillToggle.checked = host.shapeFillEnabled;
		fillOpacity.value = String(host.shapeFillOpacity);
		fillOpacityValue.setText(`${Math.round(host.shapeFillOpacity * 100)}%`);
		fillColors.toggleClass("is-disabled", !host.shapeFillEnabled);
		fillOpacityRow.toggleClass("is-disabled", !host.shapeFillEnabled);
		slider.value = String(host.strokeIntensity);
		penOpacityValue.setText(`${Math.round(host.strokeIntensity * 100)}%`);
		colorInput.value = host.penColorHex;
		const nib = penStyleById(host.penStyle);
		penHeading.setText(tr(nib.label));
		setPenArt(penHeadingIcon, nib.id);
		panel.style.setProperty("--ink", tool === "highlighter" ? host.highlighterColorHex : host.penColorHex);
		penMeta.setText(`${host.strokeWidth} px`);
		hlHeader.meta.setText(`${host.highlighterWidth} px · ${Math.round(host.highlighterIntensity * 100)}%`);
		eraserHeader.meta.setText(`${host.eraserSize} px`);
		shapeHeader.meta.setText(`${host.strokeWidth} px`);
		nibHint.setText(tr(nib.hint));
		for (const [b, id] of nibButtons) b.toggleClass("active", id === host.penStyle);
		for (const [sw, hex] of penSwatches) sw.toggleClass("is-selected", hex.toLowerCase() === host.penColorHex.toLowerCase());
		for (const [sw, hex] of hlSwatches) sw.toggleClass("is-selected", hex.toLowerCase() === host.highlighterColorHex.toLowerCase());
		for (const [sw, hex] of textSwatches) sw.toggleClass("is-selected", hex.toLowerCase() === host.textColor.toLowerCase());
		for (const [sw, hex] of shapeBorderSwatches) sw.toggleClass("is-selected", hex.toLowerCase() === host.penColorHex.toLowerCase());
		for (const [sw, hex] of shapeFillSwatches) sw.toggleClass("is-selected", hex.toLowerCase() === host.shapeFillColor.toLowerCase());
		if (!panel.hasClass("hidden")) {
			renderPreview();
			refreshHighlighterPreview();
		}
		highlighterSlider.value = String(host.highlighterIntensity);
		highlighterOpacityValue.setText(`${Math.round(host.highlighterIntensity * 100)}%`);
		highlighterColorInput.value = host.highlighterColorHex;

		recentRow.empty();
		recentLabel.toggleClass("hidden", host.recentColors.length === 0);
		for (const c of host.recentColors) {
			const sw = addColorSwatch(recentRow, c);
			sw.toggleClass("is-selected", c.toLowerCase() === host.penColorHex.toLowerCase());
		}
	}

	panelHooks(panel).__refresh = refresh;
	return panel;
}

// ---------------------------------------------------------------------------
// Quick tags bar
// ---------------------------------------------------------------------------

export function createQuickTagsBar(
	container: HTMLElement,
	onPick: (tag: QuickTag) => void,
	onSummary?: () => void
): void {
	const bar = container.createDiv({ cls: "onenote-quick-tags" });
	shield(bar);
	const chips = new Map<string, HTMLElement>();
	const setActive = (id: string | null) => {
		for (const [tagId, chip] of chips) chip.toggleClass("active", tagId === id);
	};
	for (const t of QUICK_TAGS) {
		const chip = bar.createEl("button", { cls: "onenote-tag-chip" });
		chip.setAttr("data-tag", t.id);
		chip.title = tr(TAG_HINTS[t.id] ?? t.label);
		chip.style.setProperty("--tag-color", t.color);
		const iconEl = chip.createSpan({ cls: "onenote-tag-icon" });
		setIcon(iconEl, t.icon);
		chip.createSpan({ text: tr(t.label) });
		chip.onclick = () => {
			setActive(t.id);
			onPick(t);
		};
		chips.set(t.id, chip);
	}
	if (onSummary) {
		bar.createDiv({ cls: "onenote-divider" });
		const summary = bar.createEl("button", { cls: "onenote-tag-chip onenote-tag-summary" });
		setIcon(summary.createSpan({ cls: "onenote-tag-icon" }), "list-checks");
		summary.createSpan({ text: tr("Resumen") });
		summary.title = tr("Todas las etiquetas de la pizarra: tareas pendientes, dudas, ideas e importantes");
		summary.onclick = onSummary;
	}
	panelHooks(container).__clearActiveTag = () => setActive(null);
}

// ---------------------------------------------------------------------------
// Settings panel (bottom-left)
// ---------------------------------------------------------------------------

export function createSettingsPanel(host: ToolbarHost, container: HTMLElement): void {
	const btn = container.createEl("button", { cls: "notelens-settings-btn" });
	setIcon(btn, "settings");
	btn.setAttr("aria-label", tr("Papel"));
	btn.title = tr("Papel: estilo, color y líneas");
	shield(btn);

	const panel = container.createDiv({ cls: "notelens-settings-panel hidden" });
	shield(panel);

	const header = panel.createDiv({ cls: "notelens-settings-header" });
	header.createDiv({ cls: "notelens-settings-header-title", text: tr("Papel") });
	const closeBtn = header.createEl("button", { cls: "notelens-embed-close" });
	setIcon(closeBtn, "x");
	closeBtn.setAttr("aria-label", tr("Cerrar"));
	closeBtn.onclick = () => panel.addClass("hidden");

	// Each paper is shown as it is: in the colours the page has right now.
	const paperGrid = panel.createDiv({ cls: "notelens-paper-grid notelens-settings-row-grid" });
	const papers: [HTMLElement, HTMLElement, BackgroundPattern][] = [];
	for (const opt of PAPERS) {
		const b = paperGrid.createEl("button", { cls: "notelens-settings-choice notelens-paper-choice", type: "button" });
		const sheet = b.createSpan({ cls: "notelens-paper-sheet" });
		b.createSpan({ cls: "notelens-settings-choice-label", text: tr(opt.label) });
		b.onclick = () => host.setBackground(opt.id);
		papers.push([b, sheet, opt.id]);
	}

	const swatchRow = (cls: string, colors: string[], label: string, current: () => string, pick: (hex: string) => void) => {
		const row = panel.createDiv({ cls: `notelens-paper-swatches ${cls}` });
		const list: [HTMLElement, string][] = [];
		for (const hex of colors) {
			const sw = row.createEl("button", { cls: "notelens-paper-swatch", type: "button", attr: { "aria-label": hex } });
			sw.title = hex;
			sw.style.setProperty("--swatch", hex);
			sw.onclick = () => pick(hex);
			list.push([sw, hex]);
		}
		const own = row.createEl("label", { cls: "notelens-paper-swatch is-own" });
		own.title = label;
		const input = own.createEl("input", { type: "color", attr: { "aria-label": label } });
		input.oninput = () => { own.style.setProperty("--swatch", input.value); };
		input.onchange = () => pick(input.value);
		return () => {
			const now = current().toLowerCase();
			let known = false;
			for (const [sw, hex] of list) { const on = hex === now; known ||= on; sw.toggleClass("active", on); }
			own.toggleClass("active", !known);
			own.style.setProperty("--swatch", known ? "transparent" : now);
			input.value = now;
		};
	};

	panel.createDiv({ cls: "notelens-settings-label", text: tr("Color") });
	const syncPageColors = swatchRow("is-page", PAGE_COLORS, tr("Otro color de página"), () => host.backgroundColor, hex => host.setBackgroundColor(hex));

	const lineBlock = panel.createDiv({ cls: "notelens-paper-lines" });
	lineBlock.createDiv({ cls: "notelens-settings-label", text: tr("Líneas") });
	const gridRow = lineBlock.createDiv({ cls: "notelens-settings-segmented" });
	const gridButtons: [HTMLElement, GridSize][] = [];
	for (const opt of [{ id: "small" as GridSize, label: "Pequeña" }, { id: "medium" as GridSize, label: "Mediana" }, { id: "large" as GridSize, label: "Grande" }]) {
		const b = gridRow.createEl("button", { cls: "notelens-settings-choice", type: "button" });
		b.createSpan({ cls: "notelens-settings-choice-label", text: tr(opt.label) });
		b.onclick = () => host.setGridSize(opt.id);
		gridButtons.push([b, opt.id]);
	}
	const syncLineColors = swatchRow("is-line", LINE_COLORS, tr("Otro color de línea"), () => host.lineColor, hex => host.setLineColor(hex));

	const syncMargin = createSwitchRow(panel, tr("Margen izquierdo"), "", () => host.marginEnabled, on => host.setMarginEnabled(on));

	const footer = panel.createDiv({ cls: "notelens-settings-footer" });
	const asDefault = footer.createEl("button", { cls: "notelens-settings-action", type: "button", text: tr("Usar en pizarras nuevas") });
	asDefault.onclick = () => host.usePaperByDefault();
	const openSettings = footer.createEl("button", { cls: "notelens-settings-link", type: "button", text: tr("Más ajustes") });
	openSettings.title = tr("Abre los ajustes de NoteLens en Obsidian");
	openSettings.onclick = () => { panel.addClass("hidden"); host.openPluginSettings(); };

	const refreshPaper = () => {
		const current = host.background === "margin" ? "lines" : host.background;
		for (const [button, sheet, pattern] of papers) {
			button.toggleClass("active", pattern === current);
			// A whole Cornell sheet has to fit in the drawing, so it is seen from further away.
			const scale = pattern === "cornell" ? 0.055 : pattern === "music" ? 0.3 : 0.34;
			const layers = paperLayers(pattern, host.lineColor, host.lineColor, pattern === "cornell" ? 110 : 26, { x: pattern === "cornell" ? 4 : 5, y: pattern === "cornell" ? -14 : pattern === "music" ? -6 : 5, scale });
			sheet.setCssStyles({
				backgroundColor: host.backgroundColor,
				backgroundImage: layers.map(l => l.image).join(", ") || "none",
				backgroundSize: layers.map(l => l.size).join(", "),
				backgroundPosition: layers.map(l => l.position).join(", "),
				backgroundRepeat: layers.map(l => l.repeat).join(", ")
			});
		}
		for (const [button, size] of gridButtons) button.toggleClass("active", size === host.gridSize);
		lineBlock.toggleClass("is-disabled", current === "blank" && !host.marginEnabled);
		syncPageColors(); syncLineColors(); syncMargin();
	};
	refreshPaper();
	for (const type of ["click", "change"]) panel.addEventListener(type, () => refreshPaper());
	panelHooks(container).__refreshPaperSettings = refreshPaper;

	btn.onclick = (e) => {
		e.stopPropagation();
		panel.toggleClass("hidden", !panel.hasClass("hidden"));
	};

	// Clicking anywhere else (canvas or another dock) closes the panel.
	container.addEventListener("pointerdown", (e) => {
		if (!panel.hasClass("hidden") && !panel.contains(e.target as Node) && e.target !== btn && !btn.contains(e.target as Node)) {
			panel.addClass("hidden");
		}
	}, { capture: true });
}
