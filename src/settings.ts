import { requestUrl, Notice, App, PluginSettingTab, Setting, SettingDefinitionItem, setIcon } from "obsidian";
import type OneNotePlugin from "./main";
import { PAPERS } from "./paper";
import { setPenArt } from "./pen-art";
import { BackgroundPattern, CanvasFont, DEFAULT_BG_COLOR, DEFAULT_LINE_COLOR, GridSize, PenStyle } from "./types";
import { LocaleSetting, setLocale, tr } from "./i18n";
import { detectMemoryGb, rankModels, recommendedVisionModel } from "./assistant";
import { EXPERIMENTAL } from "./features";
import { forgetInk, inkMemorySize } from "./ink-memory";
import { hexToRgba, isLightColor } from "./tools";
import { fontStack } from "./fonts";

/** User preferences: defaults for new boards plus behaviour switches. */
export interface NoteLensSettings {
	defaultBackground: BackgroundPattern;
	defaultMargin: boolean;
	defaultPageColor: string;
	defaultLineColor: string;
	defaultGridSize: GridSize;
	penWidth: number;
	/** Nib used by the pen tool. */
	penStyle: PenStyle;
	/** Hex color, or "auto" to follow the page tone. */
	penColor: string;
	/** The inks at hand on the tray: the first pen one always follows the paper. */
	trayInks: string[];
	trayHighlights: string[];
	highlighterColor: string;
	highlighterWidth: number;
	highlighterOpacity: number;
	textSize: number;
	/** Plain wheel zooms instead of scrolling the page. */
	wheelZooms: boolean;
	/** Fingers draw with the active tool instead of panning. */
	fingerDraws: boolean;
	/** Holding the pen still at the end of a drawing turns it into a clean shape. */
	holdToShape: boolean;
	showQuickTags: boolean;
	showMinimap: boolean;
	compactUi: boolean;
	/** Interface language; "auto" follows Obsidian's own setting. */
	language: LocaleSetting;
	calculatorDegrees: boolean;
	/** Local model server for the assistant pet, e.g. http://localhost:11434 */
	aiBaseUrl: string;
	/** Model the assistant runs; empty picks the first one the server offers. */
	aiModel: string;
	/** Show the assistant pet on the board. */
	showAssistantPet: boolean;
	/** What the assistant pet is called. */
	assistantName: string;
	/** Where the pet sits, as a fraction of the board (0..1); null keeps the default corner. */
	petX: number | null;
	petY: number | null;
	/** How big the pet is drawn, 0.6 to 1.6. */
	petScale: number;
	/** Leen greets you with a speech bubble when you hover him. */
	petBubbles: boolean;
	/** Send the board's text to the model without ticking the box every time. */
	aiUseBoardContext: boolean;
	/** Radius of the rubber, in screen pixels, and what it does to what it touches. */
	eraserSize: number;
	eraserMode: "stroke" | "partial";
	/** What the rubber may take: everything, or the highlighter alone. */
	eraserOnly: "all" | "highlighter";
	/** Whether lifting the rubber goes back to the pen that was in the hand. */
	eraserReturns: boolean;
	/** Default font for new text boxes. */
	defaultTextFont: CanvasFont;
	/** Colour a new sticky note starts with. */
	defaultStickyColor: string;
	/** Language the board reader expects when transcribing handwriting and images. */
	ocrLanguage: string;
	/** Never fall back to the web translator, so nothing depends on a quota. */
	/** Translate only with a model on this computer: private, but slow. */
	translationPrivateOnly: boolean;
	/** Languages the one-click translator uses on selected text. */
	translateFrom: string;
	translateTo: string;
	/** Examples of the user's handwriting, packed by ink-memory.ts. */
	inkMemory: string[];
}

export const DEFAULT_SETTINGS: NoteLensSettings = {
	defaultBackground: "dots",
	defaultMargin: false,
	defaultPageColor: DEFAULT_BG_COLOR,
	defaultLineColor: DEFAULT_LINE_COLOR,
	defaultGridSize: "medium",
	penWidth: 2.5,
	penStyle: "ballpoint",
	trayInks: ["#3b82f6", "#e5484d", "#30a46c", "#f59e0b"],
	trayHighlights: ["#facc15", "#86efac", "#67e8f9", "#f0abfc", "#fda4af"],
	penColor: "auto",
	eraserSize: 12,
	eraserMode: "stroke",
	eraserOnly: "all",
	eraserReturns: false,
	highlighterColor: "#facc15",
	highlighterWidth: 24,
	highlighterOpacity: 0.5,
	textSize: 20,
	wheelZooms: false,
	fingerDraws: false,
	holdToShape: true,
	showQuickTags: true,
	showMinimap: false,
	compactUi: false,
	language: "auto",
	calculatorDegrees: true,
	aiBaseUrl: "http://127.0.0.1:11434",
	aiModel: "",
	showAssistantPet: true,
	assistantName: "Leen",
	petX: null,
	petY: null,
	petScale: 1,
	petBubbles: true,
	aiUseBoardContext: false,
	defaultTextFont: "sans",
	defaultStickyColor: "#fff2a8",
	ocrLanguage: "es",
	translationPrivateOnly: false,
	translateFrom: "es",
	translateTo: "en",
	inkMemory: []
};

export function normalizeSettings(raw: unknown): NoteLensSettings {
	const s = { ...DEFAULT_SETTINGS, ...(typeof raw === "object" && raw ? raw as Partial<NoteLensSettings> : {}) };
	const hex = /^#[0-9a-f]{6}$/i;
	if (!hex.test(s.defaultPageColor)) s.defaultPageColor = DEFAULT_SETTINGS.defaultPageColor;
	if (!hex.test(s.defaultLineColor)) s.defaultLineColor = DEFAULT_SETTINGS.defaultLineColor;
	if (s.penColor !== "auto" && !hex.test(s.penColor)) s.penColor = "auto";
	if (!["auto", "es", "en"].includes(s.language)) s.language = "auto";
	if (!["ballpoint", "pencil", "fountain", "marker", "brush"].includes(s.penStyle)) s.penStyle = "ballpoint";
	if (typeof s.aiBaseUrl !== "string" || !/^https?:\/\//i.test(s.aiBaseUrl)) s.aiBaseUrl = DEFAULT_SETTINGS.aiBaseUrl;
	if (typeof s.aiModel !== "string") s.aiModel = "";
	s.showAssistantPet = s.showAssistantPet !== false;
	if (typeof s.assistantName !== "string" || !s.assistantName.trim()) s.assistantName = DEFAULT_SETTINGS.assistantName;
	// The pet was renamed; anyone still on the old default follows along.
	if (s.assistantName.trim() === "Canela") s.assistantName = DEFAULT_SETTINGS.assistantName;
	s.assistantName = s.assistantName.trim().slice(0, 24);
	const fraction = (value: unknown) => typeof value === "number" && isFinite(value) ? Math.min(Math.max(value, 0), 1) : null;
	s.petX = fraction(s.petX);
	s.petY = fraction(s.petY);
	s.petScale = typeof s.petScale === "number" && isFinite(s.petScale) ? Math.min(Math.max(s.petScale, 0.6), 1.6) : 1;
	s.petBubbles = s.petBubbles !== false;
	s.holdToShape = s.holdToShape !== false;
	s.aiUseBoardContext = s.aiUseBoardContext === true;
	if (typeof s.ocrLanguage !== "string" || !s.ocrLanguage) s.ocrLanguage = DEFAULT_SETTINGS.ocrLanguage;
	s.translationPrivateOnly = s.translationPrivateOnly === true;
	const inks = (value: unknown, fallback: string[]) =>
		Array.isArray(value) && value.length === fallback.length && value.every(v => typeof v === "string" && hex.test(v)) ? value as string[] : [...fallback];
	s.trayInks = inks(s.trayInks, DEFAULT_SETTINGS.trayInks);
	s.trayHighlights = inks(s.trayHighlights, DEFAULT_SETTINGS.trayHighlights);
	s.inkMemory = Array.isArray(s.inkMemory) ? s.inkMemory.filter((v: unknown) => typeof v === "string") : [];
	if (!["sans", "serif", "rounded", "mono"].includes(s.defaultTextFont)) s.defaultTextFont = "sans";
	if (!hex.test(s.defaultStickyColor)) s.defaultStickyColor = DEFAULT_SETTINGS.defaultStickyColor;
	if (!hex.test(s.highlighterColor)) s.highlighterColor = DEFAULT_SETTINGS.highlighterColor;
	s.eraserSize = Math.round(Math.min(Math.max(Number(s.eraserSize) || DEFAULT_SETTINGS.eraserSize, 4), 48));
	s.eraserMode = s.eraserMode === "partial" ? "partial" : "stroke";
	s.eraserOnly = s.eraserOnly === "highlighter" ? "highlighter" : "all";
	s.eraserReturns = s.eraserReturns === true;
	s.penWidth = Math.min(Math.max(Number(s.penWidth) || DEFAULT_SETTINGS.penWidth, 1), 18);
	s.highlighterWidth = Math.min(Math.max(Number(s.highlighterWidth) || DEFAULT_SETTINGS.highlighterWidth, 8), 48);
	s.highlighterOpacity = Math.min(Math.max(Number(s.highlighterOpacity) || DEFAULT_SETTINGS.highlighterOpacity, 0.1), 0.9);
	s.textSize = Math.min(Math.max(Number(s.textSize) || DEFAULT_SETTINGS.textSize, 10), 72);
	const legacyMargin = s.defaultBackground === "margin";
	if (legacyMargin) s.defaultBackground = "lines";
	else if (!PAPERS.some(paper => paper.id === s.defaultBackground)) s.defaultBackground = "dots";
	s.defaultMargin = legacyMargin || s.defaultMargin === true;
	if (!["small", "medium", "large"].includes(s.defaultGridSize)) s.defaultGridSize = "medium";
	return s;
}

/** Asks a local server for its models; null means nothing answered. */
async function probeLocalServer(base: string): Promise<string[] | null> {
	const alternatives = [base];
	if (base.includes("//localhost")) alternatives.push(base.replace("//localhost", "//127.0.0.1"));
	else if (base.includes("//127.0.0.1")) alternatives.push(base.replace("//127.0.0.1", "//localhost"));
	for (const candidate of alternatives) {
		const found = await probeOne(candidate);
		if (found) return found;
	}
	return null;
}

/** Reads `json[listKey][].{field}` out of an unverified response body. */
function pickNames(json: unknown, listKey: string, field: string): (string | undefined)[] | undefined {
	if (!json || typeof json !== "object") return undefined;
	const list = (json as Record<string, unknown>)[listKey];
	if (!Array.isArray(list)) return undefined;
	return list.map(entry => {
		if (!entry || typeof entry !== "object") return undefined;
		const value = (entry as Record<string, unknown>)[field];
		return typeof value === "string" ? value : undefined;
	});
}

async function probeOne(base: string): Promise<string[] | null> {
	for (const [url, pick] of [
		[`${base}/api/tags`, (json: unknown) => pickNames(json, "models", "name")],
		[`${base}/v1/models`, (json: unknown) => pickNames(json, "data", "id")]
	] as [string, (json: unknown) => (string | undefined)[] | undefined][]) {
		try {
			const origin = /^https?:\/\/[^/]+/i.exec(url)?.[0] ?? "";
			const response = await requestUrl({ url, method: "GET", headers: { Origin: origin, Referer: `${origin}/` }, throw: false });
			const names = pick(response.json);
			if (response.status < 400 && Array.isArray(names)) return names.filter((name): name is string => !!name);
		} catch { /* try the next shape */ }
	}
	return null;
}

declare const __NOTELENS_BUILD__: string;
/** Release version injected by esbuild; "desconocida" when running from source. */
const NOTELENS_BUILD = typeof __NOTELENS_BUILD__ === "string" ? __NOTELENS_BUILD__ : "desconocida";

type SettingGroup = "general" | "board" | "tools" | "ink" | "ai";
type SettingsFilter = "all" | "board" | "tools" | "ink" | "ai";

/** One row of the settings tab: what it is called, when it shows, how it draws. */
interface SettingItem {
	name: string;
	desc?: string;
	searchable?: boolean;
	visible?: () => boolean;
	group: SettingGroup;
	icon?: string;
	isHeading?: boolean;
	/** Loose DOM that belongs above the row, outside any setting. */
	before?: (containerEl: HTMLElement) => void;
	render: (setting: Setting) => void;
}

export class NoteLensSettingTab extends PluginSettingTab {
	private activeFilter: SettingsFilter = "all";
	private resetTimer: number | null = null;

	constructor(app: App, private plugin: OneNotePlugin) {
		super(app, plugin);
	}

	override display(): void {
		this.renderTab();
	}

	override hide(): void {
		if (this.resetTimer !== null) {
			window.clearTimeout(this.resetTimer);
			this.resetTimer = null;
		}
	}

	/**
	 * Every setting, named and described apart from how it is drawn. Obsidian
	 * 1.13 reads these so NoteLens answers its settings search; renderTab()
	 * draws the same list on older builds, so each setting is described once
	 * rather than twice.
	 */
	override getSettingDefinitions(): SettingDefinitionItem[] {
		return this.items().map(({ name, desc, searchable, visible, render }) =>
			({ name, desc, searchable, visible, render }));
	}

	/**
	 * Draws the tab. Kept apart from display() so that a change which adds,
	 * removes or enables a control can redraw without calling back into
	 * Obsidian's deprecated entry point.
	 */
	private renderTab(): void {
		const { containerEl } = this;
		if (this.resetTimer !== null) {
			window.clearTimeout(this.resetTimer);
			this.resetTimer = null;
		}
		containerEl.empty();
		containerEl.addClass("notelens-settings-tab");

		// Hero header with quick build stamp and two-click reset to defaults.
		const hero = containerEl.createDiv({ cls: "notelens-settings-hero" });
		const heroMain = hero.createDiv({ cls: "notelens-settings-hero-main" });
		const heroBadge = heroMain.createDiv({ cls: "notelens-settings-hero-badge" });
		setPenArt(heroBadge, "fountain");
		const heroCopy = heroMain.createDiv({ cls: "notelens-settings-hero-copy" });
		const titleRow = heroCopy.createDiv({ cls: "notelens-settings-hero-title-row" });
		titleRow.createSpan({ cls: "notelens-settings-hero-title", text: "NoteLens" });
		titleRow.createSpan({ cls: "notelens-settings-version-pill", text: `v${NOTELENS_BUILD}` });
		heroCopy.createDiv({ cls: "notelens-settings-hero-desc", text: tr("Pizarra infinita, tinta vectorial, Word/PowerPoint y estudio local en Obsidian.") });

		const heroActions = hero.createDiv({ cls: "notelens-settings-hero-actions" });
		const resetBtn = heroActions.createEl("button", { cls: "notelens-settings-reset-btn", text: tr("Restablecer ajustes") });
		let resetArmed = false;
		resetBtn.onclick = () => {
			if (!resetArmed) {
				resetArmed = true;
				resetBtn.addClass("is-armed");
				resetBtn.setText(tr("¿Confirmar restablecimiento?"));
				this.resetTimer = window.setTimeout(() => {
					resetArmed = false;
					resetBtn.removeClass("is-armed");
					resetBtn.setText(tr("Restablecer ajustes"));
					this.resetTimer = null;
				}, 3500);
				return;
			}
			if (this.resetTimer !== null) {
				window.clearTimeout(this.resetTimer);
				this.resetTimer = null;
			}
			const keptInkMemory = this.plugin.settings.inkMemory;
			Object.assign(this.plugin.settings, { ...DEFAULT_SETTINGS, inkMemory: keptInkMemory });
			setLocale(this.plugin.settings.language);
			void this.plugin.saveSettings();
			this.renderTab();
			new Notice(tr("Ajustes restablecidos a los valores por defecto."));
		};

		// Category filter tabs.
		const tabs = containerEl.createDiv({ cls: "notelens-settings-tabs" });
		const filters: { id: SettingsFilter; icon: string; label: string }[] = [
			{ id: "all", icon: "layout-grid", label: tr("Todo") },
			{ id: "board", icon: "grid", label: tr("Pizarra") },
			{ id: "tools", icon: "palette", label: tr("Herramientas") },
			{ id: "ink", icon: "pen-line", label: tr("Tinta y gestos") },
			{ id: "ai", icon: "cpu", label: tr("IA y traductor") }
		];
		for (const f of filters) {
			const pill = tabs.createEl("button", { cls: `notelens-settings-tab-pill ${this.activeFilter === f.id ? "is-active" : ""}` });
			setIcon(pill.createSpan({ cls: "notelens-settings-tab-icon" }), f.icon);
			pill.createSpan({ text: f.label });
			pill.onclick = () => {
				if (this.activeFilter === f.id) return;
				this.activeFilter = f.id;
				this.renderTab();
			};
		}

		// Live mini-board preview for paper + tools defaults.
		let refreshPreview: () => void = () => { /* mounted when preview is visible */ };
		if (this.activeFilter === "all" || this.activeFilter === "board" || this.activeFilter === "tools") {
			refreshPreview = this.mountLivePreview(containerEl);
			refreshPreview();
		}

		const visibleItems = this.items(refreshPreview).filter(item => {
			if (item.visible && !item.visible()) return false;
			if (this.activeFilter === "all") return true;
			return item.group === this.activeFilter;
		});

		let card: HTMLElement | null = null;
		const ensureCard = () => {
			if (!card) card = containerEl.createDiv({ cls: "notelens-settings-card" });
			return card;
		};
		for (const item of visibleItems) {
			if (item.isHeading) {
				card = containerEl.createDiv({ cls: "notelens-settings-card" });
				const headingSetting = new Setting(card);
				item.render(headingSetting);
				headingSetting.settingEl.addClass("notelens-settings-card-head");
				if (item.icon) {
					const iconWrap = createSpan({ cls: "notelens-settings-card-icon" });
					setIcon(iconWrap, item.icon);
					headingSetting.nameEl.prepend(iconWrap);
				}
				continue;
			}
			const host = ensureCard();
			item.before?.(host);
			item.render(new Setting(host));
		}

		containerEl.createEl("p", { cls: "setting-item-description notelens-settings-footnote", text: tr("Las herramientas y la interfaz cambian al momento en las pizarras abiertas. Lo que hay bajo «Pizarras nuevas» solo afecta a las que crees a partir de ahora.") });
	}

	private mountLivePreview(parent: HTMLElement): () => void {
		const wrap = parent.createDiv({ cls: "notelens-settings-preview-card" });
		const head = wrap.createDiv({ cls: "notelens-settings-preview-head" });
		const title = head.createDiv({ cls: "notelens-settings-preview-title" });
		setIcon(title.createSpan({ cls: "notelens-settings-card-icon" }), "eye");
		title.createSpan({ text: tr("Vista previa en vivo") });
		const meta = head.createSpan({ cls: "notelens-settings-preview-meta" });

		const stage = wrap.createDiv({ cls: "notelens-settings-preview" });
		const marginLine = stage.createDiv({ cls: "notelens-settings-preview-margin" });
		const svg = stage.createSvg("svg", { cls: "notelens-settings-preview-svg" });
		svg.setAttr("viewBox", "0 0 360 110");
		svg.setAttr("preserveAspectRatio", "none");
		const hlPath = svg.createSvg("path");
		hlPath.setAttr("d", "M 32 76 L 172 76");
		hlPath.setAttr("fill", "none");
		hlPath.setAttr("stroke-linecap", "square");
		const penPath = svg.createSvg("path");
		penPath.setAttr("d", "M 30 40 C 75 18, 120 62, 168 32 C 194 18, 224 46, 248 34");
		penPath.setAttr("fill", "none");
		penPath.setAttr("stroke-linecap", "round");

		const sampleText = stage.createDiv({ cls: "notelens-settings-preview-text", text: tr("Apuntes de clase") });
		const sticky = stage.createDiv({ cls: "notelens-settings-preview-sticky", text: tr("Recordatorio") });

		return () => {
			const s = this.plugin.settings;
			const light = isLightColor(s.defaultPageColor);
			const step = s.defaultGridSize === "small" ? 14 : s.defaultGridSize === "large" ? 30 : 22;
			const line = hexToRgba(s.defaultLineColor, light ? 0.28 : 0.3);
			let bgImage = "none";
			if (s.defaultBackground === "dots") bgImage = `radial-gradient(${line} 1.1px, transparent 1.25px)`;
			else if (s.defaultBackground === "grid") bgImage = `linear-gradient(${line} 1px, transparent 1px), linear-gradient(90deg, ${line} 1px, transparent 1px)`;
			else if (s.defaultBackground === "lines") bgImage = `linear-gradient(${line} 1px, transparent 1px)`;
			stage.setAttr("data-bg", s.defaultBackground);
			stage.setAttr("data-bg-tone", light ? "light" : "dark");
			stage.setCssProps({
				"--nl-prev-bg": s.defaultPageColor,
				"--nl-prev-img": bgImage,
				"--nl-prev-step": `${step}px ${step}px`
			});
			marginLine.toggleClass("hidden", !s.defaultMargin);
			const penHex = s.penColor === "auto" ? (light ? "#1f2937" : "#e5e7eb") : s.penColor;
			penPath.setAttr("stroke", penHex);
			penPath.setAttr("stroke-width", String(Math.min(14, Math.max(1.2, s.penWidth * 0.9))));
			penPath.setAttr("stroke-opacity", s.penStyle === "pencil" ? "0.78" : "0.96");
			hlPath.setAttr("stroke", s.highlighterColor);
			hlPath.setAttr("stroke-opacity", String(s.highlighterOpacity));
			hlPath.setAttr("stroke-width", String(Math.min(26, Math.max(10, s.highlighterWidth * 0.65))));
			sampleText.setCssProps({
				"--nl-prev-font": fontStack(s.defaultTextFont),
				"--nl-prev-size": `${Math.min(22, Math.max(13, Math.round(s.textSize * 0.85)))}px`,
				"--nl-prev-color": light ? "#111827" : "#f8fafc"
			});
			sticky.setCssProps({
				"--nl-prev-sticky-bg": s.defaultStickyColor,
				"--nl-prev-sticky-fg": isLightColor(s.defaultStickyColor) ? "#1e293b" : "#f8fafc"
			});
			meta.setText(`${s.penWidth} px · ${s.textSize} px`);
		};
	}

	private items(onPreview: () => void = () => {}): SettingItem[] {
		const s = this.plugin.settings;
		const save = () => { void this.plugin.saveSettings(); onPreview(); };
		const heading = (name: string, group: SettingGroup, icon: string): SettingItem =>
			({ name, group, icon, isHeading: true, searchable: false, render: (setting) => { setting.setName(name).setHeading(); } });
		const memory = detectMemoryGb();
		const suggestion = recommendedVisionModel(memory);
		// Assigned when the local-model note is drawn, and called from Probar.
		let paintStatus: (text: string, kind?: "info" | "ok" | "error") => void = () => { /* nothing to paint yet */ };
		const languages: Record<string, string> = {
			es: "Español", en: "English", fr: "Français", de: "Deutsch", it: "Italiano", pt: "Português", ca: "Català", eu: "Euskara",
			gl: "Galego", nl: "Nederlands", pl: "Polski", ru: "Русский", uk: "Українська", ar: "العربية", "zh-CN": "中文（简体）", ja: "日本語", ko: "한국어"
		};
		const petShown = () => EXPERIMENTAL.assistant && s.showAssistantPet;
		return [
			{
				group: "general",
				name: tr("Idioma"),
				desc: tr("«Automático» sigue el idioma de Obsidian. Las pizarras abiertas se actualizan al cambiarlo."),
				render: (setting) => { setting
					.setName(tr("Idioma"))
					.setDesc(tr("«Automático» sigue el idioma de Obsidian. Las pizarras abiertas se actualizan al cambiarlo."))
					.addDropdown(d => d
						.addOptions({ auto: tr("Automático"), es: "Español", en: "English" })
						.setValue(s.language)
						.onChange(v => {
							s.language = v as LocaleSetting;
							setLocale(s.language);
							save();
							// Redraw the tab itself so the change is visible at once.
							this.renderTab();
						})); }
			},
			heading(tr("Pizarras nuevas"), "board", "layout-template"),
			{
				group: "board",
				name: tr("Estilo de página"),
				desc: tr("Patrón de fondo con el que se crean las pizarras nuevas."),
				render: (setting) => { setting
					.setName(tr("Estilo de página"))
					.setDesc(tr("Patrón de fondo con el que se crean las pizarras nuevas."))
					.addDropdown(d => d
						.addOptions(Object.fromEntries(PAPERS.map(paper => [paper.id, tr(paper.label)])))
						.setValue(s.defaultBackground)
						.onChange(v => { s.defaultBackground = v as BackgroundPattern; save(); })); }
			},
			{
				group: "board",
				name: tr("Margen izquierdo"),
				desc: tr("Guía independiente que puede combinarse con cualquier estilo de página."),
				render: (setting) => { setting
					.setName(tr("Margen izquierdo"))
					.setDesc(tr("Guía independiente que puede combinarse con cualquier estilo de página."))
					.addToggle(toggle => toggle.setValue(s.defaultMargin).onChange(value => { s.defaultMargin = value; save(); })); }
			},
			{
				group: "board",
				name: tr("Tamaño de la cuadrícula"),
				desc: tr("Separación entre puntos, líneas o celdas de la rejilla."),
				render: (setting) => { setting
					.setName(tr("Tamaño de la cuadrícula"))
					.setDesc(tr("Separación entre puntos, líneas o celdas de la rejilla."))
					.addDropdown(d => d
						.addOptions({ small: tr("Pequeña"), medium: tr("Mediana"), large: tr("Grande") })
						.setValue(s.defaultGridSize)
						.onChange(v => { s.defaultGridSize = v as GridSize; save(); })); }
			},
			{
				group: "board",
				name: tr("Color de página"),
				render: (setting) => { setting
					.setName(tr("Color de página"))
					.addColorPicker(c => c.setValue(s.defaultPageColor).onChange(v => { s.defaultPageColor = v; save(); })); }
			},
			{
				group: "board",
				name: tr("Color de las líneas del fondo"),
				render: (setting) => { setting
					.setName(tr("Color de las líneas del fondo"))
					.addColorPicker(c => c.setValue(s.defaultLineColor).onChange(v => { s.defaultLineColor = v; save(); })); }
			},
			heading(tr("Herramientas"), "tools", "palette"),
			{
				group: "tools",
				name: tr("Grosor del lápiz"),
				desc: tr("Grosor inicial en píxeles."),
				render: (setting) => {
					const badge = setting.controlEl.createSpan({ cls: "notelens-slider-badge", text: `${s.penWidth} px` });
					setting
						.setName(tr("Grosor del lápiz"))
						.setDesc(tr("Grosor inicial en píxeles."))
						.addSlider(sl => sl.setLimits(1, 18, 0.5).setValue(s.penWidth).onChange(v => {
							s.penWidth = v;
							badge.setText(`${v} px`);
							save();
						}));
				}
			},
			{
				group: "tools",
				name: tr("Color del lápiz"),
				desc: tr("Con «Automático» la tinta es oscura en páginas claras y clara en páginas oscuras."),
				render: (setting) => { setting
					.setName(tr("Color del lápiz"))
					.setDesc(tr("Con «Automático» la tinta es oscura en páginas claras y clara en páginas oscuras."))
					.addToggle(t => t.setTooltip(tr("Automático")).setValue(s.penColor === "auto").onChange(v => {
						s.penColor = v ? "auto" : "#1f2937";
						save();
						this.renderTab();
					}))
					.addColorPicker(c => {
						c.setValue(s.penColor === "auto" ? "#1f2937" : s.penColor).onChange(v => { s.penColor = v; save(); });
						c.setDisabled(s.penColor === "auto");
					}); }
			},
			{
				group: "tools",
				name: tr("Subrayador"),
				desc: tr("Color, grosor y opacidad iniciales."),
				render: (setting) => {
					const badge = setting.controlEl.createSpan({ cls: "notelens-slider-badge", text: `${s.highlighterWidth} px · ${Math.round(s.highlighterOpacity * 100)}%` });
					const syncBadge = () => badge.setText(`${s.highlighterWidth} px · ${Math.round(s.highlighterOpacity * 100)}%`);
					setting
						.setName(tr("Subrayador"))
						.setDesc(tr("Color, grosor y opacidad iniciales."))
						.addColorPicker(c => c.setValue(s.highlighterColor).onChange(v => { s.highlighterColor = v; save(); }))
						.addSlider(sl => sl.setLimits(8, 48, 2).setValue(s.highlighterWidth).onChange(v => { s.highlighterWidth = v; syncBadge(); save(); }))
						.addSlider(sl => sl.setLimits(0.1, 0.9, 0.05).setValue(s.highlighterOpacity).onChange(v => { s.highlighterOpacity = v; syncBadge(); save(); }));
				}
			},
			{
				group: "tools",
				name: tr("Tamaño de texto"),
				render: (setting) => {
					const badge = setting.controlEl.createSpan({ cls: "notelens-slider-badge", text: `${s.textSize} px` });
					setting
						.setName(tr("Tamaño de texto"))
						.addSlider(sl => sl.setLimits(10, 72, 1).setValue(s.textSize).onChange(v => {
							s.textSize = v;
							badge.setText(`${v} px`);
							save();
						}));
				}
			},
			{
				group: "tools",
				name: tr("Punta del lápiz"),
				desc: tr("Trazo con el que empieza la herramienta de lápiz."),
				render: (setting) => { setting
					.setName(tr("Punta del lápiz"))
					.setDesc(tr("Trazo con el que empieza la herramienta de lápiz."))
					.addDropdown(d => d
						.addOptions({ ballpoint: tr("Bolígrafo"), pencil: tr("Lápiz"), fountain: tr("Pluma"), marker: tr("Rotulador"), brush: tr("Pincel") })
						.setValue(s.penStyle)
						.onChange(v => { s.penStyle = v as PenStyle; save(); })); }
			},
			{
				group: "tools",
				name: tr("Fuente del texto"),
				desc: tr("Tipografía con la que se crean los cuadros de texto."),
				render: (setting) => { setting
					.setName(tr("Fuente del texto"))
					.setDesc(tr("Tipografía con la que se crean los cuadros de texto."))
					.addDropdown(d => d
						.addOptions({ sans: tr("Sin remates"), serif: tr("Con remates"), rounded: tr("Redondeada"), mono: tr("Monoespaciada") })
						.setValue(s.defaultTextFont)
						.onChange(v => { s.defaultTextFont = v as CanvasFont; save(); })); }
			},
			{
				group: "tools",
				name: tr("Color de las notas adhesivas"),
				desc: tr("Papel con el que nace cada posit nuevo."),
				render: (setting) => { setting
					.setName(tr("Color de las notas adhesivas"))
					.setDesc(tr("Papel con el que nace cada posit nuevo."))
					.addDropdown(d => d
						.addOptions({ "#fff2a8": tr("Amarillo"), "#ffd9a0": tr("Naranja"), "#ffd7e5": tr("Rosa"), "#d8f5c9": tr("Verde"), "#cde8ff": tr("Azul"), "#eadbff": tr("Lila"), "#f4f1e8": tr("Blanco roto") })
						.setValue(s.defaultStickyColor)
						.onChange(v => { s.defaultStickyColor = v; save(); })); }
			},
			{
				group: "tools",
				name: tr("Calculadora en grados"),
				desc: tr("Desactívalo para trabajar en radianes por defecto."),
				render: (setting) => { setting
					.setName(tr("Calculadora en grados"))
					.setDesc(tr("Desactívalo para trabajar en radianes por defecto."))
					.addToggle(t => t.setValue(s.calculatorDegrees).onChange(v => { s.calculatorDegrees = v; save(); })); }
			},
			heading(tr("Comportamiento"), "ink", "mouse-pointer-click"),
			{
				group: "ink",
				name: tr("La rueda del ratón hace zoom"),
				desc: tr("Desactivado: la rueda desplaza la página y Ctrl+rueda hace zoom, como OneNote."),
				render: (setting) => { setting
					.setName(tr("La rueda del ratón hace zoom"))
					.setDesc(tr("Desactivado: la rueda desplaza la página y Ctrl+rueda hace zoom, como OneNote."))
					.addToggle(t => t.setValue(s.wheelZooms).onChange(v => { s.wheelZooms = v; save(); })); }
			},
			{
				group: "ink",
				name: tr("Dibujar con el dedo"),
				desc: tr("Activado: el dedo dibuja siempre con la herramienta activa; dos dedos desplazan y hacen zoom. Desactivado: el dedo dibuja hasta que uses un lápiz óptico, y a partir de ahí solo desplaza para no marcar la pizarra con la mano."),
				render: (setting) => { setting
					.setName(tr("Dibujar con el dedo"))
					.setDesc(tr("Activado: el dedo dibuja siempre con la herramienta activa; dos dedos desplazan y hacen zoom. Desactivado: el dedo dibuja hasta que uses un lápiz óptico, y a partir de ahí solo desplaza para no marcar la pizarra con la mano."))
					.addToggle(t => t.setValue(s.fingerDraws).onChange(v => { s.fingerDraws = v; save(); })); }
			},
			{
				group: "ink",
				name: tr("Mantener el lápiz convierte el dibujo en forma"),
				desc: tr("Dibuja un círculo, un rectángulo, un triángulo, un rombo, una línea o una flecha y deja el lápiz quieto un momento sin levantarlo: se convierte en la forma limpia. Ctrl+Z devuelve el trazo."),
				render: (setting) => { setting
					.setName(tr("Mantener el lápiz convierte el dibujo en forma"))
					.setDesc(tr("Dibuja un círculo, un rectángulo, un triángulo, un rombo, una línea o una flecha y deja el lápiz quieto un momento sin levantarlo: se convierte en la forma limpia. Ctrl+Z devuelve el trazo."))
					.addToggle(t => t.setValue(s.holdToShape).onChange(v => { s.holdToShape = v; save(); })); }
			},
			heading(tr("Escritura a mano"), "ink", "sigma"),
			{
				group: "ink",
				name: tr("Tu letra"),
				desc: tr("Cada símbolo que corriges o confirmas en «Revisar» al insertar una ecuación enseña a NoteLens cómo escribes. Solo se guardan medidas del trazo, en este dispositivo."),
				render: (setting) => {
					const count = () => tr("Ejemplos aprendidos de tu letra: {p0}", { p0: inkMemorySize() });
					setting
						.setName(tr("Tu letra"))
						.setDesc(tr("Cada símbolo que corriges o confirmas en «Revisar» al insertar una ecuación enseña a NoteLens cómo escribes. Solo se guardan medidas del trazo, en este dispositivo."));
					const status = setting.descEl.createDiv({ cls: "notelens-settings-ink-status", text: count() });
					setting.addButton(b => b.setButtonText(tr("Olvidar mi letra")).onClick(() => {
						forgetInk();
						status.setText(count());
					}));
				}
			},
			heading(tr("Interfaz"), "ink", "panel-top"),
			{
				group: "ink",
				name: tr("Mostrar etiquetas rápidas"),
				desc: tr("La fila de etiquetas (Importante, Duda, Idea clave…) bajo la barra de dibujo."),
				render: (setting) => { setting
					.setName(tr("Mostrar etiquetas rápidas"))
					.setDesc(tr("La fila de etiquetas (Importante, Duda, Idea clave…) bajo la barra de dibujo."))
					.addToggle(t => t.setValue(s.showQuickTags).onChange(v => { s.showQuickTags = v; save(); })); }
			},
			{
				group: "ink",
				name: tr("Minimapa visible al abrir"),
				render: (setting) => { setting
					.setName(tr("Minimapa visible al abrir"))
					.addToggle(t => t.setValue(s.showMinimap).onChange(v => { s.showMinimap = v; save(); })); }
			},
			{
				group: "ink",
				name: tr("Interfaz compacta"),
				desc: tr("Botones más pequeños y barras más estrechas."),
				render: (setting) => { setting
					.setName(tr("Interfaz compacta"))
					.setDesc(tr("Botones más pequeños y barras más estrechas."))
					.addToggle(t => t.setValue(s.compactUi).onChange(v => { s.compactUi = v; save(); })); }
			},
			{ ...heading(tr("Ayudante Leen"), "ai", "sparkles"), visible: () => EXPERIMENTAL.assistant },
			{
				group: "ai",
				name: tr("Mostrar a Leen"),
				desc: tr("Abre acciones rápidas para resumir, crear tareas, ordenar objetos y leer fórmulas. El chat local es opcional."),
				visible: () => EXPERIMENTAL.assistant,
				render: (setting) => { setting
					.setName(tr("Mostrar a Leen"))
					.setDesc(tr("Abre acciones rápidas para resumir, crear tareas, ordenar objetos y leer fórmulas. El chat local es opcional."))
					.addToggle(t => t.setValue(s.showAssistantPet).onChange(v => {
						s.showAssistantPet = v;
						save();
						this.renderTab();
					})); }
			},
			{
				group: "ai",
				name: tr("Tamaño de Leen"),
				desc: tr("Más pequeño estorba menos; más grande se toca mejor en una tableta."),
				visible: petShown,
				render: (setting) => {
					const badge = setting.controlEl.createSpan({ cls: "notelens-slider-badge", text: `${s.petScale.toFixed(1)}×` });
					setting
						.setName(tr("Tamaño de Leen"))
						.setDesc(tr("Más pequeño estorba menos; más grande se toca mejor en una tableta."))
						.addSlider(sl => sl.setLimits(0.6, 1.6, 0.1).setValue(s.petScale).onChange(v => {
							s.petScale = v;
							badge.setText(`${v.toFixed(1)}×`);
							save();
						}));
				}
			},
			{
				group: "ai",
				name: tr("Bocadillos de Leen"),
				desc: tr("El aviso que aparece al pasar el ratón por encima."),
				visible: petShown,
				render: (setting) => { setting
					.setName(tr("Bocadillos de Leen"))
					.setDesc(tr("El aviso que aparece al pasar el ratón por encima."))
					.addToggle(t => t.setValue(s.petBubbles).onChange(v => { s.petBubbles = v; save(); })); }
			},
			{
				group: "ai",
				name: tr("Devolver a Leen a su sitio"),
				desc: tr("Vuelve a la esquina inferior derecha si lo has arrastrado fuera de la vista."),
				visible: petShown,
				render: (setting) => { setting
					.setName(tr("Devolver a Leen a su sitio"))
					.setDesc(tr("Vuelve a la esquina inferior derecha si lo has arrastrado fuera de la vista."))
					.addButton(b => b.setButtonText(tr("Restablecer posición")).onClick(() => {
						s.petX = null;
						s.petY = null;
						save();
						new Notice(tr("Leen volverá a su esquina al reabrir la pizarra"));
					})); }
			},
			// The local model is not the pet's: the translator asks the same server,
			// so these settings stay visible whether or not Leen is on the board.
			heading(tr("Modelo local"), "ai", "cpu"),
			{
				group: "ai",
				name: tr("Servidor"),
				desc: tr("Ollama o LM Studio en tu propio equipo. Si «localhost» no responde, prueba con 127.0.0.1."),
				before: (containerEl) => {
					const aiIntro = containerEl.createDiv({ cls: "setting-item-description notelens-settings-note" });
					aiIntro.createDiv({ text: tr("La pizarra entera funciona sin modelo: resumen, ideas clave, plan de repaso, esquema, tarjetas, limpieza de texto, pulido de tinta y Pizarra → LaTeX se calculan aquí mismo.") });
					aiIntro.createDiv({ text: EXPERIMENTAL.assistant
						? tr("Un modelo local solo hace falta para dos cosas opcionales: el chat con Leen y la traducción sin cuotas. Nada sale de tu equipo en ninguno de los dos casos.")
						: tr("Un modelo local solo hace falta para la traducción sin cuotas, que es opcional. Nada sale de tu equipo.") });
					const aiStatus = containerEl.createDiv({ cls: "notelens-settings-status" });
					paintStatus = (text, kind = "info") => {
						aiStatus.setText(text);
						aiStatus.toggleClass("is-ok", kind === "ok");
						aiStatus.toggleClass("is-error", kind === "error");
					};
					paintStatus(tr("Sin comprobar. Tu equipo declara {p0} GB de RAM.", { p0: memory }));
				},
				render: (setting) => { setting
					.setName(tr("Servidor"))
					.setDesc(tr("Ollama o LM Studio en tu propio equipo. Si «localhost» no responde, prueba con 127.0.0.1."))
					.addText(t => t
						.setPlaceholder(tr("http://127.0.0.1:11434"))
						.setValue(s.aiBaseUrl)
						.onChange(v => { s.aiBaseUrl = v.trim() || DEFAULT_SETTINGS.aiBaseUrl; save(); }))
					.addButton(b => b.setButtonText(tr("Probar")).onClick(async () => {
						const base = s.aiBaseUrl.replace(/\/+$/, "");
						b.setButtonText(tr("Probando…"));
						b.setDisabled(true);
						const models = await probeLocalServer(base);
						b.setButtonText(tr("Probar"));
						b.setDisabled(false);
						if (models === null) {
							paintStatus(tr("Sin respuesta en {p0}. Arranca el servidor (por ejemplo «ollama serve») y vuelve a probar.", { p0: base }), "error");
							return;
						}
						if (!models.length) {
							paintStatus(tr("Responde, pero no tiene ningún modelo. Descarga uno: {p0}", { p0: suggestion.pull }), "error");
							return;
						}
						// Ranking answers the question the raw list does not: which of
						// these actually suits this computer.
						const best = rankModels(models, memory)[0];
						paintStatus(tr("Conectado · {p0} modelo(s). Usaría «{p1}»: {p2}", { p0: models.length, p1: best?.model ?? models[0], p2: best?.reason ?? "" }), "ok");
					})); }
			},
			{
				group: "ai",
				name: tr("Modelo preferido"),
				desc: tr("Vacío = el mejor que quepa en tu memoria.", {}),
				render: (setting) => { setting
					.setName(tr("Modelo preferido"))
					.setDesc(tr("Vacío = el mejor que quepa en tu memoria.", {}))
					.addText(t => t
						.setPlaceholder(tr("automático"))
						.setValue(s.aiModel)
						.onChange(v => { s.aiModel = v.trim(); save(); })); }
			},
			{
				group: "ai",
				name: tr("Usar la pizarra como contexto"),
				desc: tr("Marca la casilla del chat desde el principio, para preguntar siempre sobre tus apuntes."),
				render: (setting) => { setting
					.setName(tr("Usar la pizarra como contexto"))
					.setDesc(tr("Marca la casilla del chat desde el principio, para preguntar siempre sobre tus apuntes."))
					.addToggle(t => t.setValue(s.aiUseBoardContext).onChange(v => { s.aiUseBoardContext = v; save(); })); }
			},
			heading(tr("Traductor"), "ai", "languages"),
			{
				group: "ai",
				name: tr("Traducir solo en tu ordenador"),
				desc: tr("Desactivado, traduce al instante con servicios gratuitos sin clave ni cuota. Actívalo para que el texto no salga de tu equipo: traduce el modelo local, que es privado pero tarda bastante más."),
				render: (setting) => { setting
					.setName(tr("Traducir solo en tu ordenador"))
					.setDesc(tr("Desactivado, traduce al instante con servicios gratuitos sin clave ni cuota. Actívalo para que el texto no salga de tu equipo: traduce el modelo local, que es privado pero tarda bastante más."))
					.addToggle(t => t.setValue(s.translationPrivateOnly).onChange(v => { s.translationPrivateOnly = v; save(); })); }
			},
			{
				group: "ai",
				name: tr("Idioma de la transcripción"),
				desc: tr("Idioma que espera el lector de la pizarra al reconocer texto escrito a mano o dentro de imágenes."),
				render: (setting) => { setting
					.setName(tr("Idioma de la transcripción"))
					.setDesc(tr("Idioma que espera el lector de la pizarra al reconocer texto escrito a mano o dentro de imágenes."))
					.addDropdown(d => d.addOptions(languages).setValue(s.ocrLanguage).onChange(v => { s.ocrLanguage = v; save(); })); }
			},
			{
				group: "ai",
				name: tr("Traducir de … a …"),
				desc: tr("Idiomas que usa el botón Traducir sobre el texto seleccionado."),
				render: (setting) => { setting
					.setName(tr("Traducir de … a …"))
					.setDesc(tr("Idiomas que usa el botón Traducir sobre el texto seleccionado."))
					.addDropdown(d => d.addOptions(languages).setValue(s.translateFrom).onChange(v => { s.translateFrom = v; save(); }))
					.addDropdown(d => d.addOptions(languages).setValue(s.translateTo).onChange(v => { s.translateTo = v; save(); })); }
			}
		];
	}
}
