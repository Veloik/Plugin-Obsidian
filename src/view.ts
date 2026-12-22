import { PAPERS, paperLayers } from "./paper";
import { Arrangement, Box, arrange } from "./arrange";
import { captureScene, drawPageThumbnail } from "./scene-image";
import { cellText, isFormula, sortRows, toMarkdownTable } from "./table-formulas";
import { grade, isDue } from "./review";
import { createReviewPanel } from "./review-panel";
import { BoardCommand, createCommandPalette } from "./command-palette";
import { STARTERS, StarterId, buildStarter, drawStarter } from "./starters";
import { localStamp } from "./local-date";
import { HostWindow, WindowBinding, windowOf } from "./windows";
import { tidyFormulaText } from "./formula-text";
export { tidyFormulaText } from "./formula-text";
import { clipInkToRect } from "./ink-region";
import { FileView, Menu, Notice, Platform, TAbstractFile, TFile, WorkspaceLeaf, finishRenderMath, loadMathJax, loadPrism, renderMath, setIcon } from "obsidian";
import { AngleUnit, createCalculatorPanel } from "./calculator";
import { createRecorderPanel, formatClock, RecorderPanel } from "./recorder";
import { toRenderableLatex } from "./asciimath";
import { MATH_GROUPS, insertMathSnippet } from "./math-palette";
import { buildSharePackage, importSharePackage as importShareArchive } from "./exchange";
import { TranslationSource, createTranslatorPanel } from "./translator";
import { createA4Pdf, getCanvasContentBounds } from "./pdf-export";
import { RasterImage, rasterizeMath, rasterizeTextBox } from "./dom-raster";
import type OneNotePlugin from "./main";
import { CanvasRenderer, HIGHLIGHTER_NIB } from "./renderer";
import { trackMobileEditor, mountMobileBoard, keepAboveKeyboard } from "./mobile-editor";
import { CANVAS_FONTS, fontStack } from "./fonts";
import { LIST_MARK, LIST_PREFIX, ListKind, listKindOf, parseInline, planListToggle, runsFromInline, runsToMarked, runsToPlain } from "./rich-text";
import { BaseStyle, closeEditable, editableText, paintEditable, readRuns, renderRuns, selectOffsets, selectionOffsets, spliceRuns, styleAcross, styleRange, surroundSelection, unwrapCode } from "./rich-editor";
import { HistoryManager } from "./history";
import { PersistenceManager } from "./persistence";
import { conflictOriginal, mergeDocuments } from "./sync";
import {
	Badge, CanvasFont, CanvasTable, DocumentPage, Embed, EmbedKind, OneNoteDocument, PenStyle, Shape, ShapeKind, Stroke, StudyState, TextBox, ViewportBookmark,
	ChartData, createDocumentPage, createEmptyDocument, genId, migrateDocument
} from "./types";
import { clamp, cutStrokeAround, hexToRgba, hitTestStrokes, isLightColor, setColorAlpha, shapeHit, stripLeadingEmoji } from "./tools";
import { newOfficeFile } from "./office";
import { OfficeTemplateModal, officeTitle } from "./office-view";
import { EmbedHost, EpubModeModal, ImagePickModal, NoteOrBoardPickModal, PdfModeModal, PdfPickModal, VaultFilePickModal, VideoInsertModal, renderEmbedFrame } from "./embeds";
import { createNavigatorPanel, isBoardFile } from "./navigator";
import { recognizeFormula, recognizeImage } from "./ocr";
import { pickFormulaCandidate, recognizeInkFormula } from "./ink-math";
import { recognizeInkText } from "./ink-text";
import { foldForSearch, inkRuns, inkTextMatches } from "./ink-search";
import { recognizeShape } from "./ink-shape";
import { ChartEditorModal, DEFAULT_CHART, specFromTable } from "./charts";
import { HoverNoteContent, HoverNoteLook, HoverNoteModal } from "./hover-note";
import { showDrawing, tagPicture } from "./tag-ink";
import { InkEquationModal } from "./ink-equation";
import { AssistantAction, BoardUtility, createAssistantPet } from "./assistant";
import { EXPERIMENTAL } from "./features";
import { panelHooks, PEN_STYLES, EraserMode, QUICK_TAGS, QuickTag, SelectionMode, ToolId, ToolbarHost, createBoardTitle, createBookmarksControl, createFocusModeControl, createNavigationControls, createPagesControl, createPanelSearch, createQuickTagsBar, createSettingsPanel, createToolbar, matchesPanelSearch, quickTagById } from "./ui";
import { BackgroundPattern, DEFAULT_BG_COLOR, DEFAULT_LINE_COLOR, GridSize, TextRun } from "./types";
import { Locale, getLocale, tr } from "./i18n";

export const VIEW_TYPE_ONENOTE = "onenote-canvas-view";

const MIN_SCALE = 0.15;
const MAX_SCALE = 4;
const GRID_CELLS: Record<GridSize, number> = { small: 18, medium: 26, large: 40 };
const A4_SCENE_W = 794;
const A4_SCENE_H = 1123;
const TEXT_COLORS = ["#f8fafc", "#111827", "#38bdf8", "#ef4444", "#22c55e", "#a855f7", "#eab308"];
/** Tints for `==resaltado==` inside a text box: the same felt colours as the marker. */
const TEXT_HIGHLIGHTS = ["#fde68a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#ddd6fe", "#a7f3d0", "#fed7aa"];
const DEFAULT_TEXT_HIGHLIGHT = TEXT_HIGHLIGHTS[0];

// ---------------------------------------------------------------------------
// Syntax highlighting without markup
// ---------------------------------------------------------------------------

/** One node of Prism's token tree: a literal run, or a typed span holding more. */
type PrismToken = string | { type: string; alias?: string | string[]; content: PrismToken | PrismToken[] };

/** One piece of highlighted code: its text, and the token classes it wears. */
interface CodePiece { text: string; cls: string[] }

/**
 * Prism's token tree flattened into the pieces it paints, in order, each
 * carrying the classes of every token it sits inside. Nesting is what the
 * tree is for; a flat list is what can be cut into lines.
 */
function flattenPrismTokens(tokens: PrismToken | PrismToken[], cls: string[] = []): CodePiece[] {
	const out: CodePiece[] = [];
	for (const token of Array.isArray(tokens) ? tokens : [tokens]) {
		if (typeof token === "string") {
			if (token) out.push({ text: token, cls });
			continue;
		}
		const aliases = Array.isArray(token.alias) ? token.alias : token.alias ? [token.alias] : [];
		const own = [...cls, "token", token.type, ...aliases].filter(Boolean);
		out.push(...flattenPrismTokens(token.content, own));
	}
	return out;
}

/**
 * Cuts those pieces at every newline. A block comment or a template string is
 * one token spanning several lines, and each line has to carry its own share
 * of it to be drawn in a row of its own.
 */
function splitTokensIntoLines(pieces: CodePiece[]): CodePiece[][] {
	const lines: CodePiece[][] = [[]];
	for (const piece of pieces) {
		const parts = piece.text.split("\n");
		parts.forEach((part, index) => {
			if (index > 0) lines.push([]);
			if (part) lines[lines.length - 1].push({ text: part, cls: piece.cls });
		});
	}
	return lines;
}

/** Enter inside a list item starts the next item; Enter on an empty item ends the list. Returns false when the line is not a list. */
function continueList(editor: HTMLTextAreaElement): boolean {
	const value = editor.value;
	const start = editor.selectionStart;
	const lineStart = value.lastIndexOf("\n", start - 1) + 1;
	const line = value.slice(lineStart, start);
	const kind = listKindOf(line);
	if (!kind) return false;
	const indent = /^\s*/.exec(line)?.[0] ?? "";
	const body = line.replace(LIST_PREFIX, "").trim();
	if (!body) {
		// Empty item: leave the list.
		editor.setRangeText("", lineStart, start, "end");
		return true;
	}
	let mark = LIST_MARK[kind];
	if (kind === "number") {
		const n = parseInt(/\d+/.exec(line)?.[0] ?? "0", 10);
		mark = `${n + 1}. `;
	}
	editor.setRangeText("\n" + indent + mark, start, editor.selectionEnd, "end");
	return true;
}

/** Board objects travel through the clipboard as text with this prefix, so they paste into any board. */
const CLIP_PREFIX = "notelens-clip:";
/** Remembers that this vault is used with a stylus, so fingers stop drawing. */
const PEN_SEEN_KEY = "notelens-pen-seen";
/** Set once the reader picks what a finger does, which ends the default below. */
const FINGER_CHOICE_KEY = "notelens-finger-choice";
interface ClipboardPayload {
	notelens: 1;
	strokes: Stroke[];
	shapes: Shape[];
	badges: Badge[];
	texts: TextBox[];
	tables: CanvasTable[];
	embeds: Embed[];
}

/** Languages offered for code blocks: Prism id and label. */
const CODE_LANGUAGES: [string, string][] = [
	["plaintext", "Texto"], ["javascript", "JavaScript"], ["typescript", "TypeScript"], ["python", "Python"],
	["java", "Java"], ["c", "C"], ["cpp", "C++"], ["csharp", "C#"], ["go", "Go"], ["rust", "Rust"],
	["kotlin", "Kotlin"], ["swift", "Swift"], ["php", "PHP"], ["ruby", "Ruby"], ["sql", "SQL"],
	["bash", "Bash"], ["powershell", "PowerShell"], ["markup", "HTML / XML"], ["css", "CSS"], ["json", "JSON"],
	["yaml", "YAML"], ["markdown", "Markdown"], ["latex", "LaTeX"], ["matlab", "MATLAB"], ["r", "R"]
];

const LANGUAGE_ALIASES: Record<string, string> = {
	js: "javascript", jsx: "javascript", mjs: "javascript", ts: "typescript", tsx: "typescript", py: "python", py3: "python",
	sh: "bash", shell: "bash", zsh: "bash", "c++": "cpp", cc: "cpp", "c#": "csharp", cs: "csharp", yml: "yaml",
	tex: "latex", html: "markup", xml: "markup", svg: "markup", md: "markdown", ps1: "powershell", rb: "ruby",
	kt: "kotlin", rs: "rust", golang: "go", octave: "matlab", text: "plaintext", txt: "plaintext"
};

/**
 * What each language is recognised by. Every pattern is a shape that belongs
 * to one language and reads as ordinary text in the others, so a snippet only
 * scores where it really comes from. Order breaks ties: the more particular
 * language of a pair — TypeScript over JavaScript, C++ over C — comes first.
 */
const LANGUAGE_SIGNS: [string, RegExp[]][] = [
	["python", [/^[ \t]*def [\w_]+\s*\(.*\)\s*(?:->[^:]+)?:/m, /^[ \t]*from [\w.]+ import /m, /^[ \t]*(?:el)?if .+:[ \t]*$/m, /^[ \t]*class [\w_]+(?:\(.*\))?:/m, /\bself\b/, /\b(?:None|True|False)\b/, /\bprint\(/, /^[ \t]*(?:for|while) .+:[ \t]*$/m]],
	["typescript", [/\binterface [A-Z]\w*\s*\{/, /^[ \t]*(?:export )?type [A-Z]\w* =/m, /:\s*(?:string|number|boolean|void|any|unknown)\b/, /\bimplements \w/, /\bas [A-Z]\w*\b/, /\breadonly \w/, /\benum [A-Z]\w*/]],
	["javascript", [/\b(?:const|let|var) \w+\s*=/, /\bfunction\s*\w*\s*\(/, /=>\s*[{(]/, /\bconsole\.log\(/, /\b(?:require|import)\s*[(\w]/, /\bdocument\.querySelector/, /===|!==/]],
	["csharp", [/\busing System\b/, /\bnamespace \w/, /\bpublic (?:class|static|void|string|int)\b/, /\bConsole\.Write/, /\bvar \w+\s*=\s*new\b/]],
	["java", [/\bpublic class \w/, /\bpublic static void main\b/, /\bSystem\.out\.print/, /\bimport java\./, /\b(?:private|protected) \w+ \w+\s*[;=(]/]],
	["kotlin", [/\bfun \w+\s*\(/, /\bval \w+\s*[:=]/, /\bvar \w+\s*:\s*\w/, /\bprintln\(/]],
	["swift", [/\bfunc \w+\s*\(/, /\blet \w+\s*[:=]/, /\bimport (?:Foundation|SwiftUI|UIKit)\b/, /\bguard let\b/]],
	["go", [/\bpackage main\b/, /\bfunc \w+\s*\([^)]*\)\s*\w*\s*\{/, /:=/, /\bfmt\.(?:Print|Sprint)/, /\bimport \(/]],
	["rust", [/\bfn \w+\s*\(/, /\blet mut \b/, /\bprintln!\(/, /\bimpl \w/, /\b(?:pub|use) (?:fn|struct|crate|std)\b/, /->\s*(?:Result|Option|\w+)</]],
	["cpp", [/#include\s*<(?:iostream|vector|string|map)>/, /\bstd::/, /\bcout\s*<</, /\btemplate\s*</, /\busing namespace std\b/]],
	["c", [/#include\s*<(?:stdio|stdlib|string)\.h>/, /\bprintf\s*\(/, /\bint main\s*\(/, /\bmalloc\s*\(/, /\bstruct \w+\s*\{/]],
	["php", [/<\?php/, /\$\w+\s*=/, /\becho\b/, /\bfunction \w+\s*\(\s*\$/]],
	["ruby", [/\bdef \w+[\s(]/, /^[ \t]*end[ \t]*$/m, /\bputs\b/, /\brequire ['"]/, /\bdo \|\w+\|/]],
	["sql", [/\bSELECT\b[\s\S]+\bFROM\b/i, /\bINSERT INTO\b/i, /\bCREATE TABLE\b/i, /\b(?:LEFT|INNER|RIGHT) JOIN\b/i, /\b(?:GROUP|ORDER) BY\b/i, /\bUPDATE\b[\s\S]+\bSET\b/i]],
	["powershell", [/\bGet-\w+|\bSet-\w+|\bNew-\w+/, /\bWrite-(?:Host|Output)\b/, /\bparam\s*\(/i, /\$\w+\s*=\s*/]],
	["bash", [/^#!.*\b(?:ba|z)?sh\b/m, /^[ \t]*(?:echo|cd|mkdir|rm|cp|mv|grep|sed|awk|curl|chmod) /m, /\$\{\w+\}/, /^[ \t]*(?:if|for|while) .*(?:; then|; do)[ \t]*$/m, /\|\s*(?:grep|awk|sed|xargs)\b/]],
	["css", [/^[ \t]*[.#]?[\w-]+[^\n{]*\{[^}]*:[^}]*;/m, /\b(?:margin|padding|display|color|background|font-size)\s*:/, /@media\b/, /\b\d+(?:px|rem|em|vh|vw)\b/]],
	["markup", [/<\/(?:div|span|p|body|html|head|section|li|ul|table)>/, /<(?:!DOCTYPE html|html|div|span|p)\b/i, /<\w+[^>]*\/>/, /<\?xml\b/]],
	["yaml", [/^[ \t]*[\w-]+:\s*(?:$|[^{[\n])/m, /^[ \t]*- [\w"']/m, /^---[ \t]*$/m]],
	["latex", [/\\(?:begin|end)\{\w+\}/, /\\(?:documentclass|usepackage|section|frac|textbf)\b/, /\$\$[\s\S]+\$\$/]],
	["markdown", [/^#{1,6} \S/m, /^[ \t]*[-*+] \S/m, /\[[^\]]+\]\([^)]+\)/, /^>[ \t]/m, /\*\*[^*]+\*\*/]],
	["r", [/<-\s*(?:function|c\()/, /\blibrary\(\w+\)/, /\bdata\.frame\(/, /\bggplot\(/]],
	["matlab", [/^[ \t]*function\s+(?:\[?[\w, ]+\]?\s*=\s*)?\w+\(/m, /\bdisp\(/, /^[ \t]*end[ \t]*$/m, /\bzeros\(|\bones\(/]]
];

/**
 * Guesses what a snippet is written in, so code pasted without a fence is
 * highlighted without anyone picking from a list. It answers null rather than
 * guess badly: one stray match is a coincidence, not a language.
 */
function detectLanguage(text: string): string | null {
	const source = text.trim();
	if (source.length < 12) return null;
	// JSON says what it is better than any pattern can: it either parses or not.
	if (/^[[{]/.test(source) && /[}\]]$/.test(source)) {
		try {
			const parsed: unknown = JSON.parse(source);
			if (parsed && typeof parsed === "object") return "json";
		} catch { /* not JSON after all; the patterns below still get their turn */ }
	}
	let best: { id: string; score: number } | null = null;
	for (const [id, signs] of LANGUAGE_SIGNS) {
		let score = 0;
		for (const sign of signs) if (sign.test(source)) score++;
		if (score > (best?.score ?? 0)) best = { id, score };
	}
	return best && best.score >= 2 ? best.id : null;
}

/** Maps user-written or fenced language names to a Prism id. */
function normalizeLanguage(raw: string | undefined): string {
	const key = (raw ?? "").trim().toLowerCase();
	if (!key) return "plaintext";
	return LANGUAGE_ALIASES[key] ?? key;
}

/** The only tools whose long press asks for the board menu instead of drawing. */
const CANVAS_MENU_TOOLS: ToolId[] = ["hand", "select"];
/**
 * What rides above the ink, and so cannot be painted on: the tags and section
 * markers a notebook is organised by, and everything you operate rather than
 * annotate — a video, a recording, a chart, a table, a link to another note
 * or board, and the note cards and code blocks that carry their own buttons.
 * A page, a picture and prose stay underneath: writing on those is the point.
 */
/** Accent colours a table can take, as [id, name]; the id is what the file stores. */
const TABLE_COLORS: [string, string][] = [
	["sky", "Azul"], ["violet", "Violeta"], ["emerald", "Verde"], ["amber", "Ámbar"], ["rose", "Rosa"], ["slate", "Gris"]
];
const TABLE_ACCENTS: Record<string, string> = {
	sky: "#38bdf8", violet: "#a78bfa", emerald: "#34d399", amber: "#f59e0b", rose: "#fb7185", slate: "#94a3b8"
};
const tableAccent = (id: string | undefined) => TABLE_ACCENTS[id ?? "sky"] ?? TABLE_ACCENTS.sky;

const INK_FREE_EMBEDS: EmbedKind[] = ["youtube", "web-video", "video", "audio", "epub", "office", "file", "note", "board", "chart"];
/** How far a finger may slide on something live and still be read as a tap, in pixels. */
const TAP_SLOP = 8;
/** How long a press may last and still be a tap rather than a drag or a stroke. */
const TAP_MAX_MS = 350;
/** How close two taps must be to read as one double tap. */
const DOUBLE_TAP_MS = 320;

type RulerMode = "ruler" | "protractor";
// The straight ruler's height, in the stylesheet and in the scale it draws.
const RULER_HEIGHT = 54;

/** A rich box as it stood, and where the selection was, for one undo step. */
interface RichSnapshot { runs: TextRun[]; from: number; to: number }

/** Sets or clears one of the plain marks a run can wear. */
function withMark(run: TextRun, key: "bold" | "italic" | "underline" | "strike", on: boolean): TextRun {
	const next: TextRun = { ...run };
	if (on) next[key] = true; else delete next[key];
	return next;
}

/**
 * What a formatting command does to one run, given what the selection already
 * wears. A command that is already on turns off, the way a toolbar toggle does.
 */
function richChange(command: string, value: string | undefined, current: Partial<TextRun>): ((run: TextRun) => TextRun) | null {
	switch (command) {
		case "bold": case "italic": case "underline": {
			const key = command;
			const on = !current[key];
			return run => withMark(run, key, on);
		}
		case "strikeThrough": {
			const on = !current.strike;
			return run => withMark(run, "strike", on);
		}
		case "hiliteColor": {
			const tint = !value || value === "transparent" ? "" : value;
			return run => {
				const next: TextRun = { ...run };
				if (tint) next.mark = tint; else delete next.mark;
				return next;
			};
		}
		case "foreColor": {
			return run => {
				const next: TextRun = { ...run };
				if (value) next.color = value; else delete next.color;
				return next;
			};
		}
		case "removeFormat":
			return run => ({ text: run.text });
		default:
			return null;
	}
}

interface SelectionResizeSnapshot {
	bounds: { x: number; y: number; w: number; h: number };
	strokes: Map<string, { points: { x: number; y: number }[]; width: number }>;
	shapes: Map<string, { x: number; y: number; w: number; h: number; width: number }>;
	badges: Map<string, { x: number; y: number; scale: number }>;
	texts: Map<string, { x: number; y: number; w: number; h: number }>;
	tables: Map<string, { x: number; y: number; w: number; h: number }>;
	embeds: Map<string, { x: number; y: number; w: number; h: number }>;
}

/** The slice of Prism this board uses; `loadPrism()` is typed `any`. */
type PrismLib = { tokenize: (code: string, grammar: unknown) => PrismToken[]; languages: Record<string, unknown> };

export class OneNoteCanvasView extends FileView implements ToolbarHost, EmbedHost {
	plugin: OneNotePlugin;
	override allowNoFile = false;
	data: OneNoteDocument = createEmptyDocument();

	private renderer!: CanvasRenderer;
	private history!: HistoryManager;
	private saver!: PersistenceManager;

	workspaceEl!: HTMLElement;
	stageEl!: HTMLElement;
	domLayerEl!: HTMLElement;
	/** Above the ink: tags, section markers and the card a tag opens. */
	private topStageEl!: HTMLElement;
	private topLayerEl!: HTMLElement;

	// --- Tool state (ToolbarHost) ---
	currentTool: ToolId = "pen";
	shapeKind: ShapeKind = "rectangle";
	strokeColor = "#e5e7eb";
	highlighterColor = hexToRgba("#facc15", 0.5);
	strokeWidth = 2.5;
	strokeIntensity = 1;
	penStyle: PenStyle = "ballpoint";
	highlighterColorHex = "#facc15";
	highlighterWidth = 24;
	highlighterIntensity = 0.5;
	eraserSize = 12;
	eraserMode: EraserMode = "stroke";
	eraserOnly: "all" | "highlighter" = "all";
	eraserReturns = false;
	/** The pen that was in the hand before the rubber, to go back to it. */
	private toolBeforeEraser: ToolId = "pen";
	private lastErasePoint: { x: number; y: number } | null = null;
	private eraseGhostEl: SVGElement | null = null;
	private rememberTimer: number | null = null;
	selectionMode: SelectionMode = "rect";
	private lassoPoints: { x: number; y: number }[] = [];
	private lassoEl: SVGSVGElement | null = null;
	private searchEl: HTMLElement | null = null;
	private searchHits: { id: string; x: number; y: number; box?: { x: number; y: number; w: number; h: number } }[] = [];
	private searchIndex = -1;
	/** Handwriting already read for search, by run of strokes (see ink-search.ts). */
	private inkReadings = new Map<string, string>();
	private rerunSearch: (() => void) | null = null;
	private inkIndexing = false;
	/** Draw-and-hold: where the pen came to rest, and the timer that turns the stroke into a shape. */
	private holdAnchor: { x: number; y: number } | null = null;
	private holdTimer: number | null = null;
	/** Last copied objects, so pasting works even when the system clipboard refuses text. */
	private clipboardPayload: ClipboardPayload | null = null;
	private lastPointerClient: { x: number; y: number } | null = null;
	private pasteCount = 0;
	textSize = 20;
	textColor = "#f8fafc";
	textFont: CanvasFont = "sans";
	shapeFillColor = "#38bdf8";
	shapeFillOpacity = 0.18;
	shapeFillEnabled = true;
	penColorHex = "#e5e7eb";
	/** Until the user picks a color, ink and text follow the page tone. */
	private penColorChosen = false;
	private textColorChosen = false;
	recentColors: string[] = [];
	activeBadgeTag: QuickTag | null = null;

	get background(): BackgroundPattern { return this.data.background; }
	get marginEnabled(): boolean { return this.data.marginEnabled || this.data.background === "margin"; }
	get backgroundColor(): string { return this.data.backgroundColor; }
	get lineColor(): string { return this.data.lineColor; }
	get gridSize(): GridSize { return this.data.gridSize ?? "medium"; }

	private belongsToActivePage(item: { pageId?: string }): boolean {
		return (item.pageId ?? this.data.activePageId) === this.data.activePageId;
	}

	private get pageStrokes(): Stroke[] { return this.data.strokes.filter(item => this.belongsToActivePage(item)); }
	private get pageShapes(): Shape[] { return this.data.shapes.filter(item => this.belongsToActivePage(item)); }
	private get pageBadges(): Badge[] { return this.data.badges.filter(item => this.belongsToActivePage(item)); }
	private get pageTexts(): TextBox[] { return this.data.texts.filter(item => this.belongsToActivePage(item)); }
	private get pageTables(): CanvasTable[] { return this.data.tables.filter(item => this.belongsToActivePage(item)); }
	private get pageEmbeds(): Embed[] { return this.data.embeds.filter(item => this.belongsToActivePage(item)); }

	/** A filtered document view used by bounds, minimap and single-page PDF export. */
	private activePageDocument(): OneNoteDocument {
		return {
			...this.data,
			strokes: this.pageStrokes,
			shapes: this.pageShapes,
			badges: this.pageBadges,
			texts: this.pageTexts,
			tables: this.pageTables,
			embeds: this.pageEmbeds,
			bookmarks: this.data.bookmarks.filter(item => this.belongsToActivePage(item))
		};
	}

	private syncActivePageMeta(): void {
		const page = this.data.pages.find(item => item.id === this.data.activePageId);
		if (!page) return;
		page.viewTransform = { ...this.data.viewTransform };
		page.background = this.data.background;
		page.marginEnabled = this.marginEnabled;
		page.backgroundColor = this.data.backgroundColor;
		page.lineColor = this.data.lineColor;
		page.gridSize = this.data.gridSize;
		page.a4Guides = this.data.a4Guides;
	}

	private applyPageMeta(page: DocumentPage): void {
		this.data.activePageId = page.id;
		this.data.viewTransform = { ...page.viewTransform };
		this.data.background = page.background === "margin" ? "lines" : page.background;
		this.data.marginEnabled = page.marginEnabled || page.background === "margin";
		this.data.backgroundColor = page.backgroundColor;
		this.data.lineColor = page.lineColor;
		this.data.gridSize = page.gridSize;
		this.data.a4Guides = page.a4Guides;
	}
	calculatorUnit: AngleUnit = "deg";
	private calculator: { toggle: () => void; isOpen: () => boolean } | null = null;
	private recorder: RecorderPanel | null = null;
	private translator: { open: () => void; toggle: () => void; isOpen: () => boolean } | null = null;
	private navigator: { toggle: () => void; isOpen: () => boolean } | null = null;
	get currentPath(): string | null { return this.file?.path ?? null; }
	get translateFrom(): string { return this.plugin.settings.translateFrom; }
	get translateTo(): string { return this.plugin.settings.translateTo; }
	private mathPreviewEl: HTMLElement | null = null;

	get pluginDir(): string { return this.plugin.manifest.dir ?? "notelens"; }

	// --- Gesture state ---
	private pointers = new Map<number, { x: number; y: number }>();
	/** Every finger on the board, including those an object (a table, a PDF) took for itself. */
	private touchesDown = new Map<number, { x: number; y: number }>();
	private isPanning = false;
	/** Set when a stylus barrel press started a pan, so its context menu is dropped. */
	private swallowNextCanvasMenu = false;
	/** The stylus currently on the glass, so a resting hand can be ignored. */
	private penPointerId: number | null = null;
	/** Whether a stylus has ever been used here; decides what a finger does. */
	private penEverSeen = false;
	private fingerChoiceMade = false;
	private panStart = { x: 0, y: 0 };
	private pinchStart: { d: number; cx: number; cy: number; vt: { x: number; y: number; scale: number } } | null = null;
	private isDrawing = false;
	private currentStroke: Stroke | null = null;
	private renderedPoints = 0;
	/** True while Shift is holding the stroke in progress to a straight line. */
	private straightening = false;
	/** The tablet switch beside the ruler: Shift for a hand with no keyboard. */
	private straightLine = false;
	private isShaping = false;
	private currentShape: Shape | null = null;
	private isErasing = false;
	/** Erasing with the back of the stylus, whatever tool is selected. */
	private tipErasing = false;
	private erasedAny = false;
	private eraseHistoryPushed = false;
	private assistant: { toggle: () => void; isOpen: () => boolean; destroy: () => void; refresh: () => void } | null = null;
	private hoverTooltipEl: HTMLElement | null = null;
	private hoverTooltipBadgeId: string | null = null;
	private hoverTooltipHideTimer: number | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private marginEl: HTMLElement | null = null;
	private textPlacementHintEl: HTMLElement | null = null;
	private eraserCursorEl: HTMLElement | null = null;
	/** The nib a hovering stylus shows: the CSS cursor is only drawn for a mouse. */
	private inkCursorEl: HTMLElement | null = null;
	private coarsePointerCache: boolean | null = null;
	private textMeasurer: CanvasRenderingContext2D | null = null;
	/** Obsidian's Prism instance once loaded; code blocks repaint when it arrives. */
	private prism: PrismLib | null = null;
	private focusModeEnabled = false;
	private stopMobileEditor: (() => void) | null = null;
	private stopMobileFullscreen: (() => void) | null = null;
	/** How far the board is shown lifted for a software keyboard. Presentation only. */
	private keyboardLift = 0;
	private loadFailed = false;
	/** True between a pointer going down on the board and its release, when the document must not be swapped. */
	private pointerHeld = false;
	private trayInkSlot = 4;
	private review: { toggle: () => void; isOpen: () => boolean } | null = null;
	private palette: { toggle: () => void; close: () => void; isOpen: () => boolean } | null = null;
	private paperKey = "";
	private embedCleanups: (() => void)[] = [];
	private reloadTimer = 0;
	private readonly windowBinding = new WindowBinding();
	private externalRetry: number | null = null;
	private syncBannerEl: HTMLElement | null = null;
	/** Conflict copies the user chose to leave alone for this session. */
	private ignoredConflicts = new Set<string>();
	private activeTextEditor: HTMLTextAreaElement | HTMLElement | null = null;
	private activeTextSourceEl: HTMLElement | null = null;
	/** The box the rich editor belongs to, for edits driven from keys and menus. */
	private activeRichBox: TextBox | null = null;
	// A rich box is edited as runs and repainted, which the browser's own undo
	// cannot follow, so the box keeps its own history while it is open.
	private richPast: RichSnapshot[] = [];
	private richFuture: RichSnapshot[] = [];
	private richRememberedAt = Number.NEGATIVE_INFINITY;
	/** A style armed with nothing selected, worn by whatever is typed next. */
	private richPending: { from: number; change: (run: TextRun) => TextRun } | null = null;
	private a4GuidesEl: HTMLElement | null = null;
	private miniMapEl: HTMLElement | null = null;
	private miniMapVisible = false;
	private miniMapCanvas: HTMLCanvasElement | null = null;
	private miniMapBounds: { x: number; y: number; w: number; h: number } | null = null;
	private rulerEl: HTMLElement | null = null;
	private rulerGuide: { x: number; y: number; dx: number; dy: number; length: number } | null = null;
	private rulerState = { visible: false, x: 180, y: 260, length: 520, angle: 0, mode: "ruler" as RulerMode };
	private rulerMarksDrawn = "";
	/** One finger slides the ruler; a second finger rotates it around the same grip. */
	private rulerTouches = new Map<number, { x: number; y: number }>();
	private rulerGesture: { x: number; y: number; angle: number; cx: number; cy: number; touchAngle: number } | null = null;

	// --- Selection state (runtime only, not persisted) ---
	private selStrokes = new Set<string>();
	private selShapes = new Set<string>();
	private selBadges = new Set<string>();
	private selTexts = new Set<string>();
	private selEmbeds = new Set<string>();
	private selTables = new Set<string>();
	private selectionBoxEl: HTMLElement | null = null;
	private rubberEl: HTMLElement | null = null;
	private rubberStart: { x: number; y: number } | null = null;
	private isSelecting = false;

	constructor(leaf: WorkspaceLeaf, plugin: OneNotePlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	override getViewType(): string { return VIEW_TYPE_ONENOTE; }
	override getDisplayText(): string { return this.file ? this.file.basename : tr("Pizarra NoteLens"); }
	override getIcon(): string { return "pencil"; }

	// ------------------------------------------------------------------
	// Lifecycle
	// ------------------------------------------------------------------

	override async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass("onenote-workspace-host");

		this.workspaceEl = container.createDiv({ cls: "onenote-workspace" });
		// A panel closed from its own cross also lets go of its button on the rail.
		this.workspaceEl.addEventListener("click", (e) => {
			if ((e.target as Element).closest?.(".notelens-embed-close")) this.syncToolbar();
		});
		this.workspaceEl.setAttr("data-bg", this.data.background);
		try {
			this.penEverSeen = this.app.loadLocalStorage(PEN_SEEN_KEY) === true;
			this.fingerChoiceMade = this.app.loadLocalStorage(FINGER_CHOICE_KEY) === true;
		} catch { this.penEverSeen = false; }
		this.syncToolCursor();

		// DOM layer first, ink canvas on top: ink draws OVER pdf pages, images
		// and text boxes — like writing on paper (OneNote behavior).
		this.stageEl = this.workspaceEl.createDiv({ cls: "onenote-stage" });
		this.domLayerEl = this.stageEl.createDiv({ cls: "onenote-dom-layer" });

		this.renderer = new CanvasRenderer(this.workspaceEl);
		// And one layer above the ink, for the two things that are not paper:
		// the tags a notebook is organised by and the markers of its sections.
		// A line drawn across the page runs behind them instead of over them.
		this.topStageEl = this.workspaceEl.createDiv({ cls: "onenote-top-stage" });
		this.topLayerEl = this.topStageEl.createDiv({ cls: "onenote-dom-layer onenote-top-layer" });
		this.registerDomEvent(this.renderer.canvas, "contextlost", (event) => event.preventDefault());
		this.registerDomEvent(this.renderer.canvas, "contextrestored", () => this.handleResize());
		this.register(() => { this.stopMobileEditor?.(); this.stopMobileEditor = null; this.stopMobileFullscreen?.(); this.stopMobileFullscreen = null; });

		this.history = new HistoryManager(
			() => this.data,
			(doc) => {
				this.data = doc;
				this.clearSelection(false);
				this.renderAll();
				this.updateBackground();
				panelHooks(this.workspaceEl).__refreshTitle?.();
				panelHooks(this.workspaceEl).__refreshPages?.();
				panelHooks(this.workspaceEl).__refreshBookmarks?.();
				this.refreshTagSummary();
				this.save();
			},
			() => this.saver?.currentPayload() ?? null
		);
		this.saver = new PersistenceManager(this.app, () => this.loadFailed ? null : this.file, () => {
			new Notice(tr("No se ha podido guardar la pizarra. Conserva esta pestaña abierta y comprueba el almacenamiento."), 10000);
		}, content => this.handleExternalContent(content));
		this.watchVault();
		this.applySettings();
		this.plugin.openBoards.add(this);

		this.buildChrome();
		void loadMathJax();
		void loadPrism().then((prism: PrismLib) => {
			this.prism = prism;
			for (const tb of this.pageTexts) {
				if (tb.variant !== "code") continue;
				const el = this.pageElement(tb.id);
				if (el && el !== this.activeTextSourceEl) {
					this.paintTextContent(el, tb);
					this.syncFittedSize(el, tb);
					this.attachBoxChrome(el, tb);
				}
			}
		}).catch(() => { /* highlighting is optional */ });
		this.setupEvents();
		this.bindWindow(windowOf(this.containerEl));
		this.register(this.containerEl.onWindowMigrated(win => {
			this.bindWindow(win as HostWindow);
			// Another screen may have another density: the ink is drawn again for it.
			this.coarsePointerCache = null;
			this.handleResize();
			this.syncToolbar();
		}));
		this.register(() => this.windowBinding.release());
		this.register(() => this.releaseEmbeds());

		this.handleResize();
		this.renderAll();
		this.updateBackground();
		this.renderMiniMap();
	}

	override async onClose(): Promise<void> {
		this.replay?.stop();
		// Closing the tab in the middle of a lesson keeps what was recorded.
		await this.recorder?.settle();
		this.plugin.openBoards.delete(this);
		this.commitTextEditor();
		this.stopMobileFullscreen?.();
		this.stopMobileFullscreen = null;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.syncActivePageMeta();
		if (this.saver) {
			await this.saver.flush(this.data);
			this.saver.reset();
		}
	}

	override async onLoadFile(file: TFile): Promise<void> {
		this.commitTextEditor();
		if (this.saver && this.file && !await this.saver.flush(this.data)) {
			throw new Error("NoteLens: cannot replace a document with unsaved changes");
		}
		this.saver?.reset();
		await super.onLoadFile(file);
		this.file = file;
		await this.readBoardFile(file);
	}

	/** Reads the file into the board, or protects it when it cannot be read. */
	private async readBoardFile(file: TFile, retry = false): Promise<void> {
		this.loadFailed = false;
		try {
			const content = await this.app.vault.read(file);
			if (content.trim()) {
				const parsed: unknown = JSON.parse(content);
				if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid board document");
				this.data = migrateDocument(parsed);
			} else {
				this.data = createEmptyDocument(this.plugin.documentDefaults());
			}
			// An empty file counts too: if the real board lands in it before the
			// first save, that save has to see it is not what was opened.
			this.saver?.prime(content);
		} catch (e) {
			console.error("NoteLens: error loading file", e);
			this.loadFailed = true;
			this.data = createEmptyDocument();
			if (!retry) new Notice(tr("No se ha podido leer la pizarra. El archivo original queda protegido; vuelve a abrirlo cuando esté disponible."), 10000);
		}
		if (this.workspaceEl) {
			this.workspaceEl.inert = this.loadFailed;
			this.workspaceEl.parentElement?.querySelector(".notelens-load-error")?.remove();
			if (this.loadFailed) this.workspaceEl.parentElement?.createDiv({ cls: "notelens-load-error", text: tr("No se ha podido leer la pizarra. El archivo original queda protegido; vuelve a abrirlo cuando esté disponible.") });
		}
		this.history?.clear();
		if (this.renderer) {
			this.renderAll();
			this.updateBackground();
			panelHooks(this.workspaceEl).__refreshTitle?.();
			panelHooks(this.workspaceEl).__refreshPages?.();
			panelHooks(this.workspaceEl).__refreshBookmarks?.();
			this.refreshTagSummary();
		}
		this.refreshConflictBanner();
	}

	override async onUnloadFile(file: TFile): Promise<void> {
		this.commitTextEditor();
		if (this.file?.path === file.path && this.saver) {
			this.syncActivePageMeta();
			await this.saver.flush(this.data);
		}
		await super.onUnloadFile(file);
	}

	/**
	 * On a phone, Obsidian floats its own navigation bar over the bottom of the
	 * view and the system keeps a home indicator under it. Everything the board
	 * anchors to its bottom edge reads this, so nothing ends up underneath. The
	 * bar is measured when it is there and assumed otherwise, because a plugin
	 * cannot count on the class names of the app around it.
	 */
	private updateSafeInsets(): void {
		if (!this.workspaceEl) return;
		const host = this.workspaceEl.parentElement ?? this.workspaceEl;
		if (!Platform.isMobile) {
			host.style.removeProperty("--nl-safe-bottom");
			return;
		}
		// A board lifted into its own viewport is drawn over Obsidian's bar and ends
		// at the top of the keyboard: there is nothing of the app left underneath it
		// to keep room for, only whatever the screen itself claims.
		if (host.classList.contains("notelens-mobile-viewport")) {
			host.style.removeProperty("--nl-safe-bottom");
			return;
		}
		// Scoped to the board's own document so a board in a pop-out window measures
		// that window's bar and not the main one's.
		const navbar = host.ownerDocument.querySelector<HTMLElement>(".mobile-navbar");
		const measured = navbar?.offsetHeight ?? 0;
		// A tablet with no bar underneath keeps every pixel of its board.
		const reserved = measured > 0 ? measured + 10 : (Platform.isPhone ? 68 : 0);
		host.style.setProperty("--nl-safe-bottom", `calc(${reserved}px + env(safe-area-inset-bottom, 0px))`);
	}

	private handleResize(): void {
		if (!this.workspaceEl || !this.renderer) return;
		this.updateSafeInsets();
		const rect = this.workspaceEl.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		this.renderer.resize(rect.width, rect.height);
		this.applyStageTransform();
		this.renderInk();
		this.updateMarginLinePosition();
		// A view left a strip tall by a keyboard: the little room there is belongs to the board.
		this.workspaceEl.toggleClass("is-short", Platform.isMobile && rect.height < 260);
		// Shrinking to a phone-sized pane with several panels open: keep the one used last.
		if (rect.width <= 700 && this.lastOpenedPanel) this.closeOtherPanelsIfNarrow(this.lastOpenedPanel);
	}

	// ------------------------------------------------------------------
	// Rendering
	// ------------------------------------------------------------------

	/** Ink-only refresh: PDFs, videos and an open text editor stay untouched. */
	/** Repaints the ink, optionally leaving out the stroke being drawn live. */
	private renderInk(except?: Stroke): void {
		if (!this.renderer) return;
		const strokes = except ? this.pageStrokes.filter(stroke => stroke !== except) : this.pageStrokes;
		this.renderer.renderAll(strokes, this.pageShapes, this.data.viewTransform);
		this.renderMiniMap();
		this.updateEmptyHint();
	}

	// ------------------------------------------------------------------
	// Ink replay
	// ------------------------------------------------------------------

	private replay: { stop: () => void } | null = null;

	/**
	 * Ink replay, as in OneNote: the page's handwriting is drawn again stroke by
	 * stroke in the order it was written, to follow how a solution or a diagram
	 * was built. Everything else stays on the page; touching the board, Escape
	 * or the close button ends it and puts the ink back as it was.
	 */
	startInkReplay(): void {
		this.replay?.stop();
		const strokes = [...this.pageStrokes];
		if (!strokes.length || !this.renderer) return;
		this.clearSelection(false);
		const counts = strokes.map(s => Math.max(1, s.points.length));
		const total = counts.reduce((a, b) => a + b, 0);
		// About a page a minute at most, and never a crawl for a few strokes.
		const perSecond = Math.max(90, total / 30);
		let progress = 0;
		let speed = 1;
		let playing = true;
		let frame = 0;
		let last = performance.now();
		let lastKey = "";

		const bar = this.workspaceEl.createDiv({ cls: "notelens-replay-bar" });
		bar.addEventListener("pointerdown", (event) => event.stopPropagation());
		const button = (cls: string, title: string) => {
			const b = bar.createEl("button", { cls: `notelens-replay-button ${cls}` });
			b.title = tr(title);
			b.setAttribute("aria-label", tr(title));
			return b;
		};
		const play = button("is-play", "Pausa");
		setIcon(play, "pause");
		const restart = button("is-restart", "Desde el principio");
		setIcon(restart, "rotate-ccw");
		const slider = bar.createEl("input", { cls: "notelens-replay-progress", type: "range" });
		slider.min = "0";
		slider.max = String(total);
		slider.step = "1";
		slider.setAttribute("aria-label", tr("Progreso de la reproducción"));
		const rate = button("is-speed", "Velocidad");
		rate.setText("1×");
		const close = button("is-close", "Cerrar la reproducción");
		close.setText("✕");

		const draw = () => {
			const visible: Stroke[] = [];
			let left = progress;
			for (let i = 0; i < strokes.length && left > 0; i++) {
				if (left >= counts[i]) visible.push(strokes[i]);
				else visible.push({ ...strokes[i], points: strokes[i].points.slice(0, Math.max(1, Math.floor(left))) });
				left -= counts[i];
			}
			this.renderer?.renderAll(visible, this.pageShapes, this.data.viewTransform);
		};
		const setPlaying = (value: boolean) => {
			playing = value;
			setIcon(play, playing ? "pause" : "play");
			play.title = tr(playing ? "Pausa" : "Reproducir");
			play.setAttribute("aria-label", play.title);
			last = performance.now();
		};
		// Read here, not from the frame: each window counts its frames from its own start.
		const tick = () => {
			const now = performance.now();
			if (playing) {
				progress = Math.min(total, progress + (now - last) / 1000 * perSecond * speed);
				slider.value = String(Math.round(progress));
				if (progress >= total) setPlaying(false);
			}
			last = now;
			// Paused, the ink only needs drawing again when the camera moves.
			const vt = this.data.viewTransform;
			const key = `${progress}|${vt.x}|${vt.y}|${vt.scale}`;
			if (key !== lastKey) { lastKey = key; draw(); }
			frame = windowOf(this.workspaceEl).requestAnimationFrame(tick);
		};

		play.addEventListener("click", () => {
			if (!playing && progress >= total) progress = 0;
			setPlaying(!playing);
		});
		restart.addEventListener("click", () => { progress = 0; setPlaying(true); });
		slider.addEventListener("input", () => { progress = Number(slider.value); setPlaying(false); });
		rate.addEventListener("click", () => {
			speed = speed === 1 ? 2 : speed === 2 ? 4 : 1;
			rate.setText(`${speed}×`);
		});
		const win = windowOf(this.workspaceEl);
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") { event.stopPropagation(); stop(); }
		};
		// Writing on the board while it replays would mix the two; the first touch ends it.
		const onBoard = (event: PointerEvent) => {
			if (!bar.contains(event.target as Node | null)) stop();
		};
		const stop = () => {
			windowOf(this.workspaceEl).cancelAnimationFrame(frame);
			bar.remove();
			win.removeEventListener("keydown", onKey, { capture: true });
			this.workspaceEl.removeEventListener("pointerdown", onBoard, { capture: true });
			this.replay = null;
			this.renderInk();
		};
		close.addEventListener("click", stop);
		win.addEventListener("keydown", onKey, { capture: true });
		this.workspaceEl.addEventListener("pointerdown", onBoard, { capture: true });
		this.replay = { stop };
		frame = windowOf(this.workspaceEl).requestAnimationFrame(tick);
	}

	/** Full rebuild of ink and objects; only for structural document changes. */
	renderAll(): void {
		if (!this.renderer || !this.domLayerEl) return;
		this.applyStageTransform();
		this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
		this.renderDomLayer();
		this.renderA4Guides();
		this.renderMiniMap();
		this.updateEmptyHint();
	}

	private emptyHintEl: HTMLElement | null = null;

	/**
	 * A blank page greets whoever opens it with what the board can do, the
	 * things nobody finds by looking at icons. It sits under everything, takes
	 * no clicks, and is gone from the first stroke.
	 */
	private updateEmptyHint(): void {
		if (!this.workspaceEl) return;
		const empty = !this.pageStrokes.length && !this.pageShapes.length && !this.pageTexts.length
			&& !this.pageTables.length && !this.pageBadges.length && !this.pageEmbeds.length;
		if (!empty) { this.emptyHintEl?.remove(); this.emptyHintEl = null; return; }
		if (this.emptyHintEl) return;
		const hint = this.workspaceEl.createDiv({ cls: "notelens-empty-hint" });
		hint.createDiv({ cls: "notelens-empty-title", text: tr("Escribe, o empieza con una plantilla") });
		const cards = hint.createDiv({ cls: "notelens-starters" });
		for (const starter of STARTERS) {
			const card = cards.createEl("button", { cls: "notelens-starter" });
			card.setAttr("data-starter", starter.id);
			drawStarter(card.createSpan({ cls: "notelens-starter-art" }), starter.id);
			card.createSpan({ cls: "notelens-starter-name", text: tr(starter.label) });
			card.addEventListener("pointerdown", (event) => this.pressStarter(event));
			card.addEventListener("click", (event) => { event.stopPropagation(); if (this.emptyHintEl) this.applyStarter(starter.id); });
		}
		hint.createDiv({ cls: "notelens-empty-tip", text: Platform.isMobile
			? tr("Mantén el lápiz quieto al acabar un dibujo y se convierte en una forma limpia.")
			: tr("Ctrl+K abre todas las acciones. Ctrl+F busca también en lo que escribes a mano.") });
		this.emptyHintEl = hint;
	}

	/**
	 * The starters lie on the paper, so a press on one can also be the first
	 * stroke of the page: if it moves, it was writing, and the board takes it
	 * from where it began.
	 */
	private pressStarter(down: PointerEvent): void {
		down.stopPropagation();
		if (down.button !== 0 || this.currentTool === "select") return;
		const win = windowOf(this.workspaceEl);
		const stop = () => {
			win.removeEventListener("pointermove", onMove, true);
			win.removeEventListener("pointerup", stop, true);
			win.removeEventListener("pointercancel", stop, true);
		};
		const onMove = (move: PointerEvent) => {
			if (move.pointerId !== down.pointerId || Math.hypot(move.clientX - down.clientX, move.clientY - down.clientY) < 4) return;
			stop();
			this.emptyHintEl?.remove();
			this.emptyHintEl = null;
			this.onPointerDown(down);
		};
		win.addEventListener("pointermove", onMove, true);
		win.addEventListener("pointerup", stop, true);
		win.addEventListener("pointercancel", stop, true);
	}

	/** Lays a starting point on the blank page, in the middle of what is on screen. */
	applyStarter(id: StarterId): void {
		this.history.push();
		const view = this.getViewportSceneBounds();
		const built = buildStarter(id, { ink: isLightColor(this.data.backgroundColor) ? "#1f2937" : "#e8eaf0", pageId: this.data.activePageId, today: new Date() });
		if (built.background) this.data.background = built.background;
		const dx = Math.round(view.x + (view.w - built.w) / 2), dy = Math.round(view.y + Math.max(76 / this.data.viewTransform.scale, (view.h - built.h) / 2));
		if (built.background === "cornell") { this.data.viewTransform.x = Math.max(76, (this.workspaceEl.clientWidth - built.w) / 2); this.data.viewTransform.y = 84; this.data.viewTransform.scale = 1; }
		for (const item of [...built.texts, ...built.tables, ...built.shapes]) if (built.background !== "cornell") { item.x += dx; item.y += dy; }
		this.data.texts.push(...built.texts);
		this.data.tables.push(...built.tables);
		this.data.shapes.push(...built.shapes);
		this.renderAll();
		this.updateBackground();
		this.syncToolbar();
		this.save();
	}

	togglePalette(): void { this.palette?.toggle(); }

	/** Everything the board can do, by name. */
	private boardCommands(): BoardCommand[] {
		const pages = this.data.pages;
		return [
			...(panelHooks(this.workspaceEl).__commands ?? []),
			...PEN_STYLES.map(nib => ({ icon: nib.icon, label: tr("Escribir con {p0}", { p0: tr(nib.label).toLowerCase() }), group: tr("Dibujar"), run: () => this.setPenStyle(nib.id) })),
			{ icon: "search", label: tr("Buscar en la pizarra"), keys: "Ctrl+F", group: tr("Ver"), run: () => this.openSearch() },
			{ icon: "scan", label: tr("Ver todo el contenido"), group: tr("Ver"), run: () => this.fitToContent() },
			{ icon: "maximize-2", label: tr("Pantalla completa"), group: tr("Ver"), run: () => this.toggleFullscreen() },
			{ icon: "eye-off", label: tr("Despejar la pantalla"), group: tr("Ver"), run: () => this.toggleFocusMode() },
			{ icon: "map", label: tr("Mostrar u ocultar el minimapa"), group: tr("Ver"), run: () => this.toggleMiniMap() },
			{ icon: "list-checks", label: tr("Resumen de etiquetas"), group: tr("Ver"), run: () => this.toggleTagSummary() },
			{ icon: "history", label: tr("Reproducir la tinta"), group: tr("Ver"), run: () => this.startInkReplay() },
			{ icon: "clipboard-copy", label: tr("Copiar la página como imagen"), group: tr("Exportar"), run: () => void this.exportImage("copy") },
			{ icon: "box-select", label: tr("Seleccionar todo"), keys: "Ctrl+A", group: tr("Editar"), run: () => { this.setSelectionMode("rect"); this.selectAll(); } },
			...PAPERS.map(paper => ({ icon: paper.icon, label: tr("Papel: {p0}", { p0: tr(paper.label) }), group: tr("Papel"), run: () => this.setBackground(paper.id) })),
			{ icon: "file-plus-2", label: tr("Añadir página"), group: tr("Páginas"), run: () => this.addDocumentPage() },
			{ icon: "copy-plus", label: tr("Duplicar esta página"), group: tr("Páginas"), run: () => this.duplicateDocumentPage(this.data.activePageId) },
			...(pages.length > 1 ? pages.map((page, index) => ({ icon: "file", label: tr("Ir a {p0}", { p0: page.title || String(index + 1) }), group: tr("Páginas"), run: () => this.goToDocumentPage(page.id) })) : []),
			{ icon: "settings-2", label: tr("Ajustes del plugin"), group: tr("Ver"), run: () => this.openPluginSettings() }
		];
	}

	/** One page element by id, wherever it was drawn: under the ink or above it. */
	private pageElement(id: string): HTMLElement | null {
		const selector = `[data-id="${id}"]`;
		return this.domLayerEl.querySelector<HTMLElement>(selector)
			?? this.topLayerEl.querySelector<HTMLElement>(selector);
	}

	/** Where an embed is drawn: over the ink if it is something you operate. */
	private layerFor(embed: Embed): HTMLElement {
		return INK_FREE_EMBEDS.includes(embed.kind) ? this.topLayerEl : this.domLayerEl;
	}

	/**
	 * Where a text box is drawn. A note card is a thing you stick on the board
	 * and move about, and a code block carries its own buttons; neither is
	 * paper to write over. Prose and formulas are, so they stay under the ink.
	 */
	private layerForText(tb: TextBox): HTMLElement {
		return tb.stickyColor || tb.variant === "code" ? this.topLayerEl : this.domLayerEl;
	}

	/** Both halves of the page, for the marks that can land on either. */
	private pageLayers(): HTMLElement[] {
		return [this.domLayerEl, this.topLayerEl];
	}

	private renderDomLayer(): void {
		// Before the frames go: a document still has to hand over what was typed
		// in it, and one that fills the board has to come back to its place.
		this.releaseEmbeds();
		this.domLayerEl.empty();
		this.topLayerEl.empty();
		this.renderBookmarkMarkers();
		for (const b of this.pageBadges) this.renderBadge(b);
		for (const t of this.pageTexts) this.renderTextBox(t);
		for (const table of this.pageTables) this.renderTable(table);
		for (const e of this.pageEmbeds) renderEmbedFrame(this, this.layerFor(e), e);
	}

	private applyStageTransform(): void {
		const { x, y, scale } = this.data.viewTransform;
		const transform = `translate(${x}px, ${y - this.keyboardLift}px) scale(${scale})`;
		this.stageEl.style.transform = transform;
		this.topStageEl.style.transform = transform;
		this.updateBackgroundPosition();
		this.renderA4Guides();
		this.renderMiniMap();
	}

	private updateBackground(): void {
		const ws = this.workspaceEl;
		ws.setAttr("data-bg", this.data.background);
		const light = isLightColor(this.data.backgroundColor);
		ws.setAttr("data-bg-tone", light ? "light" : "dark");
		ws.style.backgroundColor = this.data.backgroundColor || DEFAULT_BG_COLOR;

		this.paperKey = "";
		this.updateMarginLine();
		this.updateBackgroundPosition();
		this.applyContrastDefaults();
		ws.querySelectorAll<HTMLElement>(".notelens-chart-frame").forEach(frame => frame.dispatchEvent(new CustomEvent("notelens-theme-change")));
	}

	/** Default ink and text were light-on-dark; on a light page they vanished. */
	private applyContrastDefaults(): void {
		const light = isLightColor(this.data.backgroundColor);
		if (!this.penColorChosen) {
			this.penColorHex = light ? "#1f2937" : "#e5e7eb";
			this.updateDerivedColors();
		}
		if (!this.textColorChosen) this.textColor = light ? "#111827" : "#f8fafc";
		this.syncToolbar();
	}

	/** The paper margin stays near the useful left edge instead of drifting through the page while panning. */
	private updateMarginLine(): void {
		if (this.marginEnabled) {
			if (!this.marginEl && this.workspaceEl) {
				this.marginEl = this.workspaceEl.createDiv({ cls: "onenote-margin-line" });
			}
		} else {
			this.marginEl?.remove();
			this.marginEl = null;
		}
	}

	private updateBackgroundPosition(): void {
		const vt = this.data.viewTransform;
		const line = this.data.lineColor || DEFAULT_LINE_COLOR;
		const light = isLightColor(this.data.backgroundColor);
		// From far away the pattern would close up into a grey veil: it fades out instead.
		const cell = GRID_CELLS[this.data.gridSize ?? "medium"];
		const fade = clamp((cell * vt.scale - 5) / 7, 0, 1);
		const layers = paperLayers(this.data.background, hexToRgba(line, (light ? 0.26 : 0.24) * fade), hexToRgba(line, light ? 0.6 : 0.55), cell,
			{ x: vt.x, y: vt.y - this.keyboardLift, scale: vt.scale });
		const style = this.workspaceEl.style;
		// The pictures only change with the zoom or the paper; panning just slides them.
		const key = `${this.data.background}|${line}|${light}|${cell}|${vt.scale}`;
		if (key !== this.paperKey) {
			this.paperKey = key;
			style.backgroundImage = layers.map(l => l.image).join(", ") || "none";
			style.backgroundRepeat = layers.map(l => l.repeat).join(", ");
			style.backgroundSize = layers.map(l => l.size).join(", ");
		}
		style.backgroundPosition = layers.map(l => l.position).join(", ");
		this.updateMarginLinePosition();
	}

	private updateMarginLinePosition(): void {
		if (!this.marginEl) return;
		const inset = Math.round(clamp(this.workspaceEl.clientWidth * 0.075, 56, 92));
		this.marginEl.style.left = `${inset}px`;
	}

	// ------------------------------------------------------------------
	// Smart ruler, A4 guides and minimap
	// ------------------------------------------------------------------

	private createRuler(): void {
		this.rulerEl = this.workspaceEl.createDiv({ cls: "notelens-smart-ruler hidden" });
		// The scale is drawn, not laid out: flexbox put the ticks on fractional
		// pixels and their numbers never sat under them. Geometry also lets the
		// protractor mark true degrees instead of a stretched ellipse's.
		this.rulerEl.createSvg("svg", { cls: "notelens-ruler-scale" });
		const label = this.rulerEl.createDiv({ cls: "notelens-ruler-label" });
		const modeBtn = label.createEl("button", { cls: "notelens-ruler-mode" });
		modeBtn.title = tr("Alternar regla y transportador");
		modeBtn.onclick = (event) => {
			event.stopPropagation();
			this.rulerState.mode = this.rulerState.mode === "ruler" ? "protractor" : "ruler";
			this.renderRuler();
		};
		// Keep the close control in the central label strip. The protractor uses a
		// clip-path, so a corner control can otherwise be visually clipped away.
		const closeRuler = label.createEl("button", { cls: "notelens-embed-close notelens-ruler-close" });
		setIcon(closeRuler, "x");
		closeRuler.title = tr("Ocultar la regla");
		closeRuler.setAttr("aria-label", tr("Ocultar la regla"));
		closeRuler.addEventListener("pointerdown", (event) => event.stopPropagation());
		closeRuler.onclick = (event) => { event.stopPropagation(); this.toggleRuler(); };
		const rotate = this.rulerEl.createDiv({ cls: "notelens-ruler-rotate" });
		rotate.title = tr("Girar regla");
		rotate.addEventListener("pointerdown", (event) => this.startRulerRotate(event));
		this.rulerEl.addEventListener("pointerdown", (event) => this.startRulerDrag(event));
		this.renderRuler();
	}

	private renderRuler(): void {
		if (!this.rulerEl) return;
		this.rulerEl.toggleClass("hidden", !this.rulerState.visible);
		this.rulerEl.toggleClass("is-protractor", this.rulerState.mode === "protractor");
		this.rulerEl.style.left = `${this.rulerState.x}px`;
		this.rulerEl.style.top = `${this.rulerState.y}px`;
		this.rulerEl.style.width = `${this.rulerState.length}px`;
		const isProtractor = this.rulerState.mode === "protractor";
		// Half as tall as it is wide, so the arc is a circle and 45 degrees on the
		// scale is 45 degrees on the page.
		this.rulerEl.style.height = isProtractor ? `${this.rulerState.length / 2}px` : "";
		this.renderRulerMarks();
		this.rulerEl.style.transformOrigin = isProtractor ? "50% 100%" : "50% 50%";
		this.rulerEl.style.transform = `translateY(${isProtractor ? "-100%" : "-50%"}) rotate(${this.rulerState.angle}deg)`;
		const mode = this.rulerEl.querySelector<HTMLElement>(".notelens-ruler-mode");
		if (mode) {
			const angle = ((Math.round(this.rulerState.angle) % 360) + 360) % 360;
			mode.setText(isProtractor ? tr("Ángulos {p0}°", { p0: angle }) : tr("Regla"));
			mode.setAttr("aria-label", mode.textContent || "Regla");
		}
	}

	private renderRulerMarks(): void {
		const svg = this.rulerEl?.querySelector<SVGSVGElement>(".notelens-ruler-scale");
		if (!svg) return;
		const r = this.rulerState;
		// Dragging and rotating call renderRuler on every pointer move, and the
		// protractor's scale is two hundred elements: only redraw it when the
		// shape it describes has actually changed.
		const signature = `${r.mode}:${r.length}`;
		if (signature === this.rulerMarksDrawn) return;
		this.rulerMarksDrawn = signature;
		svg.empty();
		const tick = (x1: number, y1: number, x2: number, y2: number, cls: string) => {
			const line = svg.createSvg("line", { cls: ["notelens-tick", cls] });
			line.setAttr("x1", x1.toFixed(2)); line.setAttr("y1", y1.toFixed(2));
			line.setAttr("x2", x2.toFixed(2)); line.setAttr("y2", y2.toFixed(2));
		};
		const number = (x: number, y: number, text: string) => {
			const el = svg.createSvg("text", { cls: "notelens-tick-number" });
			el.setAttr("x", x.toFixed(2)); el.setAttr("y", y.toFixed(2));
			el.setText(text);
		};
		if (r.mode === "protractor") {
			const radius = r.length / 2;
			svg.setAttr("viewBox", `0 0 ${r.length} ${radius}`);
			const rim = svg.createSvg("path", { cls: "notelens-ruler-rim" });
			rim.setAttr("d", `M 1 ${radius - 1} A ${radius - 1} ${radius - 1} 0 0 1 ${r.length - 1} ${radius - 1}`
				+ ` M 0 ${radius - 1} L ${r.length} ${radius - 1}`);
			for (let degree = 0; degree <= 180; degree++) {
				const major = degree % 10 === 0, medium = degree % 5 === 0;
				const length = major ? 15 : medium ? 10 : 6;
				const cos = Math.cos(degree * Math.PI / 180), sin = Math.sin(degree * Math.PI / 180);
				tick(radius + radius * cos, radius - radius * sin,
					radius + (radius - length) * cos, radius - (radius - length) * sin,
					major ? "is-major" : medium ? "is-medium" : "is-minor");
				if (major) {
					// The ends sit on the base line, where a centred number would
					// hang half outside the arc: lift those two clear of it.
					const inset = degree === 0 || degree === 180 ? 34 : 27;
					const lift = degree === 0 || degree === 180 ? 11 : 0;
					number(radius + (radius - inset) * cos, radius - (radius - inset) * sin - lift, String(degree));
				}
			}
			const pivot = svg.createSvg("circle", { cls: "notelens-ruler-pivot" });
			pivot.setAttr("cx", String(radius)); pivot.setAttr("cy", String(radius)); pivot.setAttr("r", "4");
			tick(radius - 13, radius, radius + 13, radius, "is-pivot");
			tick(radius, radius - 13, radius, radius, "is-pivot");
			return;
		}
		svg.setAttr("viewBox", `0 0 ${r.length} ${RULER_HEIGHT}`);
		const edges = svg.createSvg("path", { cls: "notelens-ruler-rim" });
		edges.setAttr("d", `M 0 1 L ${r.length} 1 M 0 ${RULER_HEIGHT - 1} L ${r.length} ${RULER_HEIGHT - 1}`);
		// A millimetre every 5px, a centimetre every 50: the numbers stay the same
		// size whatever the ruler is, instead of stretching with it.
		for (let x = 0; x <= r.length - 1; x += 5) {
			const centimetre = x % 50 === 0, half = x % 25 === 0;
			const length = centimetre ? 13 : half ? 9 : 5;
			tick(x, 0, x, length, centimetre ? "is-major" : half ? "is-medium" : "is-minor");
			// The far edge draws too, so it is marked as well -- shorter, since its
			// numbers belong to the near one.
			tick(x, RULER_HEIGHT, x, RULER_HEIGHT - (centimetre ? 7 : 4), centimetre ? "is-major" : "is-minor");
			if (centimetre && x <= r.length - 22) number(x + 4, 24, String(x / 50));
		}
	}

	toggleRuler(): void {
		this.rulerState.visible = !this.rulerState.visible;
		this.renderRuler();
		this.syncToolbar();
	}

	isRulerVisible(): boolean { return this.rulerState.visible; }

	/**
	 * Whether a press-and-hold here belongs to the drawing rather than to a
	 * menu. Windows hands a long press over as a right-click with "mouse"
	 * written on it, so the tool decides and not the pointer; a machine with no
	 * touch screen keeps its right-click with every tool.
	 */
	private longPressIsDrawing(): boolean {
		if (CANVAS_MENU_TOOLS.includes(this.currentTool)) return false;
		return this.isDrawing || this.coarsePointer();
	}

	isStraightLineOn(): boolean { return this.straightLine; }

	/**
	 * The straight-line switch beside the ruler. It stays on until it is
	 * pressed again: a tablet has no third hand to keep a button down with
	 * while the other two hold the stylus and the board.
	 */
	toggleStraightLine(): void {
		this.straightLine = !this.straightLine;
		this.workspaceEl?.toggleClass("is-straight-line", this.straightLine);
	}

	/** The note this board was opened from, for the plaque that names it. */
	getBoardTitle(): string {
		return this.file?.basename ?? tr("Pizarra sin guardar");
	}

	private startRulerDrag(event: PointerEvent): void {
		if ((event.target as HTMLElement).closest("button, .notelens-ruler-rotate")) return;
		// A finger slides the ruler whatever the tool is, so the other hand can
		// keep drawing against its edge without putting the pen down.
		if (event.pointerType !== "touch" && this.currentTool !== "select" && this.currentTool !== "hand") return;
		event.stopPropagation();
		event.preventDefault();
		this.rulerTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
		this.resetRulerGesture();
		// The first finger owns the window listeners. A second touch merely joins
		// its gesture, which stops the two fingers from starting competing drags.
		if (this.rulerTouches.size > 1) return;
		const win = windowOf(this.workspaceEl);
		const onMove = (move: PointerEvent) => {
			if (!this.rulerTouches.has(move.pointerId)) return;
			this.rulerTouches.set(move.pointerId, { x: move.clientX, y: move.clientY });
			this.updateRulerGesture();
		};
		const onUp = (up: PointerEvent) => {
			if (!this.rulerTouches.delete(up.pointerId)) return;
			if (this.rulerTouches.size) {
				this.resetRulerGesture();
				return;
			}
			this.rulerGesture = null;
			win.removeEventListener("pointermove", onMove);
			win.removeEventListener("pointerup", onUp);
			win.removeEventListener("pointercancel", onUp);
		};
		win.addEventListener("pointermove", onMove);
		win.addEventListener("pointerup", onUp);
		win.addEventListener("pointercancel", onUp);
	}

	/** Take the current ruler and touch positions as a fresh translation/rotation baseline. */
	private resetRulerGesture(): void {
		const touches = [...this.rulerTouches.values()];
		if (!touches.length) { this.rulerGesture = null; return; }
		const a = touches[0], b = touches[1] ?? a;
		this.rulerGesture = {
			x: this.rulerState.x,
			y: this.rulerState.y,
			angle: this.rulerState.angle,
			cx: (a.x + b.x) / 2,
			cy: (a.y + b.y) / 2,
			touchAngle: Math.atan2(b.y - a.y, b.x - a.x)
		};
	}

	/** Apply a one-finger slide or a two-finger rotate-and-slide in one gesture. */
	private updateRulerGesture(): void {
		const baseline = this.rulerGesture;
		const touches = [...this.rulerTouches.values()];
		if (!baseline || !touches.length) return;
		const a = touches[0], b = touches[1] ?? a;
		const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
		this.rulerState.x = baseline.x + cx - baseline.cx;
		this.rulerState.y = baseline.y + cy - baseline.cy;
		if (touches.length > 1) {
			let delta = (Math.atan2(b.y - a.y, b.x - a.x) - baseline.touchAngle) * 180 / Math.PI;
			// Crossing -180° / 180° should be one small turn, never a full spin.
			if (delta > 180) delta -= 360;
			if (delta < -180) delta += 360;
			let angle = baseline.angle + delta;
			if (this.rulerState.mode === "protractor") angle = Math.round(angle / 15) * 15;
			this.rulerState.angle = angle;
		}
		this.renderRuler();
	}

	private startRulerRotate(event: PointerEvent): void {
		event.stopPropagation();
		event.preventDefault();
		const rect = this.workspaceEl.getBoundingClientRect();
		const centerX = rect.left + this.rulerState.x + this.rulerState.length / 2;
		const centerY = rect.top + this.rulerState.y;
		const pointerId = event.pointerId;
		const win = windowOf(this.workspaceEl);
		const onMove = (move: PointerEvent) => {
			if (move.pointerId !== pointerId) return;
			let angle = Math.atan2(move.clientY - centerY, move.clientX - centerX) * 180 / Math.PI;
			if (this.rulerState.mode === "protractor") angle = Math.round(angle / 15) * 15;
			this.rulerState.angle = angle;
			this.renderRuler();
		};
		const onUp = (up: PointerEvent) => {
			if (up.pointerId !== pointerId) return;
			win.removeEventListener("pointermove", onMove);
			win.removeEventListener("pointerup", onUp);
			win.removeEventListener("pointercancel", onUp);
		};
		win.addEventListener("pointermove", onMove);
		win.addEventListener("pointerup", onUp);
		win.addEventListener("pointercancel", onUp);
	}

	private getDrawingSceneCoords(clientX: number, clientY: number): { x: number; y: number } {
        const rect = this.workspaceEl.getBoundingClientRect();
        const px = clientX - rect.left, py = clientY - rect.top;
        // Acquire once at pen-down; never switch between freehand and snapped ink mid-stroke.
        if (!this.currentStroke) {
            this.rulerGuide = null;
            if (this.rulerState.visible && ["pen", "highlighter"].includes(this.currentTool)) {
                const r = this.rulerState;
                const angle = r.angle * Math.PI / 180;
                const dx = Math.cos(angle), dy = Math.sin(angle);
                const cx = r.x + r.length / 2, cy = r.y;
                const along = (px - cx) * dx + (py - cy) * dy;
                const normal = -(px - cx) * dy + (py - cy) * dx;
                const height = this.rulerEl?.offsetHeight ?? 54;
                // The straight ruler is drawn along whichever long edge the pen
                // is nearer. The protractor has a single edge, its flat base, so
                // its whole body counts as somewhere you can rest the pen: it is
                // tall, and resting on the arc is how a protractor is held.
                const isProtractor = r.mode === "protractor";
                const half = isProtractor ? 0 : height / 2;
                const edge = normal < 0 ? -half : half;
                const near = isProtractor
                    ? normal <= 36 && normal >= -(height + 36)
                    : Math.abs(normal - edge) <= 36;
                if (near && Math.abs(along) <= r.length / 2 + 36) {
                    this.rulerGuide = { x: cx - dx * r.length / 2 - dy * edge,
                        y: cy - dy * r.length / 2 + dx * edge, dx, dy, length: r.length };
                }
            }
        }
        const guide = this.rulerGuide;
        if (!guide) return this.getSceneCoords(clientX, clientY);
        const projected = clamp((px - guide.x) * guide.dx + (py - guide.y) * guide.dy, 0, guide.length);
        return this.getSceneCoords(rect.left + guide.x + projected * guide.dx, rect.top + guide.y + projected * guide.dy);
    }

	getMiniMapVisible(): boolean { return this.miniMapVisible; }

	toggleFullscreen(): void {
		if (Platform.isMobile) {
			this.commitTextEditor();
			if (this.stopMobileFullscreen) {
				this.stopMobileFullscreen();
				this.stopMobileFullscreen = null;
			} else {
				this.stopMobileFullscreen = mountMobileBoard(this.workspaceEl, true);
			}
			this.workspaceEl.toggleClass("is-fullscreen", this.isFullscreen());
			panelHooks(this.workspaceEl).__refreshNavigation?.();
			this.handleResize();
			return;
		}
		const target = this.containerEl;
		const doc = target.ownerDocument;
		if (doc.fullscreenElement) {
			void doc.exitFullscreen().catch(() => { /* already left */ });
		} else if (target.requestFullscreen) {
			void target.requestFullscreen().catch(() => new Notice(tr("Obsidian no permite pantalla completa aquí.")));
		} else {
			new Notice(tr("Este dispositivo no permite pantalla completa."));
		}
	}

	isFullscreen(): boolean { return !!this.stopMobileFullscreen || this.containerEl.ownerDocument.fullscreenElement === this.containerEl; }

	/** Region capture for the translator: drag a rectangle, then read everything inside it. */
	captureBoardText(langCode: string, onProgress: (message: string) => void): Promise<string> {
		return new Promise((resolve, reject) => {
			this.commitTextEditor();
			const overlay = this.workspaceEl.createDiv({ cls: "notelens-capture-overlay" });
			const box = overlay.createDiv({ cls: "notelens-capture-box" });
			overlay.createDiv({ cls: "notelens-capture-hint", text: tr("Arrastra para elegir la zona que quieres leer. Esc cancela.") });
			const cancel = overlay.createEl("button", { text: tr("Cancelar") });
			cancel.setCssStyles({ position: "absolute", right: "12px", top: "12px", zIndex: "1" });
			cancel.addEventListener("pointerdown", event => event.stopPropagation());
			cancel.onclick = event => { event.stopPropagation(); finish(null); };
			let start: { x: number; y: number } | null = null;
			let settled = false;
			const wsRect = () => this.workspaceEl.getBoundingClientRect();
			const win = windowOf(this.workspaceEl);
			const finish = (rect: { x: number; y: number; w: number; h: number } | null) => {
				if (settled) return;
				settled = true;
				overlay.remove();
				win.removeEventListener("keydown", onKey, { capture: true });
				if (!rect) { resolve(""); return; }
				this.readRegion(rect, langCode, onProgress).then(resolve, reject);
			};
			const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); } };
			win.addEventListener("keydown", onKey, { capture: true });
			overlay.addEventListener("pointerdown", (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation();
				overlay.setPointerCapture(e.pointerId);
				const r = wsRect();
				start = { x: e.clientX - r.left, y: e.clientY - r.top };
				box.setCssStyles({ display: "block", left: `${start.x}px`, top: `${start.y}px`, width: "0px", height: "0px" });
			});
			overlay.addEventListener("pointermove", (e) => {
				if (!start) return;
				const r = wsRect();
				const x = e.clientX - r.left, y = e.clientY - r.top;
				box.style.left = `${Math.min(x, start.x)}px`; box.style.top = `${Math.min(y, start.y)}px`;
				box.style.width = `${Math.abs(x - start.x)}px`; box.style.height = `${Math.abs(y - start.y)}px`;
			});
			overlay.addEventListener("pointerup", (e) => {
				e.stopPropagation();
				if (!start) return;
				const r = wsRect();
				const x = e.clientX - r.left, y = e.clientY - r.top;
				const a = this.getSceneCoords(r.left + Math.min(x, start.x), r.top + Math.min(y, start.y));
				const b = this.getSceneCoords(r.left + Math.max(x, start.x), r.top + Math.max(y, start.y));
				start = null;
				if (b.x - a.x < 8 || b.y - a.y < 8) { finish(null); return; }
				finish({ x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y });
			});
			overlay.addEventListener("pointercancel", () => finish(null));
		});
	}

	/** Text typed in boxes inside the region, plus OCR over a rendering of images, PDF pages and ink. */
	async readRegion(rect: { x: number; y: number; w: number; h: number }, langCode: string, onProgress: (message: string) => void): Promise<string> {
		const within = (x: number, y: number, w: number, h: number) => x < rect.x + rect.w && x + w > rect.x && y < rect.y + rect.h && y + h > rect.y;
		const readingFormula = langCode === "__formula__";
		const formulaBoxes = readingFormula ? this.pageTexts
			.filter(t => within(t.x, t.y, t.w ?? 200, t.h ?? 40) && t.text.trim())
			.filter(t => t.variant === "math"
				|| /[=^_√∫Σ]|\\(?:frac|sqrt|sum|int)|\b(?:sin|cos|tan|log|lim)\b/i.test(t.text)
				|| /[A-Za-z0-9)\]][ \t]*[+\-/*][ \t]*[A-Za-z0-9([]/.test(t.text))
			.sort((a, b) => Math.abs(a.y - b.y) < Math.max(a.fontSize, b.fontSize) * 0.8 ? a.x - b.x : a.y - b.y)
			: [];
		const directFormula = formulaBoxes.map(t => t.text.trim()).join(" ");
		const typed = readingFormula ? [] : this.pageTexts
			.filter(t => t.variant !== "math" && within(t.x, t.y, t.w ?? 200, t.h ?? 40) && t.text.trim())
			.map(t => t.text.trim());
		if (!readingFormula) {
			for (const table of this.pageTables) {
				if (within(table.x, table.y, table.w, table.h)) typed.push(table.cells.map(r => r.filter(c => c.trim()).join(" · ")).filter(Boolean).join("\n"));
			}
		}

		// Rasterise the region: page colour, then images and PDF pages, then ink.
		const scale = Math.min(4, 1800 / Math.max(1, rect.w, rect.h));
		const canvas = createEl("canvas");
		canvas.width = Math.ceil(rect.w * scale);
		canvas.height = Math.ceil(rect.h * scale);
		const ctx = canvas.getContext("2d");
		if (!ctx) return readingFormula ? directFormula : typed.join("\n\n");
		// Formula OCR always receives black ink on white paper. The previous dark
		// board capture inverted the useful pixels and often produced no result.
		ctx.fillStyle = readingFormula ? "#ffffff" : isLightColor(this.data.backgroundColor) ? "#ffffff" : this.data.backgroundColor;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.setTransform(scale, 0, 0, scale, -rect.x * scale, -rect.y * scale);
		const ws = this.workspaceEl.getBoundingClientRect();
		const vt = this.data.viewTransform;
		let painted = 0;
		let paintedMedia = 0;
		for (const el of Array.from(this.domLayerEl.querySelectorAll<HTMLCanvasElement | HTMLImageElement>("canvas.notelens-pdf-canvas, img.notelens-embed-img"))) {
			const r = el.getBoundingClientRect();
			if (r.width === 0 || r.height === 0) continue;
			const x = (r.left - ws.left - vt.x) / vt.scale;
			const y = (r.top - ws.top - vt.y) / vt.scale;
			const w = r.width / vt.scale;
			const h = r.height / vt.scale;
			if (!within(x, y, w, h)) continue;
			try { ctx.drawImage(el, x, y, w, h); painted++; paintedMedia++; } catch { /* cross-origin image */ }
		}
		const dark = !isLightColor(this.data.backgroundColor);
		const clippedStrokes = this.pageStrokes.flatMap(s => clipInkToRect(s, rect));
		const regionStrokes = clippedStrokes.filter(s => s.type !== "highlighter");
		for (const s of clippedStrokes) {
			const pts = s.points;
			if (readingFormula && s.type === "highlighter") continue;
			ctx.strokeStyle = readingFormula ? "#111111" : s.type === "highlighter" ? "rgba(250, 204, 21, 0.35)" : dark ? "#f8fafc" : "#111111";
			ctx.lineWidth = Math.max(2, s.width);
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.beginPath();
			ctx.moveTo(pts[0].x, pts[0].y);
			for (let i = 0; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
			if (pts.length > 1) ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y); else ctx.lineTo(pts[0].x + 0.1, pts[0].y);
			ctx.stroke();
			painted++;
		}
		let recognized = "";
		if (readingFormula) {
			const vector = recognizeInkFormula(regionStrokes.map(stroke => ({
				width: stroke.width,
				points: stroke.points.map(point => ({ x: point.x - rect.x, y: point.y - rect.y }))
			})));
			const candidates: { source: string; bonus?: number }[] = [];
			if (directFormula) candidates.push({ source: directFormula, bonus: 14 });
			if (vector.source) candidates.push({ source: vector.source, bonus: 30 });
			// Photographs and PDF pages have no strokes, so only an image reader
			// can see them. Board ink is read from the strokes alone: the image
			// reader is worse at handwriting and used to overrule a good reading.
			if (paintedMedia > 0 && !vector.source) {
				onProgress(tr("Leyendo la fórmula de la imagen…"));
				try {
					const ocr = await recognizeFormula(canvas, onProgress);
					if (ocr) candidates.push({ source: ocr, bonus: 1.5 });
				} catch (error) {
					// A model download failure must not discard existing formulas or ink.
					if (!directFormula && !vector.source) throw error;
				}
			}
			recognized = directFormula || vector.source || pickFormulaCandidate(candidates);
			onProgress(recognized ? (directFormula ? "Fórmula recuperada desde la pizarra." : vector.detail) : "");
		} else if (painted > 0) {
			onProgress(tr("Preparando el reconocimiento…"));
			recognized = await recognizeImage(canvas, langCode, onProgress);
		}
		const parts = [...typed, recognized].filter(p => p.trim());
		onProgress(parts.length ? tr("Texto capturado.") : "");
		return parts.join("\n\n");
	}

	toggleMiniMap(): void {
		this.miniMapVisible = !this.miniMapVisible;
		try { this.app.saveLocalStorage("notelens-minimap", this.miniMapVisible); } catch { /* storage may be unavailable */ }
		this.miniMapEl?.toggleClass("hidden", !this.miniMapVisible);
		this.renderMiniMap();
		this.syncToolbar();
	}

	/** Tool defaults and behaviour switches from the plugin settings tab. */
	/**
	 * Re-reads the settings on an open board, so changing them in the settings
	 * tab takes effect without closing and reopening the whiteboard.
	 */

	/** Language the visible interface was built with, to notice a change. */
	private chromeLocale: Locale = getLocale();

	/**
	 * Builds every control around the canvas. Kept apart from onOpen so that
	 * changing the language can rebuild it without reopening the board.
	 */
	private buildChrome(): void {
		createToolbar(this, this.workspaceEl);
		createQuickTagsBar(this.workspaceEl, (tag) => this.onPickTag(tag), () => this.toggleTagSummary());
		createSettingsPanel(this, this.workspaceEl);
		createNavigationControls(this, this.workspaceEl);
		if (this.assistantWanted()) this.assistant = createAssistantPet(this, this.workspaceEl);
		createBookmarksControl(this, this.workspaceEl);
		createPagesControl(this, this.workspaceEl);
		createBoardTitle(this, this.workspaceEl);
		createFocusModeControl(this, this.workspaceEl);
		this.calculator = createCalculatorPanel(this, this.workspaceEl);
		this.recorder = createRecorderPanel(this, this.workspaceEl);
		this.translator = createTranslatorPanel(this, this.workspaceEl);
		this.navigator = createNavigatorPanel(this, this.workspaceEl);
		this.review = createReviewPanel(this, this.workspaceEl);
		this.palette = createCommandPalette(this.workspaceEl, () => this.boardCommands());
		this.createMiniMap();
		this.createRuler();
		this.chromeLocale = getLocale();
	}

	/**
	 * Throws the controls away and builds them again in the current language.
	 * The stage and the ink canvas are kept, so the drawing itself never moves.
	 */
	private rebuildChrome(): void {
		void this.recorder?.settle();
		this.assistant?.destroy();
		this.assistant = null;
		for (const child of Array.from(this.workspaceEl.children)) {
			if (child.classList.contains("onenote-stage")) continue;
			if (child.classList.contains("onenote-top-stage")) continue;
			if (child.classList.contains("onenote-canvas")) continue;
			child.remove();
		}
		this.buildChrome();
		this.syncToolbar();
		this.handleResize();
		this.renderMiniMap();
	}

	refreshFromSettings(): void {
		if (!this.workspaceEl) return;
		// A language change rewrites every label, so the controls are rebuilt
		// rather than patched one by one.
		if (this.chromeLocale !== getLocale()) {
			this.applySettings();
			this.rebuildChrome();
			return;
		}
		this.applySettings();
		this.syncToolbar();
		this.updateBackground();
		const wanted = this.assistantWanted();
		if (wanted && !this.assistant) {
			this.assistant = createAssistantPet(this, this.workspaceEl);
		} else if (!wanted && this.assistant) {
			this.assistant.destroy();
			this.assistant = null;
		} else {
			this.assistant?.refresh();
		}
	}

	private applySettings(): void {
		const s = this.plugin.settings;
		this.strokeWidth = s.penWidth;
		this.penStyle = s.penStyle ?? "ballpoint";
		if (s.penColor !== "auto") { this.penColorHex = s.penColor; this.penColorChosen = true; }
		this.highlighterColorHex = s.highlighterColor;
		this.highlighterWidth = s.highlighterWidth;
		this.highlighterIntensity = s.highlighterOpacity;
		this.textSize = s.textSize;
		this.textFont = s.defaultTextFont ?? "sans";
		this.eraserSize = s.eraserSize;
		this.eraserMode = s.eraserMode;
		this.eraserOnly = s.eraserOnly;
		this.eraserReturns = s.eraserReturns;
		this.calculatorUnit = s.calculatorDegrees ? "deg" : "rad";
		this.updateDerivedColors();
		this.workspaceEl.toggleClass("is-compact", s.compactUi);
		this.workspaceEl.toggleClass("hide-quick-tags", !s.showQuickTags);
	}

	private createMiniMap(): void {
		try {
			const stored = this.app.loadLocalStorage("notelens-minimap") as boolean | null;
			this.miniMapVisible = stored === null ? this.plugin.settings.showMinimap : stored;
		} catch { this.miniMapVisible = this.plugin.settings.showMinimap; }
		const wrap = this.workspaceEl.createDiv({ cls: "notelens-minimap" });
		wrap.toggleClass("hidden", !this.miniMapVisible);
		const header = wrap.createDiv({ cls: "notelens-minimap-header" });
		setIcon(header.createSpan({ cls: "notelens-minimap-icon" }), "map");
		header.createSpan({ cls: "notelens-minimap-title", text: tr("Mapa") });
		const closeBtn = header.createEl("button", { cls: "notelens-embed-close" });
		setIcon(closeBtn, "x");
		closeBtn.title = tr("Ocultar el mapa");
		closeBtn.onclick = () => this.toggleMiniMap();
		const canvas = wrap.createEl("canvas");
		canvas.width = 400;
		canvas.height = 240;
		canvas.setAttr("aria-label", tr("Minimapa de la pizarra"));
		// Click jumps there; dragging pans the page live.
		const toScene = (event: PointerEvent) => {
			const bounds = canvas.getBoundingClientRect();
			const map = this.miniMapBounds!;
			return { x: map.x + (event.clientX - bounds.left) / bounds.width * map.w, y: map.y + (event.clientY - bounds.top) / bounds.height * map.h };
		};
		canvas.addEventListener("pointerdown", (event) => {
			event.stopPropagation();
			event.preventDefault();
			if (!this.miniMapBounds) return;
			let moved = false;
			const centerOn = (pt: { x: number; y: number }) => {
				const rect = this.workspaceEl.getBoundingClientRect();
				const vt = this.data.viewTransform;
				vt.x = rect.width / 2 - pt.x * vt.scale;
				vt.y = rect.height / 2 - pt.y * vt.scale;
				this.applyStageTransform();
				this.renderer.renderAll(this.pageStrokes, this.pageShapes, vt);
			};
			const win = windowOf(this.workspaceEl);
			const onMove = (ev: PointerEvent) => { moved = true; centerOn(toScene(ev)); };
			const onUp = (ev: PointerEvent) => {
				win.removeEventListener("pointermove", onMove, { capture: true });
				win.removeEventListener("pointerup", onUp, { capture: true });
				if (moved) { this.syncToolbar(); this.save(); }
				else { const pt = toScene(ev); this.panToScene(pt.x, pt.y); }
			};
			// Capture phase, because the minimap itself stops pointer events from bubbling.
			win.addEventListener("pointermove", onMove, { capture: true });
			win.addEventListener("pointerup", onUp, { capture: true });
		});
		for (const type of ["pointerdown", "pointerup", "dblclick"]) wrap.addEventListener(type, (e) => e.stopPropagation());
		wrap.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
		this.miniMapEl = wrap;
		this.miniMapCanvas = canvas;
	}

	private renderMiniMap(): void {
		const canvas = this.miniMapCanvas;
		if (!canvas || !this.workspaceEl || !this.miniMapVisible) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		const rect = this.workspaceEl.getBoundingClientRect();
		const viewport = {
			x: -this.data.viewTransform.x / this.data.viewTransform.scale,
			y: -this.data.viewTransform.y / this.data.viewTransform.scale,
			w: rect.width / this.data.viewTransform.scale,
			h: rect.height / this.data.viewTransform.scale
		};
		const content = getCanvasContentBounds(this.activePageDocument(), viewport);
		// Show the content and the viewport together, keep the aspect ratio
		// (no squashed shapes) and never zoom in so far that a lone note fills the map.
		const union = {
			x: Math.min(content.x, viewport.x), y: Math.min(content.y, viewport.y),
			w: Math.max(content.x + content.w, viewport.x + viewport.w) - Math.min(content.x, viewport.x),
			h: Math.max(content.y + content.h, viewport.y + viewport.h) - Math.min(content.y, viewport.y)
		};
		const pad = Math.max(60, Math.max(union.w, union.h) * 0.06);
		let mapBounds = { x: union.x - pad, y: union.y - pad, w: union.w + pad * 2, h: union.h + pad * 2 };
		const aspect = canvas.width / canvas.height;
		if (mapBounds.w / mapBounds.h < aspect) {
			const w = mapBounds.h * aspect;
			mapBounds = { ...mapBounds, x: mapBounds.x - (w - mapBounds.w) / 2, w };
		} else {
			const h = mapBounds.w / aspect;
			mapBounds = { ...mapBounds, y: mapBounds.y - (h - mapBounds.h) / 2, h };
		}
		this.miniMapBounds = mapBounds;
		const sx = canvas.width / mapBounds.w;
		const sy = canvas.height / mapBounds.h;
		const mapX = (x: number) => (x - mapBounds.x) * sx;
		const mapY = (y: number) => (y - mapBounds.y) * sy;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		// Page-coloured ground with a faint dot grid, so the map reads like a small copy of the board.
		const light = isLightColor(this.data.backgroundColor);
		ctx.fillStyle = this.data.backgroundColor || DEFAULT_BG_COLOR;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = light ? "rgba(15, 23, 42, 0.14)" : "rgba(226, 232, 240, 0.12)";
		for (let gx = 12; gx < canvas.width; gx += 24) for (let gy = 12; gy < canvas.height; gy += 24) ctx.fillRect(gx, gy, 1.5, 1.5);

		const rounded = (x: number, y: number, w: number, h: number, fill: string, stroke?: string) => {
			ctx.beginPath();
			if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, 2); else ctx.rect(x, y, w, h);
			ctx.fillStyle = fill;
			ctx.fill();
			if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
		};
		for (const shape of this.pageShapes) {
			rounded(mapX(Math.min(shape.x, shape.x + shape.w)), mapY(Math.min(shape.y, shape.y + shape.h)), Math.max(2, Math.abs(shape.w) * sx), Math.max(2, Math.abs(shape.h) * sy), shape.fill ? hexToRgba(shape.fill, 0.35) : "rgba(0,0,0,0)", shape.color);
		}
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		for (const stroke of this.pageStrokes) {
			if (stroke.points.length < 2) continue;
			ctx.beginPath();
			ctx.strokeStyle = stroke.color;
			ctx.lineWidth = Math.max(stroke.type === "highlighter" ? 4 : 2, stroke.width * Math.min(sx, sy));
			ctx.moveTo(mapX(stroke.points[0].x), mapY(stroke.points[0].y));
			for (let i = 1; i < stroke.points.length; i++) ctx.lineTo(mapX(stroke.points[i].x), mapY(stroke.points[i].y));
			ctx.stroke();
		}
		for (const t of this.pageTexts) {
			const el = this.pageElement(t.id);
			const w = el?.offsetWidth || t.w || 200;
			const h = el?.offsetHeight || t.h || 40;
			const fill = t.stickyColor ? hexToRgba(t.stickyColor, 0.9) : t.variant === "code" ? "rgba(125, 211, 252, 0.45)" : t.variant === "math" ? "rgba(167, 139, 250, 0.55)" : light ? "rgba(15, 23, 42, 0.3)" : "rgba(226, 232, 240, 0.5)";
			const edge = t.stickyColor ? "rgba(113, 87, 15, 0.8)" : t.variant === "code" ? "#7dd3fc" : t.variant === "math" ? "#c4b5fd" : light ? "rgba(15, 23, 42, 0.7)" : "rgba(241, 245, 249, 0.9)";
			rounded(mapX(t.x), mapY(t.y), Math.max(6, w * sx), Math.max(4, h * sy), fill, edge);
		}
		for (const table of this.pageTables) rounded(mapX(table.x), mapY(table.y), Math.max(6, table.w * sx), Math.max(4, table.h * sy), "rgba(56, 189, 248, 0.3)", "#38bdf8");
		for (const em of this.pageEmbeds) rounded(mapX(em.x), mapY(em.y), Math.max(6, em.w * sx), Math.max(4, em.h * sy), "rgba(148, 163, 184, 0.4)", "#cbd5e1");
		for (const b of this.pageBadges) {
			ctx.beginPath();
			ctx.arc(mapX(b.x) + 4, mapY(b.y) + 4, 4, 0, Math.PI * 2);
			ctx.fillStyle = quickTagById(b.tagId).color;
			ctx.fill();
			ctx.strokeStyle = "rgba(0, 0, 0, 0.5)";
			ctx.lineWidth = 1;
			ctx.stroke();
		}
		// Viewport frame: a translucent window with a crisp edge.
		const vx = mapX(viewport.x), vy = mapY(viewport.y), vw = viewport.w * sx, vh = viewport.h * sy;
		ctx.fillStyle = "rgba(56, 189, 248, 0.12)";
		ctx.fillRect(vx, vy, vw, vh);
		ctx.strokeStyle = "#38bdf8";
		ctx.lineWidth = 2;
		ctx.strokeRect(vx + 1, vy + 1, Math.max(2, vw - 2), Math.max(2, vh - 2));
	}

	private renderA4Guides(): void {
		if (!this.data.a4Guides || !this.stageEl || !this.workspaceEl) {
			this.a4GuidesEl?.addClass("hidden");
			return;
		}
		if (!this.a4GuidesEl) this.a4GuidesEl = this.stageEl.createDiv({ cls: "notelens-a4-guides" });
		this.a4GuidesEl.removeClass("hidden");
		this.a4GuidesEl.empty();
		const rect = this.workspaceEl.getBoundingClientRect();
		const vt = this.data.viewTransform;
		const left = -vt.x / vt.scale;
		const top = -vt.y / vt.scale;
		const right = left + rect.width / vt.scale;
		const bottom = top + rect.height / vt.scale;
		const startX = Math.floor(left / A4_SCENE_W) * A4_SCENE_W;
		const startY = Math.floor(top / A4_SCENE_H) * A4_SCENE_H;
		for (let x = startX; x < right + A4_SCENE_W; x += A4_SCENE_W) {
			for (let y = startY; y < bottom + A4_SCENE_H; y += A4_SCENE_H) {
				const page = this.a4GuidesEl.createDiv({ cls: "notelens-a4-page" });
				page.style.left = `${x}px`;
				page.style.top = `${y}px`;
				page.style.width = `${A4_SCENE_W}px`;
				page.style.height = `${A4_SCENE_H}px`;
			}
		}
	}

	toggleA4Guides(): void {
		this.history.push();
		this.data.a4Guides = !this.data.a4Guides;
		this.renderA4Guides();
		this.syncToolbar();
		this.save();
	}

	getA4GuidesEnabled(): boolean { return this.data.a4Guides; }

	// ------------------------------------------------------------------
	// Events
	// ------------------------------------------------------------------

	/**
	 * Listens on the window the board is in. A tab can be moved to a window of
	 * its own and back, and each has its own events: staying on the first one
	 * left the board in the second without pen, keyboard or resizing.
	 */
	private bindWindow(win: HostWindow): void {
		const on = this.windowBinding;
		on.release();
		this.pointerHeld = false;
		const doc = win.document;
		const lift = (e: PointerEvent) => { this.touchesDown.delete(e.pointerId); this.pointerHeld = false; };
		// The object under the fingers may keep their moves to itself; a pinch
		// in progress reads them on the way down, before anything can stop them.
		on.onWindow(win, "pointermove", (e) => {
			if (!this.pinchStart || !this.pointers.has(e.pointerId)) return;
			this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			this.updatePinch();
		}, { capture: true });
		on.onWindow(win, "pointerup", lift, { capture: true });
		on.onWindow(win, "pointercancel", lift, { capture: true });
		on.onWindow(win, "pointermove", (e) => this.onPointerMove(e));
		on.onWindow(win, "pointerup", (e) => this.onPointerUp(e));
		on.onWindow(win, "pointercancel", (e) => this.onPointerUp(e));
		on.onWindow(win, "keydown", (e) => this.onKeyDown(e));
		on.onWindow(win, "paste", (e) => void this.onPaste(e));

		const flush = () => {
			this.syncActivePageMeta();
			void this.saver?.flush(this.data);
		};
		on.onDocument(doc, "visibilitychange", () => { if (doc.visibilityState === "hidden") flush(); });
		on.onWindow(win, "pagehide", flush);
		on.onDocument(doc, "fullscreenchange", () => {
			this.workspaceEl.toggleClass("is-fullscreen", this.isFullscreen());
			this.handleResize();
			this.syncToolbar();
		});

		this.resizeObserver?.disconnect();
		this.resizeObserver = new win.ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(this.workspaceEl);
	}

	private setupEvents(): void {
		this.registerDomEvent(this.workspaceEl, "pointerdown", (e) => this.onPointerDown(e));
		// Any panel or box with a field in it: the keyboard must not leave the board a black strip.
		if (Platform.isMobile) this.register(keepAboveKeyboard(this.workspaceEl));
		this.registerDomEvent(this.workspaceEl, "pointerdown", () => this.hideTextPlacementHint(), { capture: true });
		this.registerDomEvent(this.workspaceEl, "pointerdown", (e) => this.pinchOverObjects(e), { capture: true });
		// A touch that lands on the board belongs to the board. Obsidian reads
		// swipes across the app to open its sidebars and its own menus, and one
		// of those starting inside a stroke means the drawing is interrupted by
		// a panel. The gesture stops here instead of reaching the app around us.
		for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
			this.registerDomEvent(this.workspaceEl, type as "touchstart", (e: TouchEvent) => {
				// Typing in a box needs the app's own handling of the caret.
				const target = e.target as HTMLElement | null;
				if (target?.closest("input, textarea, [contenteditable='true']")) return;
				e.stopPropagation();
			});
		}

		this.registerDomEvent(this.workspaceEl, "wheel", (e) => this.onWheel(e), { passive: false });

		this.registerDomEvent(this.workspaceEl, "contextmenu", (e) => {
			if ((e.target as HTMLElement).closest(".onenote-placed-badge, .onenote-textbox, .notelens-embed, .notelens-pdf-stack, .notelens-loose-image")) return;
			e.preventDefault();
			// The barrel button of a stylus pans; it must not also open the menu.
			if (this.swallowNextCanvasMenu) {
				this.swallowNextCanvasMenu = false;
				return;
			}
			// The board menu belongs to the hand and the selection tools. With
			// anything else in hand a long press is part of the drawing, and
			// Windows hands that press over as this very event with "mouse"
			// written on it — so the tool decides here, not the pointer. A
			// right-click on a machine with no touch screen still opens the
			// menu with any tool, because there a press is never a stroke.
			if (this.longPressIsDrawing()) return;
			// With something selected the press is almost always part of moving
			// it or resizing it, and both take a while: a menu opening over the
			// work is the last thing wanted. Let go of the selection first.
			if (this.hasSelection()) return;
			this.showCanvasMenu(e);
		});

		// Saying we will take the files is what makes the drop happen at all: a
		// dragover left alone means "not here" and the browser refuses it.
		this.registerDomEvent(this.workspaceEl, "dragover", (e) => {
			if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes("Files")) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = "copy";
			this.workspaceEl.addClass("is-drop-target");
		});
		this.registerDomEvent(this.workspaceEl, "dragleave", (e) => {
			if (e.target === this.workspaceEl) this.workspaceEl.removeClass("is-drop-target");
		});
		this.registerDomEvent(this.workspaceEl, "drop", (e) => void this.onDrop(e));
		this.registerDomEvent(this.workspaceEl, "dblclick", (e) => this.onDoubleClick(e));
		this.registerDomEvent(this.workspaceEl, "pointerleave", () => {
			this.hideTextPlacementHint();
			this.hideEraserCursor();
			this.hideInkCursor();
		});
		// A stylus lifted out of range sends no more moves, only this: without it
		// the drawn nib would stay behind on the page after the hand has gone.
		this.registerDomEvent(this.workspaceEl, "pointerout", (e) => {
			if (e.pointerType === "pen" && !this.workspaceEl.contains(e.relatedTarget as Node | null)) this.hideInkCursor();
		});
	}

	private showCanvasMenu(e: MouseEvent): void {
		const pt = this.getSceneCoords(e.clientX, e.clientY);
		const menu = new Menu();

		menu.addItem(item => item
			.setTitle(tr("Cuadro de texto aquí"))
			.setIcon("type")
			.onClick(() => this.createTextBoxAt(pt.x, pt.y)));

		menu.addItem(item => item
			.setTitle(tr("Nota adhesiva aquí"))
			.setIcon("sticky-note")
			.onClick(() => this.createStickyNoteAt(pt.x, pt.y)));

		menu.addItem(item => item
			.setTitle(tr("Tabla aquí"))
			.setIcon("table-2")
			.onClick(() => this.insertTableAt(pt.x, pt.y)));

		menu.addItem(item => item
			.setTitle(tr("Bloque de código aquí"))
			.setIcon("code-2")
			.onClick(() => this.createTextBoxAt(pt.x, pt.y, undefined, "code")));

		menu.addItem(item => item
			.setTitle(tr("Dibujar forma"))
			.setIcon("shapes")
			.onClick(() => this.setTool("shape")));

		menu.addItem(item => item
			.setTitle(tr("Insertar PDF"))
			.setIcon("file-text")
			.onClick(() => this.insertPdf()));

		menu.addItem(item => item
			.setTitle(tr("Insertar vídeo"))
			.setIcon("play-circle")
			.onClick(() => this.insertVideo()));

		menu.addItem(item => item
			.setTitle(tr("Insertar imagen"))
			.setIcon("image-plus")
			.onClick(() => this.insertImage()));

		menu.addItem(item => item
			.setTitle(tr("Adjuntar archivo de la bóveda"))
			.setIcon("paperclip")
			.onClick(() => this.insertFile()));

		menu.addItem(item => item
			.setTitle(tr("Subir archivo desde el dispositivo"))
			.setIcon("upload")
			.onClick(() => void this.uploadFileFromDevice()));

		menu.addSeparator();

		menu.addItem(item => item
			.setTitle(tr("Seleccionar"))
			.setIcon("mouse-pointer-2")
			.onClick(() => this.setTool("select")));

		menu.addItem(item => item
			.setTitle(tr("Lápiz"))
			.setIcon("pencil")
			.onClick(() => this.setTool("pen")));

		menu.addSeparator();

		menu.addItem(item => item
			.setTitle(tr("Restablecer vista"))
			.setIcon("maximize")
			.onClick(() => this.resetView()));

		if (this.pageTexts.some(t => t.cover)) {
			menu.addItem(item => item
				.setTitle(tr("Ver todas las tarjetas tapadas"))
				.setIcon("eye")
				.onClick(() => this.revealAllCovers(true)));
			menu.addItem(item => item
				.setTitle(tr("Tapar de nuevo las tarjetas"))
				.setIcon("eye-off")
				.onClick(() => this.revealAllCovers(false)));
		}

		if (this.pageStrokes.length) {
			menu.addItem(item => item
				.setTitle(tr("Reproducir la tinta"))
				.setIcon("history")
				.onClick(() => this.startInkReplay()));
		}

		if (this.pageStrokes.length || this.pageShapes.length || this.pageBadges.length || this.pageTexts.length || this.pageTables.length || this.pageEmbeds.length) {
			menu.addItem(item => item
				.setTitle(tr("Limpiar pizarra"))
				.setIcon("trash-2")
				.onClick(() => this.clearCanvas()));
		}

		menu.showAtMouseEvent(e);
	}

	/**
	 * Files dragged onto the board from the file explorer, or from Obsidian's
	 * own, land where they were dropped.
	 */
	private async onDrop(e: DragEvent): Promise<void> {
		this.workspaceEl.removeClass("is-drop-target");
		const data = e.dataTransfer;
		if (!data) return;
		const files = Array.from(data.files);
		const text = data.getData("text/plain");
		// A file this vault already holds is shown where it is, never copied again.
		const linked = text ? this.vaultFileFromText(text) : null;
		if (!files.length && !linked) return;
		e.preventDefault();
		e.stopPropagation();
		const at = this.getSceneCoords(e.clientX, e.clientY);
		if (linked) {
			this.clearSelection(false);
			this.insertVaultFile(linked, { x: at.x - 160, y: at.y - 75 });
			this.save();
			return;
		}
		await this.importFilesOntoBoard(files, at);
	}

	/** Paste images from the clipboard straight onto the canvas. */
	private async onPaste(e: ClipboardEvent): Promise<void> {
		if (e.defaultPrevented) return;
		if (this.app.workspace.getActiveViewOfType(OneNoteCanvasView) !== this) return;
		const target = e.target as HTMLElement | null;
		if (target && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

		// Objects copied from a board (this one or another vault window).
		const text = e.clipboardData?.getData("text/plain") ?? "";
		if (text.startsWith(CLIP_PREFIX)) {
			e.preventDefault();
			try { this.pasteObjects(JSON.parse(text.slice(CLIP_PREFIX.length)) as ClipboardPayload); }
			catch (err) { console.error("NoteLens: paste failed", err); new Notice(tr("No se pudo pegar la selección.")); }
			return;
		}

		const dropped = e.clipboardData?.files;
		const files = dropped && dropped.length ? Array.from(dropped) : [];
		const img = files.find(f => f.type.startsWith("image/"));
		if (!img) {
			if (!text.trim() && !files.length && this.clipboardPayload) { e.preventDefault(); this.pasteObjects(this.clipboardPayload); return; }
			// A path, a wikilink or an obsidian:// address to something in this
			// vault comes in as the card that names it, not as its own address.
			const linked = text.trim() ? this.vaultFileFromText(text) : null;
			if (linked) {
				e.preventDefault();
				this.clearSelection(false);
				this.insertVaultFile(linked, this.pasteTarget(320, 150));
				this.pasteCount++;
				return;
			}
			// Anything else the clipboard carries as a file -- a PDF copied in the
			// file explorer, a document, a sound -- is brought into the vault and
			// laid on the board. Only images used to be, and the rest fell through
			// to nothing at all.
			if (files.length) {
				e.preventDefault();
				void this.importFilesOntoBoard(files);
				return;
			}
			if (text.trim()) {
				if (/^([a-zA-Z]:[\\/]|\/\/|file:\/\/)/.test(text.trim()) && /\.[a-z0-9]{2,5}$/i.test(text.trim())) {
					new Notice(tr("Ese archivo está fuera de la bóveda, así que se pega como texto."), 4000);
				}
				// Plain text from anywhere becomes a text box under the pointer.
				e.preventDefault();
				this.history.push();
				this.clearSelection(false);
				const tb: TextBox = { id: genId("text"), pageId: this.data.activePageId, x: 0, y: 0, text: text.trim(), fontSize: this.textSize, color: this.textColor, fontFamily: this.textFont, variant: "text", autoWidth: true, h: 48 };
				tb.w = this.measureAutoWidth(tb);
				const at = this.pasteTarget(tb.w, tb.h ?? 48);
				tb.x = at.x;
				tb.y = at.y;
				this.data.texts.push(tb);
				this.renderTextBox(tb);
				this.selTexts.add(tb.id);
				this.renderSelectionBox();
				this.save();
			}
			return;
		}
		e.preventDefault();

		try {
			const buf = await img.arrayBuffer();
			const ext = (img.type.split("/")[1] || "png").replace("jpeg", "jpg").replace(/[^a-z0-9]/gi, "") || "png";
			const fileName = `notelens-img-${Date.now()}.${ext}`;

			let path = fileName;
			try {
				path = await this.app.fileManager.getAvailablePathForAttachment(fileName, this.file?.path ?? "");
			} catch { /* fall back to vault root */ }

			const parent = path.split("/").slice(0, -1).join("/");
			if (parent && !this.app.vault.getFolderByPath(parent)) {
				await this.app.vault.createFolder(parent).catch(() => { /* already exists */ });
			}

			const tfile = await this.app.vault.createBinary(path, buf);
			this.history.push();
			const c = this.getViewportCenterScene();
			const embed: Embed = {
				id: genId("embed"), pageId: this.data.activePageId, kind: "image", src: tfile.path,
				x: c.x - 240, y: c.y - 180, w: 480, h: 0
			};
			this.data.embeds.push(embed);
			renderEmbedFrame(this, this.layerFor(embed), embed);
			this.save();
			new Notice(tr("Imagen pegada en la pizarra"));
		} catch (err) {
			console.error("NoteLens: paste failed", err);
			new Notice(tr("NoteLens: no se pudo pegar la imagen."));
		}
	}

	private onKeyDown(e: KeyboardEvent): void {
		if (this.app.workspace.getActiveViewOfType(OneNoteCanvasView) !== this) return;
		const target = e.target as HTMLElement | null;
		if (target && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

		if (e.key === "Escape" && this.currentTool === "place_badge") {
			this.activeBadgeTag = null;
			this.setTool("pen");
			return;
		}

		const key = e.key.toLowerCase();
		if ((e.ctrlKey || e.metaKey) && key === "z") {
			e.preventDefault();
			if (e.shiftKey) this.redo(); else this.undo();
			return;
		}
		if ((e.ctrlKey || e.metaKey) && key === "y") {
			e.preventDefault();
			this.redo();
			return;
		}
		if ((e.ctrlKey || e.metaKey) && key === "a") {
			e.preventDefault();
			this.selectAll();
			return;
		}
		if ((e.ctrlKey || e.metaKey) && key === "f") {
			e.preventDefault();
			this.openSearch();
			return;
		}
		if ((e.ctrlKey || e.metaKey) && key === "k") {
			e.preventDefault();
			this.togglePalette();
			return;
		}
		if ((e.ctrlKey || e.metaKey) && (key === "c" || key === "x")) {
			if (this.hasSelection()) {
				e.preventDefault();
				this.copySelection(key === "x");
			}
			return;
		}
		if ((e.ctrlKey || e.metaKey) && key === "d") {
			if (this.hasSelection()) {
				e.preventDefault();
				this.duplicateSelection();
			}
			return;
		}
		if (e.ctrlKey || e.metaKey || e.altKey) return;

		if (e.key === "Delete" || e.key === "Backspace") {
			if (this.hasSelection()) {
				e.preventDefault();
				this.deleteSelection();
			}
			return;
		}
		const nudge: Record<string, [number, number]> = {
			ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]
		};
		if (nudge[e.key] && this.hasSelection()) {
			e.preventDefault();
			const step = e.shiftKey ? 10 : 1;
			if (!e.repeat) this.history.push();
			this.moveSelectionBy(nudge[e.key][0] * step, nudge[e.key][1] * step);
			this.save();
			return;
		}
		if (e.key === "Escape") {
			if (this.focusModeEnabled) {
				this.toggleFocusMode();
				return;
			}
			this.clearSelection();
			panelHooks(this.workspaceEl).__closePenPanel?.();
			this.hideFormatBar();
			return;
		}

		if (key === "l") { this.setSelectionMode("lasso"); return; }
		const map: Record<string, ToolId> = {
			v: "select", m: "hand", p: "pen", h: "highlighter", e: "eraser", t: "text", s: "shape"
		};
		if (map[key]) {
			if (map[key] === "select") this.setSelectionMode("rect"); else this.setTool(map[key]);
		}
	}

	/** Double-click with the selection tool picks the topmost ink or shape. */
	private onDoubleClick(e: MouseEvent): void {
		if (this.currentTool !== "select") return;
		const target = e.target as HTMLElement;
		if (target.closest(".onenote-ribbon-dock, .notelens-insert-dock, .notelens-document-dock, .onenote-quick-tags, .notelens-pen-panel, .notelens-settings-panel, .notelens-settings-btn, .notelens-navigation-controls, .notelens-bookmarks-dock, .notelens-pages-dock, .notelens-focus-toggle")) return;
		e.preventDefault();
		const id = target.closest("[data-id]")?.getAttribute("data-id");
		const pt = this.getSceneCoords(e.clientX, e.clientY);
		this.selectAt(pt, id);
		if (!id && !this.hasSelection()) this.createTextBoxAt(pt.x, pt.y);
	}

	private selectAt(pt: { x: number; y: number }, id?: string | null): void {
		this.clearSelection(false);
		if (id) {
			if (this.data.badges.some(b => b.id === id)) this.selBadges.add(id);
			else if (this.data.texts.some(t => t.id === id)) this.selTexts.add(id);
			else if (this.data.tables.some(table => table.id === id)) this.selTables.add(id);
			else if (this.data.embeds.some(embed => embed.id === id)) this.selEmbeds.add(id);
		} else {
			const strokes = this.pageStrokes;
			const strokeIdx = hitTestStrokes(strokes, pt.x, pt.y, 9);
			if (strokeIdx >= 0) this.selStrokes.add(strokes[strokeIdx].id);
			else {
				const shape = [...this.pageShapes].reverse().find(item => this.pointHitsShape(item, pt.x, pt.y, 8));
				if (shape) this.selShapes.add(shape.id);
			}
		}
		this.renderSelectionBox();
	}

	private onWheel(e: WheelEvent): void {
		e.preventDefault();
		const vt = this.data.viewTransform;

		// Plain wheel scrolls the page; Shift turns it sideways. Ctrl/Cmd (and
		// trackpad pinch, which arrives as a ctrl-wheel) zooms around the cursor.
		// The settings tab can make the plain wheel zoom instead.
		if (!e.ctrlKey && !e.metaKey && !this.plugin.settings.wheelZooms) {
			const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.workspaceEl.clientHeight : 1;
			let dx = e.deltaX * unit;
			let dy = e.deltaY * unit;
			if (e.shiftKey && dx === 0) { dx = dy; dy = 0; }
			vt.x -= dx;
			vt.y -= dy;
			this.applyStageTransform();
			this.renderer.renderAll(this.pageStrokes, this.pageShapes, vt);
			this.save();
			return;
		}

		const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
		const rect = this.workspaceEl.getBoundingClientRect();
		const mouseX = e.clientX - rect.left;
		const mouseY = e.clientY - rect.top;

		const newScale = clamp(vt.scale * zoomFactor, MIN_SCALE, MAX_SCALE);
		vt.x = mouseX - (mouseX - vt.x) * (newScale / vt.scale);
		vt.y = mouseY - (mouseY - vt.y) * (newScale / vt.scale);
		vt.scale = newScale;

		this.applyStageTransform();
		this.renderer.renderAll(this.pageStrokes, this.pageShapes, vt);
		this.syncToolbar();
		this.save();
	}

	getSceneCoords(clientX: number, clientY: number): { x: number; y: number } {
		const rect = this.workspaceEl.getBoundingClientRect();
		const vt = this.data.viewTransform;
		return {
			x: (clientX - rect.left - vt.x) / vt.scale,
			y: (clientY - rect.top - vt.y + this.keyboardLift) / vt.scale
		};
	}

	/**
	 * Top-left corner for a new object of the given size: the viewport centre,
	 * stepped diagonally until it no longer overlaps an existing object, so
	 * a note, a code block and a table inserted in a row all stay visible.
	 */
	private getInsertionPoint(w: number, h: number): { x: number; y: number } {
		const c = this.getViewportCenterScene();
		const measured = (item: { id: string; x: number; y: number; w?: number; h?: number }) => {
			const el = this.pageElement(item.id);
			return { x: item.x, y: item.y, w: item.w ?? el?.offsetWidth ?? 260, h: item.h ?? el?.offsetHeight ?? 60 };
		};
		const rects = [...this.pageTexts, ...this.pageTables, ...this.pageEmbeds].map(measured);
		let x = c.x - w / 2;
		let y = c.y - h / 2;
		const overlaps = () => rects.some(r => x < r.x + r.w + 12 && x + w + 12 > r.x && y < r.y + r.h + 12 && y + h + 12 > r.y);
		if (!overlaps()) return { x, y };
		// Prefer a free spot the user can see: sweep rings around the centre inside the viewport.
		const view = this.workspaceEl.getBoundingClientRect();
		const topLeft = this.getSceneCoords(view.left + 24, view.top + 170);
		const bottomRight = this.getSceneCoords(view.right - 24, view.bottom - 70);
		const inView = () => x >= topLeft.x && y >= topLeft.y && x + w <= bottomRight.x && y + h <= bottomRight.y;
		const startX = x, startY = y;
		const stepX = w / 2 + 12, stepY = h / 2 + 12;
		for (let ring = 1; ring <= 8; ring++) {
			for (let dy = -ring; dy <= ring; dy++) {
				for (let dx = -ring; dx <= ring; dx++) {
					if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
					x = startX + dx * stepX;
					y = startY + dy * stepY;
					if (inView() && !overlaps()) return { x, y };
				}
			}
		}
		x = startX; y = startY;
		for (let i = 0; i < 12 && overlaps(); i++) { x += 40; y += 40; }
		return { x, y };
	}

	private getViewportCenterScene(): { x: number; y: number } {
		const rect = this.workspaceEl.getBoundingClientRect();
		return this.getSceneCoords(rect.left + rect.width / 2, rect.top + rect.height / 2);
	}

	// ------------------------------------------------------------------
	// Pointer gestures (pan, pinch, ink, erase)
	// ------------------------------------------------------------------

	private onPointerDown(e: PointerEvent): void {
		if (e.pointerType === "pen") {
			this.rememberPen();
			this.penPointerId = e.pointerId;
		}
		// A hand resting on the screen while the pen writes is not a gesture.
		if (e.pointerType === "touch" && this.penIsDown()) return;
		this.emptyHintEl?.addClass("is-leaving");
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

		if (this.pointers.size === 2) {
			this.startPinch();
			return;
		}
		if (this.pointers.size > 2) return;

		// Close transient UI when the canvas itself is clicked.
		if (e.target === this.workspaceEl || e.target === this.renderer.canvas) {
			panelHooks(this.workspaceEl).__closePenPanel?.();
			this.hideFormatBar();
		}

		// The page is user-select: none, and Chromium does not move focus away
		// from an editor when such an area is pressed. Any press that reaches
		// here is on the page (docks and editors stop propagation), so end
		// whatever is being typed: a text box or a table cell.
		const wasEditing = !!this.activeTextEditor;
		const active = this.workspaceEl.ownerDocument.activeElement as HTMLElement | null;
		if (active && active !== e.target && this.workspaceEl.contains(active)
			&& (active.isContentEditable || active.tagName === "TEXTAREA" || active.tagName === "INPUT")) {
			active.blur();
		}
		if (this.activeTextEditor) this.commitTextEditor();

		// Palm rejection, but only for someone who actually holds a stylus: a
		// finger draws until a pen has touched this vault, and pans from then on.
		// The hand tool drags the board with whatever is touching it — a stylus
		// included — and the barrel button of a pen does the same without leaving
		// the tool you are drawing with.
		const barrelPan = e.pointerType === "pen" && e.button === 2;
		if ((e.pointerType === "touch" && !this.fingerDraws())
			|| e.button === 1 || barrelPan
			|| (e.button === 0 && (this.currentTool === "hand" || e.altKey))) {
			// A barrel press also asks for the context menu; the drag wins.
			if (barrelPan) this.swallowNextCanvasMenu = true;
			this.startPan(e);
			return;
		}
		// What lives above the ink is not paper. A press that lands on one of
		// those presses it: nothing is drawn, erased or placed there, and a line
		// that crosses the page runs behind it. The hand and the selection tools
		// got theirs above — panning and dragging still start anywhere.
		if (this.shouldPassPointerToCanvas() && (e.target as HTMLElement | null)?.closest(".onenote-top-stage")) return;
		// The back of a stylus is its eraser (button 5), whatever tool is selected.
		const tipErase = e.pointerType === "pen" && e.button === 5;
		if (e.button !== 0 && !tipErase) return;

		const pt = this.getSceneCoords(e.clientX, e.clientY);

		if (tipErase || this.currentTool === "eraser") {
			this.isErasing = true;
			this.tipErasing = tipErase;
			// A finger has no hover, so the rubber is only ever drawn once it is
			// touching: place it here rather than waiting for the first move.
			this.updateEraserCursor(e);
			this.eraserCursorEl?.addClass("is-active");
			this.erasedAny = false;
			this.eraseHistoryPushed = false;
			this.lastErasePoint = null;
			this.showEraseGhost(null);
			this.eraseAt(pt.x, pt.y);
			return;
		}

		// Select tool: drag inside the selection moves it; otherwise rubber-band.
		if (this.currentTool === "select") {
			if (e.altKey) { this.startPan(e); return; }
			if (this.hasSelection() && this.selectionBounds()?.contains(pt.x, pt.y)) {
				this.startSelectionDrag(e);
				return;
			}
			this.isSelecting = true;
			this.rubberStart = pt;
			if (this.selectionMode === "lasso") {
				this.lassoPoints = [pt];
				this.lassoEl = createSvg("svg", { cls: "onenote-lasso" });
				this.lassoEl.createSvg("polygon");
				this.topLayerEl.appendChild(this.lassoEl);
			} else {
				this.rubberEl = this.topLayerEl.createDiv({ cls: "onenote-rubberband" });
				this.positionRubber(pt, pt);
			}
			return;
		}

		if (this.currentTool === "place_badge" && this.activeBadgeTag) {
			this.createBadgeAt(pt.x, pt.y, this.activeBadgeTag);
			return;
		}

		if (this.currentTool === "text") {
			this.hideTextPlacementHint();
			// Cancelling pointerdown stops the browser's own focus change,
			// which otherwise blurred the freshly focused editor immediately.
			// A finger is left alone: cancelling its press is what stops a phone
			// from raising its keyboard for the box that just appeared.
			if (e.pointerType !== "touch") e.preventDefault();
			// Like OneNote: the first click outside only finishes the edit.
			if (wasEditing) return;
			this.createTextBoxAt(pt.x, pt.y);
			return;
		}

		if (this.currentTool === "shape") {
			this.history.push();
			this.isShaping = true;
			this.currentShape = {
				id: genId("shape"), pageId: this.data.activePageId, kind: this.shapeKind, x: pt.x, y: pt.y, w: 0, h: 0,
				color: this.derivedColorFor("pen"), width: Math.max(1.5, this.strokeWidth),
				fill: this.isFillableShape(this.shapeKind) && this.shapeFillEnabled ? this.shapeFillColor : undefined,
				fillOpacity: this.isFillableShape(this.shapeKind) && this.shapeFillEnabled ? this.shapeFillOpacity : 0
			};
			this.data.shapes.push(this.currentShape);
			this.save();
			return;
		}

		if (this.currentTool === "pen" || this.currentTool === "highlighter") {
			this.history.push();
			this.isDrawing = true;
			const isHighlighter = this.currentTool === "highlighter";
			const type = isHighlighter ? "highlighter" as const : "pen" as const;
			this.currentStroke = {
				id: genId("stroke"),
				pageId: this.data.activePageId,
				type,
				color: this.derivedColorFor(type),
				width: isHighlighter ? this.highlighterWidth : this.strokeWidth,
				style: isHighlighter ? undefined : this.penStyle,
				points: [{ ...this.getDrawingSceneCoords(e.clientX, e.clientY), p: e.pressure > 0 ? e.pressure : 0.5 }]
			};
			this.data.strokes.push(this.currentStroke);
			this.renderedPoints = 1;
			this.straightening = false;
			this.save();
		}
	}

	private onPointerMove(e: PointerEvent): void {
		this.lastPointerClient = { x: e.clientX, y: e.clientY };
		this.updateToolPointerPreview(e);
		if (this.pointers.has(e.pointerId)) {
			this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		}

		if (this.pinchStart) {
			this.updatePinch();
			return;
		}

		if (this.isPanning) {
			this.data.viewTransform.x = e.clientX - this.panStart.x;
			this.data.viewTransform.y = e.clientY - this.panStart.y;
			this.applyStageTransform();
			this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
			return;
		}

		if (this.isDrawing && this.currentStroke) {
			// Coalesced events carry the points a fast pen made between frames.
			// A browser that has none for this move still moved the pointer.
			const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
			const events = coalesced.length ? coalesced : [e];
			for (const ev of events) {
				const pt = this.getDrawingSceneCoords(ev.clientX, ev.clientY);
				this.currentStroke.points.push({
					x: pt.x,
					y: pt.y,
					p: ev.pressure > 0 ? ev.pressure : 0.5
				});
			}
			const straight = e.shiftKey || this.straightLine;
			if (this.currentStroke.type === "highlighter") {
                if (straight) {
                    const pts = this.currentStroke.points;
                    this.currentStroke.points = [pts[0], pts[pts.length - 1]];
                }
                // Use the same union and layer order during drawing and after release.
                this.renderer.renderAllLive(this.pageStrokes, this.pageShapes, this.data.viewTransform);
                this.renderedPoints = this.currentStroke.points.length;
                this.save();
                return;
            }
            if (straight) {
				// Shift keeps the stroke a straight line from where it started.
				const pts = this.currentStroke.points;
				this.currentStroke.points = [pts[0], pts[pts.length - 1]];
				// Whatever wandered onto the board before Shift went down is no
				// longer part of the stroke: repaint without it, so the snapshot
				// the live line sits on has no leftover of the curve.
				if (!this.straightening) {
					this.straightening = true;
					this.renderer.endLive();
					this.renderInk(this.currentStroke);
				}
				this.renderer.drawLiveWholeStroke(this.currentStroke, this.data.viewTransform);
			} else if (this.renderer.supportsIncrementalInk(this.currentStroke)) {
				// Letting Shift go carries on from the straight line just drawn.
				if (this.straightening) {
					this.straightening = false;
					this.renderer.endLive();
				}
				this.renderer.prepareLive(this.data.viewTransform);
				this.renderer.drawStrokeFrom(this.currentStroke, this.renderedPoints);
			} else {
				if (this.straightening) {
					this.straightening = false;
					this.renderer.endLive();
				}
				this.renderer.drawLiveWholeStroke(this.currentStroke, this.data.viewTransform);
			}
			this.renderedPoints = this.currentStroke.points.length;
			if (!straight) this.watchPenHold(e);
			this.save();
			return;
		}

		if (this.isShaping && this.currentShape) {
			const pt = this.getSceneCoords(e.clientX, e.clientY);
			this.currentShape.w = pt.x - this.currentShape.x;
			this.currentShape.h = pt.y - this.currentShape.y;
			this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
			this.save();
			return;
		}

		if (this.isSelecting && this.rubberStart) {
			const pt = this.getSceneCoords(e.clientX, e.clientY);
			if (this.lassoEl) {
				this.lassoPoints.push(pt);
				this.lassoEl.querySelector("polygon")?.setAttribute("points", this.lassoPoints.map(p => `${p.x},${p.y}`).join(" "));
			} else {
				this.positionRubber(this.rubberStart, pt);
			}
			return;
		}

		if (this.isErasing) {
			const pt = this.getSceneCoords(e.clientX, e.clientY);
			this.eraseAt(pt.x, pt.y);
			if (this.erasedAny) this.save();
		}

	}

	private onPointerUp(e: PointerEvent): void {
		this.pointers.delete(e.pointerId);
		if (this.penPointerId === e.pointerId) this.penPointerId = null;

		if (this.pinchStart) {
			if (this.pointers.size < 2) {
				this.pinchStart = null;
				this.workspaceEl.removeClass("is-panning");
				this.save();
			}
			return;
		}

		if (this.isSelecting) {
			const pt = this.getSceneCoords(e.clientX, e.clientY);
			if (this.lassoEl) this.finishLassoSelect(); else this.finishRubberSelect(pt);
		}

		if (this.isPanning) {
			this.isPanning = false;
			this.workspaceEl.removeClass("is-panning");
			this.save();
		}

		this.cancelPenHold();
		if (this.isDrawing) {
			this.isDrawing = false;
			this.currentStroke = null;
			this.renderedPoints = 0;
			this.straightening = false;
			this.renderer.endLive();
			this.renderInk();
			this.save();
		}

		if (this.isShaping) {
			this.isShaping = false;
			const shape = this.currentShape;
			this.currentShape = null;
			if (shape && Math.hypot(shape.w, shape.h) < 5) this.data.shapes.remove(shape);
			this.renderInk();
			this.save();
		}

		if (this.isErasing) {
			this.isErasing = false;
			this.eraserCursorEl?.removeClass("is-active");
			// Nothing hovers on a touch screen, so the rubber leaves with the
			// finger instead of sitting where it was last seen.
			this.lastErasePoint = null;
			const erased = this.erasedAny, fromTip = this.tipErasing;
			if (this.tipErasing || e.pointerType === "touch") {
				this.tipErasing = false;
				this.hideEraserCursor();
			}
			if (erased) this.save();
			if (erased && !fromTip && this.eraserReturns && this.currentTool === "eraser") this.setTool(this.toolBeforeEraser);
		}
	}

	/**
	 * Draw and hold: while the pen keeps moving the clock restarts; once it has
	 * rested in one spot for a moment with the stroke still open, the stroke is
	 * read as a shape. Resting means within a few screen pixels, since a hand
	 * holding a pen still is never perfectly still.
	 */
	private watchPenHold(e: PointerEvent): void {
		if (!this.plugin.settings.holdToShape || this.currentStroke?.type !== "pen") return;
		const here = { x: e.clientX, y: e.clientY };
		if (this.holdAnchor && Math.hypot(here.x - this.holdAnchor.x, here.y - this.holdAnchor.y) < 5) return;
		this.holdAnchor = here;
		if (this.holdTimer !== null) window.clearTimeout(this.holdTimer);
		this.holdTimer = window.setTimeout(() => this.snapHeldStroke(), 650);
	}

	private cancelPenHold(): void {
		if (this.holdTimer !== null) window.clearTimeout(this.holdTimer);
		this.holdTimer = null;
		this.holdAnchor = null;
	}

	/** The held stroke becomes the shape it was drawn as, if it is one. */
	private snapHeldStroke(): void {
		this.holdTimer = null;
		const stroke = this.currentStroke;
		if (!this.isDrawing || !stroke || stroke.type !== "pen" || stroke.points.length < 6) return;
		// Too small on screen to be a drawing: that is handwriting pausing.
		const xs = stroke.points.map(p => p.x), ys = stroke.points.map(p => p.y);
		const screenSize = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * this.data.viewTransform.scale;
		if (screenSize < 60) return;
		const guess = recognizeShape(stroke.points);
		if (!guess) return;
		const shape: Shape = {
			id: genId("shape"), pageId: this.data.activePageId, kind: guess.kind,
			x: guess.x, y: guess.y, w: guess.w, h: guess.h,
			color: stroke.color, width: Math.max(1.5, stroke.width),
			...(guess.rotation ? { rotation: guess.rotation } : {})
		};
		// Ctrl+Z first gives the hand-drawn stroke back, then removes it.
		this.history.push();
		this.data.strokes.remove(stroke);
		this.data.shapes.push(shape);
		this.isDrawing = false;
		this.currentStroke = null;
		this.renderedPoints = 0;
		this.renderer.endLive();
		this.renderInk();
		this.save();
	}

	/**
	 * What a single finger does. A stylus user expects the palm and the spare
	 * hand to move the board and only the pen to write, which is what this did
	 * for everyone — leaving a phone, where there is no pen, unable to draw at
	 * all. So the finger writes until a stylus has been used in this vault, and
	 * moves the board after that. The setting forces writing either way.
	 */
	private fingerDraws(): boolean {
		// Before a stylus has ever touched this vault a finger draws, since there
		// is nothing else to draw with. Once the reader says what they want, that
		// answer is the whole rule.
		return this.plugin.settings.fingerDraws || (!this.penEverSeen && !this.fingerChoiceMade);
	}

	/** Whether a finger draws right now, for the button that says so. */
	fingerDrawsOn(): boolean { return this.fingerDraws(); }

	/**
	 * Swaps what one finger does: draw with the tool in hand, or move the board.
	 * Two fingers pan and zoom either way, and a stylus is untouched by this.
	 */
	toggleFingerDraws(): void {
		const on = !this.fingerDraws();
		this.plugin.settings.fingerDraws = on;
		this.fingerChoiceMade = true;
		try {
			this.app.saveLocalStorage(FINGER_CHOICE_KEY, true);
		} catch {
			// A vault that cannot store this falls back to the default next time.
		}
		void this.plugin.saveSettings();
		this.syncToolbar();
		new Notice(on ? tr("El dedo dibuja. Dos dedos mueven la pizarra.") : tr("El dedo mueve la pizarra."));
	}

	/** Remembers the stylus across boards and restarts, not just this session. */
	private rememberPen(): void {
		if (this.penEverSeen) return;
		this.penEverSeen = true;
		try {
			this.app.saveLocalStorage(PEN_SEEN_KEY, true);
		} catch {
			// A vault that cannot store this simply asks again next time.
		}
	}

	private penIsDown(): boolean {
		return this.penPointerId !== null;
	}

	private startPan(e: PointerEvent): void {
		this.isPanning = true;
		this.workspaceEl.addClass("is-panning");
		this.panStart = {
			x: e.clientX - this.data.viewTransform.x,
			y: e.clientY - this.data.viewTransform.y
		};
	}

	/**
	 * Two fingers zoom the board wherever they land. Tables, code blocks and
	 * embeds keep a single finger for themselves — to pick a cell, to scroll a
	 * PDF — so a pinch that starts on one of them never reached the board and
	 * did nothing. Watching every touch on the way down, the second finger
	 * takes both away from the object: its gesture is cancelled, and the board
	 * zooms.
	 */
	private pinchOverObjects(e: PointerEvent): void {
		if (e.pointerType !== "touch" || this.penIsDown()) return;
		this.touchesDown.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.touchesDown.size !== 2) return;
		// The ruler and the protractor turn under two fingers: they keep them.
		if ((e.target as Element | null)?.closest?.(".notelens-smart-ruler")) return;
		if (this.rulerEl && [...this.touchesDown.values()].some(at => this.rulerEl?.contains(this.rulerEl.ownerDocument.elementFromPoint(at.x, at.y)))) return;
		e.stopPropagation();
		e.preventDefault();
		const fingers = new Map(this.touchesDown);
		// Whatever the first finger started on an object ends as if it had been
		// interrupted. One the board already follows is ended by the pinch itself
		// (a stroke just begun goes away with it).
		for (const [id, at] of fingers) {
			if (id === e.pointerId || this.pointers.has(id)) continue;
			window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: id, pointerType: "touch", clientX: at.x, clientY: at.y, bubbles: true }));
		}
		this.commitTextEditor();
		this.touchesDown = fingers;
		this.pointers.clear();
		for (const [id, at] of fingers) this.pointers.set(id, at);
		this.startPinch();
	}

	private startPinch(): void {
		this.cancelPenHold();
		if (this.isDrawing) {
			this.isDrawing = false;
			// The second finger means "move the board", not "leave a dot where I
			// happened to touch first": the started stroke goes with the gesture.
			const started = this.currentStroke;
			if (started) this.data.strokes.remove(started);
			this.currentStroke = null;
			this.renderedPoints = 0;
			this.straightening = false;
			this.renderer.endLive();
			this.renderInk();
			this.save();
		}
		if (this.isShaping) {
			this.isShaping = false;
			const shape = this.currentShape;
			this.currentShape = null;
			if (shape) this.data.shapes.remove(shape);
			this.renderInk();
		}
		this.isPanning = false;
		this.workspaceEl.removeClass("is-panning");
		this.isErasing = false;
		this.eraserCursorEl?.removeClass("is-active");

		const pts = [...this.pointers.values()];
		if (pts.length < 2) return;
		const rect = this.workspaceEl.getBoundingClientRect();
		this.pinchStart = {
			d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
			cx: (pts[0].x + pts[1].x) / 2 - rect.left,
			cy: (pts[0].y + pts[1].y) / 2 - rect.top,
			vt: { ...this.data.viewTransform }
		};
	}

	private updatePinch(): void {
		const pts = [...this.pointers.values()];
		const s = this.pinchStart;
		if (!s || pts.length < 2) return;
		const rect = this.workspaceEl.getBoundingClientRect();
		const cx = (pts[0].x + pts[1].x) / 2 - rect.left;
		const cy = (pts[0].y + pts[1].y) / 2 - rect.top;
		const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;

		const vt = this.data.viewTransform;
		const newScale = clamp(s.vt.scale * (d / s.d), MIN_SCALE, MAX_SCALE);
		const r = newScale / s.vt.scale;
		vt.x = cx - (s.cx - s.vt.x) * r;
		vt.y = cy - (s.cy - s.vt.y) * r;
		vt.scale = newScale;

		this.applyStageTransform();
		this.renderer.renderAll(this.pageStrokes, this.pageShapes, vt);
		this.syncToolbar();
	}

	/** Rubs out from where the rubber was to where it is, so a fast sweep skips nothing. */
	private eraseAt(x: number, y: number): void {
		const radius = this.eraserSize / this.data.viewTransform.scale;
		const from = this.lastErasePoint ?? { x, y };
		this.lastErasePoint = { x, y };
		const steps = Math.min(60, Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / Math.max(1, radius * 0.7))));
		let changed = false;
		for (let i = 1; i <= steps; i++) {
			const px = from.x + (x - from.x) * i / steps, py = from.y + (y - from.y) * i / steps;
			if (this.rubAt(px, py, radius)) changed = true;
		}
		if (changed) this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
	}

	private canErase(stroke: Stroke): boolean {
		return this.eraserOnly === "all" || stroke.type === "highlighter";
	}

	private noteErasure(): void {
		if (!this.eraseHistoryPushed) {
			this.history.push();
			this.eraseHistoryPushed = true;
		}
		this.erasedAny = true;
	}

	/**
	 * One dab of the rubber. The precise one takes from every stroke the part the
	 * circle covers and leaves the pieces as strokes of their own; the other takes
	 * each stroke it touches whole. A shape has no pieces to keep, so touching its
	 * line removes it; the empty inside of a frame is not the frame.
	 */
	private rubAt(x: number, y: number, radius: number): boolean {
		let changed = false;
		const next: Stroke[] = [];
		for (const stroke of this.pageStrokes) {
			if (!this.canErase(stroke) || !this.renderer.nearStroke(stroke, x, y, radius)) { next.push(stroke); continue; }
			if (this.eraserMode === "stroke") {
				if (hitTestStrokes([stroke], x, y, radius) < 0) next.push(stroke);
				else changed = true;
				continue;
			}
			const pieces = cutStrokeAround(stroke.points, x, y, radius + stroke.width / 2);
			if (!pieces) { next.push(stroke); continue; }
			changed = true;
			for (const points of pieces) next.push({ ...stroke, id: genId("stroke"), points });
		}
		const shape = this.eraserOnly === "all" ? this.pageShapes.find(item => shapeHit(item, x, y, radius)) : undefined;
		if (!changed && !shape) return false;
		this.noteErasure();
		if (changed) this.data.strokes = [...this.data.strokes.filter(stroke => !this.belongsToActivePage(stroke)), ...next];
		if (shape) this.data.shapes.remove(shape);
		return true;
	}

	/** Before touching: the stroke that would go turns pale, so there are no surprises. */
	private showEraseGhost(at: { x: number; y: number } | null): void {
		const radius = this.eraserSize / this.data.viewTransform.scale;
		const strokes = at && this.eraserMode === "stroke" ? this.pageStrokes.filter(stroke => this.canErase(stroke) && this.renderer.nearStroke(stroke, at.x, at.y, radius)) : [];
		const index = at ? hitTestStrokes(strokes, at.x, at.y, radius) : -1;
		const id = index < 0 ? "" : strokes[index].id;
		if ((this.eraseGhostEl?.getAttribute("data-stroke") ?? "") === id) return;
		this.eraseGhostEl?.remove();
		this.eraseGhostEl = null;
		if (index < 0) return;
		const stroke = strokes[index];
		const svg = createSvg("svg", { cls: ["onenote-lasso", "notelens-erase-ghost"], attr: { "data-stroke": id } });
		const points = stroke.points.length > 1 ? stroke.points : [stroke.points[0], stroke.points[0]];
		svg.createSvg("polyline", { attr: { points: points.map(p => `${p.x},${p.y}`).join(" "), "stroke-width": stroke.width * 1.5 + 2, stroke: this.data.backgroundColor } });
		this.topLayerEl.appendChild(svg);
		this.eraseGhostEl = svg;
	}

	/** Wipes the ink of the page, or only its highlighting; the texts, tables and files stay. */
	eraseAllInk(): void {
		const gone = this.pageStrokes.filter(stroke => this.canErase(stroke));
		if (!gone.length) { new Notice(tr(this.eraserOnly === "all" ? "No hay tinta en esta página." : "No hay subrayado en esta página.")); return; }
		this.history.push();
		const ids = new Set(gone.map(stroke => stroke.id));
		this.data.strokes = this.data.strokes.filter(stroke => !ids.has(stroke.id));
		this.clearSelection();
		this.renderInk();
		this.save();
		new Notice(tr("Página limpia. Ctrl+Z devuelve la tinta."));
	}

	private pointHitsShape(shape: Shape, x: number, y: number, slop: number): boolean {
		const x0 = Math.min(shape.x, shape.x + shape.w) - slop;
		const y0 = Math.min(shape.y, shape.y + shape.h) - slop;
		const x1 = Math.max(shape.x, shape.x + shape.w) + slop;
		const y1 = Math.max(shape.y, shape.y + shape.h) + slop;
		return x >= x0 && x <= x1 && y >= y0 && y <= y1;
	}

	// ------------------------------------------------------------------
	// Selection (rubber band, group move, delete) — OneNote style
	// ------------------------------------------------------------------

	private hasSelection(): boolean {
		return this.selStrokes.size + this.selShapes.size + this.selBadges.size + this.selTexts.size + this.selTables.size + this.selEmbeds.size > 0;
	}

	private positionRubber(a: { x: number; y: number }, b: { x: number; y: number }): void {
		if (!this.rubberEl) return;
		const x = Math.min(a.x, b.x);
		const y = Math.min(a.y, b.y);
		this.rubberEl.style.left = `${x}px`;
		this.rubberEl.style.top = `${y}px`;
		this.rubberEl.style.width = `${Math.abs(b.x - a.x)}px`;
		this.rubberEl.style.height = `${Math.abs(b.y - a.y)}px`;
	}

	/** Lasso: ink is selected when most of its points fall inside the loop; objects when their centre does. */
	private finishLassoSelect(): void {
		const poly = this.lassoPoints;
		this.isSelecting = false;
		this.rubberStart = null;
		this.lassoEl?.remove();
		this.lassoEl = null;
		this.lassoPoints = [];
		this.clearSelection(false);
		const xs = poly.map(p => p.x);
		const ys = poly.map(p => p.y);
		if (poly.length < 3 || Math.max(...xs) - Math.min(...xs) < 4 || Math.max(...ys) - Math.min(...ys) < 4) {
			this.renderSelectionBox();
			return;
		}
		const inside = (x: number, y: number): boolean => {
			let hit = false;
			for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
				const a = poly[i];
				const b = poly[j];
				if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
			}
			return hit;
		};
		for (const s of this.pageStrokes) {
			const within = s.points.filter(p => inside(p.x, p.y)).length;
			if (within > 0 && within >= s.points.length * 0.5) this.selStrokes.add(s.id);
		}
		for (const shape of this.pageShapes) {
			if (inside(shape.x + shape.w / 2, shape.y + shape.h / 2)) this.selShapes.add(shape.id);
		}
		const centreInside = (id: string): boolean => {
			const r = this.elementSceneRect(id);
			return !!r && inside(r.x + r.w / 2, r.y + r.h / 2);
		};
		for (const b of this.pageBadges) if (centreInside(b.id)) this.selBadges.add(b.id);
		for (const t of this.pageTexts) if (centreInside(t.id)) this.selTexts.add(t.id);
		for (const table of this.pageTables) if (centreInside(table.id)) this.selTables.add(table.id);
		for (const em of this.pageEmbeds) if (centreInside(em.id)) this.selEmbeds.add(em.id);
		this.renderSelectionBox();
	}

	private finishRubberSelect(end: { x: number; y: number }): void {
		const start = this.rubberStart;
		this.isSelecting = false;
		this.rubberStart = null;
		this.rubberEl?.remove();
		this.rubberEl = null;
		if (!start) return;

		const x0 = Math.min(start.x, end.x);
		const y0 = Math.min(start.y, end.y);
		const x1 = Math.max(start.x, end.x);
		const y1 = Math.max(start.y, end.y);

		this.clearSelection(false);

		// Tiny drag = click on empty canvas → just clear the selection.
		if (x1 - x0 < 4 && y1 - y0 < 4) {
			this.renderSelectionBox();
			return;
		}

		for (const s of this.pageStrokes) {
			if (s.points.some(p => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1)) {
				this.selStrokes.add(s.id);
			}
		}
		for (const shape of this.pageShapes) {
			if (this.shapeIntersects(shape, x0, y0, x1, y1)) this.selShapes.add(shape.id);
		}
		for (const b of this.pageBadges) {
			if (this.elementIntersects(b.id, x0, y0, x1, y1)) this.selBadges.add(b.id);
		}
		for (const t of this.pageTexts) {
			if (this.elementIntersects(t.id, x0, y0, x1, y1)) this.selTexts.add(t.id);
		}
		for (const table of this.pageTables) {
			if (this.elementIntersects(table.id, x0, y0, x1, y1)) this.selTables.add(table.id);
		}
		for (const em of this.pageEmbeds) {
			if (this.elementIntersects(em.id, x0, y0, x1, y1)) this.selEmbeds.add(em.id);
		}

		this.renderSelectionBox();
	}

	private elementIntersects(id: string, x0: number, y0: number, x1: number, y1: number): boolean {
		const r = this.elementSceneRect(id);
		if (!r) return false;
		return r.x < x1 && r.x + r.w > x0 && r.y < y1 && r.y + r.h > y0;
	}

	private shapeIntersects(shape: Shape, x0: number, y0: number, x1: number, y1: number): boolean {
		const sx0 = Math.min(shape.x, shape.x + shape.w);
		const sy0 = Math.min(shape.y, shape.y + shape.h);
		const sx1 = Math.max(shape.x, shape.x + shape.w);
		const sy1 = Math.max(shape.y, shape.y + shape.h);
		return sx0 < x1 && sx1 > x0 && sy0 < y1 && sy1 > y0;
	}

	/** Scene-space rect of a DOM-layer element, from its live element. */
	private elementSceneRect(id: string): { x: number; y: number; w: number; h: number } | null {
		const el = this.pageElement(id);
		if (!el) return null;
		const badge = this.data.badges.find(item => item.id === id);
		const scale = badge?.scale ?? 1;
		return {
			x: parseFloat(el.style.left) || 0,
			y: parseFloat(el.style.top) || 0,
			w: el.offsetWidth * scale,
			h: el.offsetHeight * scale
		};
	}

	/** The four corners of a shape after its own rotation. */
	private shapeCorners(shape: Shape): { x: number; y: number }[] {
		const corners = [
			{ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y },
			{ x: shape.x + shape.w, y: shape.y + shape.h }, { x: shape.x, y: shape.y + shape.h }
		];
		if (!shape.rotation) return corners;
		const cx = shape.x + shape.w / 2, cy = shape.y + shape.h / 2;
		const rad = shape.rotation * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
		return corners.map(p => ({ x: cx + (p.x - cx) * cos - (p.y - cy) * sin, y: cy + (p.x - cx) * sin + (p.y - cy) * cos }));
	}

	private selectionBounds(): { x: number; y: number; w: number; h: number; contains: (px: number, py: number) => boolean } | null {
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

		for (const s of this.pageStrokes) {
			if (!this.selStrokes.has(s.id)) continue;
			for (const p of s.points) {
				minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
				maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
			}
		}
		for (const shape of this.pageShapes) {
			if (!this.selShapes.has(shape.id)) continue;
			for (const corner of this.shapeCorners(shape)) {
				minX = Math.min(minX, corner.x); minY = Math.min(minY, corner.y);
				maxX = Math.max(maxX, corner.x); maxY = Math.max(maxY, corner.y);
			}
		}
		for (const id of [...this.selBadges, ...this.selTexts, ...this.selTables, ...this.selEmbeds]) {
			const r = this.elementSceneRect(id);
			if (!r) continue;
			// A rotated box takes the bounds of its turned corners, so the frame still wraps it.
			const rotation = this.data.texts.find(t => t.id === id)?.rotation
				?? this.data.tables.find(t => t.id === id)?.rotation
				?? this.data.embeds.find(t => t.id === id)?.rotation ?? 0;
			if (rotation) {
				const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
				const rad = rotation * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
				for (const [px, py] of [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]) {
					const qx = cx + (px - cx) * cos - (py - cy) * sin, qy = cy + (px - cx) * sin + (py - cy) * cos;
					minX = Math.min(minX, qx); minY = Math.min(minY, qy);
					maxX = Math.max(maxX, qx); maxY = Math.max(maxY, qy);
				}
				continue;
			}
			minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
			maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h);
		}

		if (!isFinite(minX)) return null;
		const bounds = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
		return {
			...bounds,
			contains: (px: number, py: number) =>
				px >= bounds.x && px <= bounds.x + bounds.w && py >= bounds.y && py <= bounds.y + bounds.h
		};
	}

	private renderSelectionBox(): void {
		this.selectionBoxEl?.remove();
		this.selectionBoxEl = null;
		for (const layer of this.pageLayers()) layer.querySelectorAll(".notelens-selected").forEach(el => el.removeClass("notelens-selected"));

		const b = this.selectionBounds();
		if (!b) return;

		for (const id of [...this.selBadges, ...this.selTexts, ...this.selTables, ...this.selEmbeds]) {
			this.pageElement(id)?.addClass("notelens-selected");
		}

		const pad = 8;
		// Drawn above the ink like every other handle: a selection you cannot
		// see under the strokes is a selection you cannot work with.
		const box = this.topLayerEl.createDiv({ cls: "onenote-selection-box" });
		box.style.left = `${b.x - pad}px`;
		box.style.top = `${b.y - pad}px`;
		box.style.width = `${b.w + pad * 2}px`;
		box.style.height = `${b.h + pad * 2}px`;
		// Near the top of the pane the docks would cover the action bar and the
		// rotation handle, so both flip underneath the frame.
		const vt = this.data.viewTransform;
		const screenTop = vt.y + (b.y - pad) * vt.scale;
		if (screenTop < (this.workspaceEl.clientWidth > 700 ? 116 : 70)) box.addClass("is-below");
		const resize = box.createDiv({ cls: "notelens-selection-resize" });
		resize.title = tr("Redimensionar selección");
		// Compact action bar above the frame: duplicate and delete, nothing else in the way.
		const bar = box.createDiv({ cls: "notelens-selection-bar" });
		bar.addEventListener("pointerdown", (event) => { event.stopPropagation(); event.preventDefault(); });
		const action = (icon: string, title: string, run: (event: MouseEvent) => void) => {
			const button = bar.createEl("button", { cls: "notelens-selection-action" });
			setIcon(button, icon);
			button.title = tr(title);
			button.addEventListener("click", (event) => { event.stopPropagation(); run(event); });
		};
		if ([...this.selStrokes].length && this.pageStrokes.some(s => this.selStrokes.has(s.id) && s.type !== "highlighter")) {
			action("sigma", "Convertir la tinta en fórmula (LaTeX)", () => this.convertSelectedInkToMath());
			action("type", "Convertir la tinta en texto", () => this.convertSelectedInkToText());
		}
		if (this.pageTexts.some(t => this.selTexts.has(t.id) && t.variant !== "code")) {
			const covered = this.pageTexts.filter(t => this.selTexts.has(t.id)).every(t => t.cover);
			action(covered ? "eye" : "eye-off", covered ? "Destapar" : "Tapar para repasar", () => this.toggleStudyCover());
		}
		action("layout-dashboard", "Alinear, repartir y ordenar", (event) => this.showArrangeMenu(event));
		action("image-down", "Copiar o guardar como imagen", (event) => this.showImageMenu(event));
		action("copy", "Duplicar (Ctrl+D)", () => this.duplicateSelection());
		action("rotate-ccw", "Girar 90° a la izquierda", () => this.rotateSelectionBy(-90));
		action("rotate-cw", "Girar 90° a la derecha", () => this.rotateSelectionBy(90));
		action("x", "Eliminar (Supr)", () => this.deleteSelection());
		resize.addEventListener("pointerdown", (event) => this.startSelectionResize(event));
		// Rotation handle above the frame: drag it around the centre; Shift snaps to 15°.
		const rotate = box.createDiv({ cls: "notelens-selection-rotate" });
		rotate.title = tr("Girar la selección (Shift: pasos de 15°)");
		rotate.addEventListener("pointerdown", (event) => this.startSelectionRotate(event));
		this.selectionBoxEl = box;
		// The bar ends at the frame's right corner; near the left edge of the board it would start outside it.
		const spill = this.workspaceEl.getBoundingClientRect().left + 8 - bar.getBoundingClientRect().left;
		if (spill > 0) bar.style.setProperty("--shift", `${spill / vt.scale}px`);
	}

	/** The selection as separate things to line up. Strokes that touch are one drawing, not many. */
	private selectionPieces(): { box: Box; move: (dx: number, dy: number) => void }[] {
		const pieces: { box: Box; move: (dx: number, dy: number) => void }[] = [];
		const inks = this.pageStrokes.filter(s => this.selStrokes.has(s.id) && s.points.length).map(s => {
			const xs = s.points.map(p => p.x), ys = s.points.map(p => p.y);
			const x = Math.min(...xs), y = Math.min(...ys);
			return { list: [s], x, y, r: Math.max(...xs), b: Math.max(...ys) };
		});
		const near = 26;
		for (let merged = true; merged;) {
			merged = false;
			for (let i = 0; i < inks.length && !merged; i++) for (let j = i + 1; j < inks.length; j++) {
				const a = inks[i], b = inks[j];
				if (a.x - near > b.r || b.x - near > a.r || a.y - near > b.b || b.y - near > a.b) continue;
				inks[i] = { list: [...a.list, ...b.list], x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) };
				inks.splice(j, 1);
				merged = true;
				break;
			}
		}
		for (const ink of inks) pieces.push({
			box: { id: ink.list[0].id, x: ink.x, y: ink.y, w: ink.r - ink.x, h: ink.b - ink.y },
			move: (dx, dy) => { for (const s of ink.list) for (const p of s.points) { p.x += dx; p.y += dy; } }
		});
		for (const shape of this.pageShapes) {
			if (!this.selShapes.has(shape.id)) continue;
			const corners = this.shapeCorners(shape), xs = corners.map(c => c.x), ys = corners.map(c => c.y);
			const x = Math.min(...xs), y = Math.min(...ys);
			pieces.push({ box: { id: shape.id, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }, move: (dx, dy) => { shape.x += dx; shape.y += dy; } });
		}
		const objects = [
			...this.pageBadges.filter(o => this.selBadges.has(o.id)), ...this.pageTexts.filter(o => this.selTexts.has(o.id)),
			...this.pageTables.filter(o => this.selTables.has(o.id)), ...this.pageEmbeds.filter(o => this.selEmbeds.has(o.id))
		];
		for (const object of objects) {
			const rect = this.elementSceneRect(object.id);
			if (rect) pieces.push({ box: { id: object.id, x: rect.x, y: rect.y, w: rect.w, h: rect.h }, move: (dx, dy) => { object.x += dx; object.y += dy; } });
		}
		return pieces;
	}

	arrangeSelection(how: Arrangement): void {
		const pieces = this.selectionPieces();
		const moves = arrange(pieces.map(p => p.box), how).filter(m => Math.abs(m.dx) > 0.01 || Math.abs(m.dy) > 0.01);
		if (!moves.length) return;
		this.history.push();
		for (const move of moves) pieces.find(p => p.box.id === move.id)?.move(move.dx, move.dy);
		this.renderAll();
		this.renderSelectionBox();
		this.save();
	}

	/** In front of, or behind, the others of its kind: ink stays above objects, as on the page. */
	orderSelection(front: boolean): void {
		if (!this.hasSelection()) return;
		this.history.push();
		const reorder = <T extends { id: string }>(list: T[], chosen: Set<string>): T[] => {
			const picked = list.filter(o => chosen.has(o.id)), rest = list.filter(o => !chosen.has(o.id));
			return front ? [...rest, ...picked] : [...picked, ...rest];
		};
		this.data.strokes = reorder(this.data.strokes, this.selStrokes);
		this.data.shapes = reorder(this.data.shapes, this.selShapes);
		this.data.badges = reorder(this.data.badges, this.selBadges);
		this.data.texts = reorder(this.data.texts, this.selTexts);
		this.data.tables = reorder(this.data.tables, this.selTables);
		this.data.embeds = reorder(this.data.embeds, this.selEmbeds);
		this.renderAll();
		this.renderSelectionBox();
		this.save();
	}

	private showArrangeMenu(event: MouseEvent): void {
		const menu = new Menu();
		const many = this.selectionPieces().length;
		const add = (title: string, icon: string, how: Arrangement, needs = 2) =>
			menu.addItem(item => item.setTitle(tr(title)).setIcon(icon).setDisabled(many < needs).onClick(() => this.arrangeSelection(how)));
		add("Alinear a la izquierda", "align-start-vertical", "left");
		add("Centrar en columna", "align-center-vertical", "center");
		add("Alinear a la derecha", "align-end-vertical", "right");
		menu.addSeparator();
		add("Alinear arriba", "align-start-horizontal", "top");
		add("Centrar en fila", "align-center-horizontal", "middle");
		add("Alinear abajo", "align-end-horizontal", "bottom");
		menu.addSeparator();
		add("Repartir a lo ancho", "align-horizontal-space-between", "spread-x", 3);
		add("Repartir a lo alto", "align-vertical-space-between", "spread-y", 3);
		menu.addSeparator();
		menu.addItem(item => item.setTitle(tr("Traer al frente")).setIcon("bring-to-front").onClick(() => this.orderSelection(true)));
		menu.addItem(item => item.setTitle(tr("Enviar al fondo")).setIcon("send-to-back").onClick(() => this.orderSelection(false)));
		menu.showAtMouseEvent(event);
	}

	private showImageMenu(event: MouseEvent): void {
		const menu = new Menu();
		menu.addItem(item => item.setTitle(tr("Copiar como imagen")).setIcon("clipboard-copy").onClick(() => void this.exportImage("copy", true)));
		menu.addItem(item => item.setTitle(tr("Guardar como PNG en la bóveda")).setIcon("image-down").onClick(() => void this.exportImage("save", true)));
		menu.showAtMouseEvent(event);
	}

	/** The page, or only what is selected, as a picture: to the clipboard or to the vault. */
	async exportImage(to: "copy" | "save", onlySelection = false): Promise<void> {
		this.commitTextEditor();
		const chosen = onlySelection && this.hasSelection();
		const bounds = chosen ? this.selectionBounds() : null;
		const doc = this.activePageDocument();
		if (!chosen && !doc.strokes.length && !doc.shapes.length && !doc.texts.length && !doc.tables.length && !doc.embeds.length && !doc.badges.length) {
			new Notice(tr("La página está vacía: no hay nada que exportar."));
			return;
		}
		try {
			// Measured on the board: an object that grew with its content is taller than its data says.
			const inside = bounds ?? getCanvasContentBounds(doc, this.getViewportSceneBounds());
			let { x, y } = inside, right = inside.x + inside.w, bottom = inside.y + inside.h;
			const objects = [...this.pageEmbeds, ...this.pageTables, ...this.pageTexts, ...this.pageBadges].filter(o =>
				!chosen || this.selEmbeds.has(o.id) || this.selTables.has(o.id) || this.selTexts.has(o.id) || this.selBadges.has(o.id));
			for (const object of objects) {
				const rect = this.elementSceneRect(object.id);
				if (rect) { x = Math.min(x, rect.x); y = Math.min(y, rect.y); right = Math.max(right, rect.x + rect.w); bottom = Math.max(bottom, rect.y + rect.h); }
			}
			const pad = 24;
			const corner = this.workspaceEl.getBoundingClientRect(), vt = this.data.viewTransform;
			const elements = objects.map(o => this.pageElement(o.id)).filter((el): el is HTMLElement => !!el);
			const frame = this.selectionBoxEl;
			for (const el of elements) el.removeClass("notelens-selected");
			const blob = await captureScene({
				area: { x: x - pad, y: y - pad, w: right - x + pad * 2, h: bottom - y + pad * 2 },
				paper: this.data.backgroundColor || DEFAULT_BG_COLOR,
				strokes: this.pageStrokes.filter(s => !chosen || this.selStrokes.has(s.id)),
				shapes: this.pageShapes.filter(s => !chosen || this.selShapes.has(s.id)),
				below: elements.filter(el => this.domLayerEl.contains(el)),
				above: elements.filter(el => this.topLayerEl.contains(el)),
				origin: { left: corner.left, top: corner.top, x: vt.x, y: vt.y - this.keyboardLift, scale: vt.scale }
			});
			if (frame) this.renderSelectionBox();
			if (!blob) throw new Error("no image");
			if (to === "copy") {
				const win = windowOf(this.workspaceEl);
				await win.navigator.clipboard.write([new win.ClipboardItem({ "image/png": blob })]);
				new Notice(tr("Imagen copiada. Pégala donde quieras."));
				return;
			}
			const name = `${(this.file?.basename ?? "NoteLens").replace(/[\\/:*?"<>|#^[\]]/g, "-")} ${localStamp()}.png`;
			const saved = await this.app.vault.createBinary(await this.attachmentPath(name), await blob.arrayBuffer());
			new Notice(tr("Imagen guardada: {p0}", { p0: saved.path }));
		} catch (error) {
			console.error("NoteLens: could not export the image", error);
			new Notice(to === "copy" ? tr("No se pudo copiar la imagen. Prueba a guardarla en la bóveda.") : tr("No se pudo guardar la imagen."));
		}
	}

	/** Where the vault keeps attachments, with its folder made if it was missing. */
	private async attachmentPath(name: string): Promise<string> {
		let path = name;
		try {
			path = await this.app.fileManager.getAvailablePathForAttachment(name, this.file?.path ?? "");
		} catch { /* use vault root when no attachment folder is configured */ }
		const parent = path.split("/").slice(0, -1).join("/");
		if (parent && !this.app.vault.getFolderByPath(parent)) await this.app.vault.createFolder(parent).catch(() => { /* folder already exists */ });
		return path;
	}

	private clearSelection(rerender = true): void {
		this.selStrokes.clear();
		this.selShapes.clear();
		this.selBadges.clear();
		this.selTexts.clear();
		this.selTables.clear();
		this.selEmbeds.clear();
		if (rerender) this.renderSelectionBox();
	}

	private startSelectionDrag(e: PointerEvent): void {
		this.history.push();
		let last = this.getSceneCoords(e.clientX, e.clientY);

		const win = windowOf(this.workspaceEl);
		const onMove = (ev: PointerEvent) => {
			const cur = this.getSceneCoords(ev.clientX, ev.clientY);
			const dx = cur.x - last.x;
			const dy = cur.y - last.y;
			last = cur;
			this.moveSelectionBy(dx, dy);
			this.save();
		};
		const onUp = () => {
			win.removeEventListener("pointermove", onMove);
			win.removeEventListener("pointerup", onUp);
			win.removeEventListener("pointercancel", onUp);
			this.save();
		};
		win.addEventListener("pointermove", onMove);
		win.addEventListener("pointerup", onUp);
		win.addEventListener("pointercancel", onUp);
	}

	/** Free rotation: the pointer's angle around the selection centre drives the turn. */
	private startSelectionRotate(event: PointerEvent): void {
		event.stopPropagation();
		event.preventDefault();
		const bounds = this.selectionBounds();
		if (!bounds) return;
		this.history.push();
		const center = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
		const angleAt = (ev: PointerEvent) => {
			const p = this.getSceneCoords(ev.clientX, ev.clientY);
			return Math.atan2(p.y - center.y, p.x - center.x) * 180 / Math.PI;
		};
		const startAngle = angleAt(event);
		let applied = 0;
		const badge = this.topLayerEl.createDiv({ cls: "notelens-rotation-badge" });
		const showBadge = (deg: number) => {
			badge.setText(`${Math.round(((deg % 360) + 360) % 360)}°`);
			badge.style.left = `${center.x}px`;
			badge.style.top = `${bounds.y - 44}px`;
		};
		showBadge(0);
		const win = windowOf(this.workspaceEl);
		const onMove = (ev: PointerEvent) => {
			let target = angleAt(ev) - startAngle;
			if (ev.shiftKey) target = Math.round(target / 15) * 15;
			const delta = target - applied;
			if (Math.abs(delta) < 0.01) return;
			applied = target;
			this.rotateSelectionBy(delta, center, false);
			showBadge(applied);
		};
		const onUp = () => {
			win.removeEventListener("pointermove", onMove, true);
			win.removeEventListener("pointerup", onUp, true);
			badge.remove();
			this.renderAll();
			this.renderSelectionBox();
			this.save();
		};
		win.addEventListener("pointermove", onMove, true);
		win.addEventListener("pointerup", onUp, true);
	}

	/**
	 * Rotates every selected object by `deg` around the selection centre (or a
	 * given pivot). Ink is rotated point by point; shapes, text boxes, tables
	 * and embeds keep a rotation of their own and orbit the pivot.
	 */
	private rotateSelectionBy(deg: number, pivot?: { x: number; y: number }, record = true): void {
		const bounds = this.selectionBounds();
		if (!bounds) return;
		if (record) this.history.push();
		const c = pivot ?? { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
		const rad = deg * Math.PI / 180;
		const cos = Math.cos(rad), sin = Math.sin(rad);
		const spin = (x: number, y: number) => ({ x: c.x + (x - c.x) * cos - (y - c.y) * sin, y: c.y + (x - c.x) * sin + (y - c.y) * cos });
		const norm = (a: number) => { const r = Math.round(a * 100) / 100; return Math.abs(r % 360) < 0.01 ? undefined : r; };

		for (const s of this.pageStrokes) {
			if (!this.selStrokes.has(s.id)) continue;
			for (const p of s.points) { const q = spin(p.x, p.y); p.x = q.x; p.y = q.y; }
		}
		for (const shape of this.pageShapes) {
			if (!this.selShapes.has(shape.id)) continue;
			const centre = spin(shape.x + shape.w / 2, shape.y + shape.h / 2);
			shape.x = centre.x - shape.w / 2;
			shape.y = centre.y - shape.h / 2;
			shape.rotation = norm((shape.rotation ?? 0) + deg);
		}
		const orbit = (obj: { x: number; y: number; rotation?: number }, id: string, turns: boolean) => {
			const el = this.pageElement(id);
			if (!el) return;
			const rect = this.elementSceneRect(id);
			const w = rect?.w ?? 0, h = rect?.h ?? 0;
			const centre = spin(obj.x + w / 2, obj.y + h / 2);
			obj.x = centre.x - w / 2;
			obj.y = centre.y - h / 2;
			el.style.left = `${obj.x}px`;
			el.style.top = `${obj.y}px`;
			if (turns) {
				obj.rotation = norm((obj.rotation ?? 0) + deg);
				el.style.transform = obj.rotation ? `rotate(${obj.rotation}deg)` : "";
			}
		};
		for (const b of this.pageBadges) if (this.selBadges.has(b.id)) orbit(b, b.id, false);
		for (const tb of this.pageTexts) if (this.selTexts.has(tb.id)) orbit(tb, tb.id, true);
		for (const table of this.pageTables) if (this.selTables.has(table.id)) orbit(table, table.id, true);
		for (const em of this.pageEmbeds) if (this.selEmbeds.has(em.id)) orbit(em, em.id, true);

		this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
		if (record) {
			this.renderSelectionBox();
			this.save();
		} else {
			const b = this.selectionBounds();
			if (b && this.selectionBoxEl) {
				const pad = 8;
				this.selectionBoxEl.style.left = `${b.x - pad}px`;
				this.selectionBoxEl.style.top = `${b.y - pad}px`;
				this.selectionBoxEl.style.width = `${b.w + pad * 2}px`;
				this.selectionBoxEl.style.height = `${b.h + pad * 2}px`;
			}
		}
	}

	private moveSelectionBy(dx: number, dy: number): void {
		let strokesMoved = false;

		for (const s of this.pageStrokes) {
			if (!this.selStrokes.has(s.id)) continue;
			for (const p of s.points) { p.x += dx; p.y += dy; }
			strokesMoved = true;
		}
		for (const shape of this.pageShapes) {
			if (!this.selShapes.has(shape.id)) continue;
			shape.x += dx;
			shape.y += dy;
			strokesMoved = true;
		}

		const moveDom = (obj: { x: number; y: number }, id: string) => {
			obj.x += dx;
			obj.y += dy;
			const el = this.pageElement(id);
			if (el) {
				el.style.left = `${obj.x}px`;
				el.style.top = `${obj.y}px`;
			}
		};

		for (const b of this.pageBadges) if (this.selBadges.has(b.id)) moveDom(b, b.id);
		for (const t of this.pageTexts) if (this.selTexts.has(t.id)) moveDom(t, t.id);
		for (const table of this.pageTables) if (this.selTables.has(table.id)) moveDom(table, table.id);
		for (const em of this.pageEmbeds) if (this.selEmbeds.has(em.id)) moveDom(em, em.id);

		if (strokesMoved) {
			this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
		}

		// Keep the selection box glued to its content.
		const b = this.selectionBounds();
		if (b && this.selectionBoxEl) {
			const pad = 8;
			this.selectionBoxEl.style.left = `${b.x - pad}px`;
			this.selectionBoxEl.style.top = `${b.y - pad}px`;
			this.selectionBoxEl.style.width = `${b.w + pad * 2}px`;
			this.selectionBoxEl.style.height = `${b.h + pad * 2}px`;
		}
	}

	/** Scales every selected object from the top-left selection corner. */
	private startSelectionResize(event: PointerEvent): void {
		event.stopPropagation();
		event.preventDefault();
		const bounds = this.selectionBounds();
		if (!bounds) return;
		this.history.push();
		const snapshot = this.captureSelectionResizeSnapshot(bounds);
		const baseW = Math.max(bounds.w, 12);
		const baseH = Math.max(bounds.h, 12);
		const win = windowOf(this.workspaceEl);
		const onMove = (move: PointerEvent) => {
			const point = this.getSceneCoords(move.clientX, move.clientY);
			const sx = Math.max(0.08, (point.x - bounds.x) / baseW);
			const sy = Math.max(0.08, (point.y - bounds.y) / baseH);
			this.applySelectionScale(snapshot, sx, sy);
			this.save();
		};
		const onUp = () => {
			win.removeEventListener("pointermove", onMove);
			win.removeEventListener("pointerup", onUp);
			win.removeEventListener("pointercancel", onUp);
			this.renderAll();
			this.renderSelectionBox();
			this.save();
		};
		win.addEventListener("pointermove", onMove);
		win.addEventListener("pointerup", onUp);
		win.addEventListener("pointercancel", onUp);
	}

	private captureSelectionResizeSnapshot(bounds: { x: number; y: number; w: number; h: number }): SelectionResizeSnapshot {
		const texts = new Map<string, { x: number; y: number; w: number; h: number }>();
		for (const text of this.pageTexts) {
			if (!this.selTexts.has(text.id)) continue;
			const rect = this.elementSceneRect(text.id);
			texts.set(text.id, { x: text.x, y: text.y, w: text.w ?? rect?.w ?? 260, h: text.h ?? rect?.h ?? 48 });
		}
		return {
			bounds: { x: bounds.x, y: bounds.y, w: Math.max(bounds.w, 12), h: Math.max(bounds.h, 12) },
			strokes: new Map(this.pageStrokes.filter(item => this.selStrokes.has(item.id)).map(item => [item.id, {
				points: item.points.map(point => ({ x: point.x, y: point.y })), width: item.width
			}])),
			shapes: new Map(this.pageShapes.filter(item => this.selShapes.has(item.id)).map(item => [item.id, {
				x: item.x, y: item.y, w: item.w, h: item.h, width: item.width
			}])),
			badges: new Map(this.pageBadges.filter(item => this.selBadges.has(item.id)).map(item => [item.id, {
				x: item.x, y: item.y, scale: item.scale ?? 1
			}])),
			texts,
			tables: new Map(this.pageTables.filter(item => this.selTables.has(item.id)).map(item => [item.id, {
				x: item.x, y: item.y, w: item.w, h: item.h
			}])),
			embeds: new Map(this.pageEmbeds.filter(item => this.selEmbeds.has(item.id)).map(item => [item.id, {
				x: item.x, y: item.y, w: item.w, h: item.h
			}]))
		};
	}

	private applySelectionScale(snapshot: SelectionResizeSnapshot, sx: number, sy: number): void {
		const { x, y } = snapshot.bounds;
		const mapX = (value: number) => x + (value - x) * sx;
		const mapY = (value: number) => y + (value - y) * sy;
		const lineScale = Math.sqrt(sx * sy);
		for (const stroke of this.pageStrokes) {
			const original = snapshot.strokes.get(stroke.id);
			if (!original) continue;
			for (let index = 0; index < stroke.points.length; index++) {
				stroke.points[index].x = mapX(original.points[index].x);
				stroke.points[index].y = mapY(original.points[index].y);
			}
			stroke.width = clamp(original.width * lineScale, 0.5, 48);
		}
		for (const shape of this.pageShapes) {
			const original = snapshot.shapes.get(shape.id);
			if (!original) continue;
			shape.x = mapX(original.x); shape.y = mapY(original.y);
			shape.w = original.w * sx; shape.h = original.h * sy;
			shape.width = clamp(original.width * lineScale, 0.5, 48);
		}
		for (const badge of this.pageBadges) {
			const original = snapshot.badges.get(badge.id);
			if (!original) continue;
			badge.x = mapX(original.x); badge.y = mapY(original.y);
			badge.scale = clamp(original.scale * lineScale, 0.5, 3);
		}
		for (const text of this.pageTexts) {
			const original = snapshot.texts.get(text.id);
			if (!original) continue;
			text.x = mapX(original.x); text.y = mapY(original.y);
			text.w = clamp(original.w * sx, text.stickyColor ? 180 : 120, 1800);
			text.h = clamp(original.h * sy, text.stickyColor ? 100 : 34, 1800);
		}
		for (const table of this.pageTables) {
			const original = snapshot.tables.get(table.id);
			if (!original) continue;
			table.x = mapX(original.x); table.y = mapY(original.y);
			table.w = clamp(original.w * sx, 160, 2200); table.h = clamp(original.h * sy, 96, 1800);
		}
		for (const embed of this.pageEmbeds) {
			const original = snapshot.embeds.get(embed.id);
			if (!original) continue;
			embed.x = mapX(original.x); embed.y = mapY(original.y);
			embed.w = clamp(original.w * sx, 80, 2400);
			embed.h = original.h > 0 ? clamp(original.h * sy, 80, 1800) : 0;
		}
		this.syncSelectedGeometry();
		this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
		this.renderSelectionBox();
	}

	private syncSelectedGeometry(): void {
		for (const badge of this.pageBadges) {
			if (!this.selBadges.has(badge.id)) continue;
			const el = this.pageElement(badge.id);
			if (el) {
				el.style.left = `${badge.x}px`; el.style.top = `${badge.y}px`;
				el.style.transform = `scale(${badge.scale ?? 1})`;
			}
		}
		for (const text of this.pageTexts) {
			if (!this.selTexts.has(text.id)) continue;
			const el = this.pageElement(text.id);
			if (el) { el.style.left = `${text.x}px`; el.style.top = `${text.y}px`; this.applyTextStyles(el, text); }
		}
		for (const table of this.pageTables) {
			if (!this.selTables.has(table.id)) continue;
			const el = this.pageElement(table.id);
			if (el) { el.style.left = `${table.x}px`; el.style.top = `${table.y}px`; el.style.width = `${table.w}px`; el.style.height = `${table.h}px`; }
		}
		for (const embed of this.pageEmbeds) {
			if (!this.selEmbeds.has(embed.id)) continue;
			const el = this.pageElement(embed.id);
			if (el) {
				el.style.left = `${embed.x}px`; el.style.top = `${embed.y}px`; el.style.width = `${embed.w}px`;
				if (embed.h > 0) el.style.height = `${embed.h}px`;
			}
		}
	}

	// ------------------------------------------------------------------
	// Search across text boxes, tables and tags
	// ------------------------------------------------------------------

	private openSearch(): void {
		if (this.searchEl) {
			(this.searchEl.querySelector<HTMLInputElement>("input"))?.focus();
			return;
		}
		const bar = this.workspaceEl.createDiv({ cls: "notelens-search" });
		for (const type of ["pointerdown", "pointerup", "dblclick"]) bar.addEventListener(type, (e) => e.stopPropagation());
		bar.addEventListener("keydown", (e) => e.stopPropagation());
		setIcon(bar.createSpan({ cls: "notelens-search-icon" }), "search");
		const input = bar.createEl("input", { cls: "notelens-search-input" });
		input.type = "text";
		input.placeholder = tr("Buscar en la pizarra…");
		const count = bar.createSpan({ cls: "notelens-search-count", text: "" });
		const prev = bar.createEl("button", { cls: "notelens-nav-btn" });
		setIcon(prev, "chevron-up");
		prev.title = tr("Anterior (Shift+Enter)");
		const next = bar.createEl("button", { cls: "notelens-nav-btn" });
		setIcon(next, "chevron-down");
		next.title = tr("Siguiente (Enter)");
		const closeBtn = bar.createEl("button", { cls: "notelens-nav-btn" });
		setIcon(closeBtn, "x");
		closeBtn.title = tr("Cerrar (Esc)");
		this.searchEl = bar;

		const run = () => {
			this.searchHits = this.findMatches(input.value);
			this.searchIndex = this.searchHits.length ? 0 : -1;
			this.showSearchHit(count);
		};
		this.rerunSearch = () => {
			// Keep the hit being looked at when new results arrive from the ink.
			const current = this.searchHits[this.searchIndex]?.id;
			this.searchHits = this.findMatches(input.value);
			const at = this.searchHits.findIndex(h => h.id === current);
			this.searchIndex = at >= 0 ? at : this.searchHits.length ? 0 : -1;
			this.showSearchHit(count);
		};
		this.indexPageInk();
		const step = (delta: number) => {
			if (!this.searchHits.length) return;
			this.searchIndex = (this.searchIndex + delta + this.searchHits.length) % this.searchHits.length;
			this.showSearchHit(count);
		};
		input.addEventListener("input", run);
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
			else if (e.key === "Escape") { e.preventDefault(); this.closeSearch(); }
		});
		prev.onclick = () => step(-1);
		next.onclick = () => step(1);
		closeBtn.onclick = () => this.closeSearch();
		input.focus();
	}

	private closeSearch(): void {
		this.searchEl?.remove();
		this.searchEl = null;
		this.rerunSearch = null;
		this.topLayerEl.querySelectorAll(".notelens-ink-hit").forEach(el => el.remove());
		this.searchHits = [];
		this.searchIndex = -1;
		for (const layer of this.pageLayers()) layer.querySelectorAll(".notelens-search-hit").forEach(el => el.removeClass("notelens-search-hit", "notelens-search-current"));
	}

	private findMatches(query: string): { id: string; x: number; y: number; box?: { x: number; y: number; w: number; h: number } }[] {
		const q = query.trim().toLowerCase();
		if (!q) return [];
		const folded = foldForSearch(q);
		const hits: typeof this.searchHits = [];
		for (const t of this.pageTexts) {
			// Accents and case do not count: "energia" finds "Energía".
			if (t.text.toLowerCase().includes(q) || (folded && foldForSearch(t.text).includes(folded))) hits.push({ id: t.id, x: t.x + (t.w ?? 200) / 2, y: t.y + (t.h ?? 40) / 2 });
		}
		for (const table of this.pageTables) {
			if (table.cells.some(row => row.some(cell => cell.toLowerCase().includes(q)))) hits.push({ id: table.id, x: table.x + table.w / 2, y: table.y + table.h / 2 });
		}
		for (const b of this.pageBadges) {
			if (b.label.toLowerCase().includes(q) || (b.tooltip ?? "").toLowerCase().includes(q)) hits.push({ id: b.id, x: b.x, y: b.y });
		}
		for (const em of this.pageEmbeds) {
			if (em.src.toLowerCase().includes(q)) hits.push({ id: em.id, x: em.x + em.w / 2, y: em.y + em.h / 2 });
		}
		// Handwriting, in reading order: top to bottom, then left to right.
		const ink = inkRuns(this.pageStrokes)
			.filter(run => { const text = this.inkReadings.get(run.key); return !!text && inkTextMatches(text, q); })
			.sort((a, b) => Math.abs(a.box.y - b.box.y) > Math.min(a.box.h, b.box.h) * 0.5 ? a.box.y - b.box.y : a.box.x - b.box.x);
		for (const run of ink) hits.push({ id: `ink:${run.key}`, x: run.box.x + run.box.w / 2, y: run.box.y + run.box.h / 2, box: run.box });
		return hits;
	}

	/**
	 * Reads the page's handwriting for search, a few lines at a time so the
	 * board stays responsive, and only the lines not read before. When it is
	 * done the open search is run again with the ink included.
	 */
	private indexPageInk(): void {
		if (this.inkIndexing) return;
		const pending = inkRuns(this.pageStrokes).filter(run => !this.inkReadings.has(run.key));
		if (!pending.length) return;
		this.inkIndexing = true;
		const byId = new Map(this.pageStrokes.map(s => [s.id, s]));
		const vocabulary = this.vaultVocabulary();
		const step = () => {
			const started = performance.now();
			while (pending.length && performance.now() - started < 12) {
				const run = pending.shift()!;
				const strokes = run.ids.map(id => byId.get(id)).filter((s): s is Stroke => !!s)
					.map(s => ({ width: s.width, points: s.points.map(p => ({ x: p.x, y: p.y })) }));
				try {
					this.inkReadings.set(run.key, recognizeInkText(strokes, vocabulary).text);
				} catch {
					this.inkReadings.set(run.key, "");
				}
			}
			if (pending.length && this.searchEl) { window.setTimeout(step, 0); return; }
			this.inkIndexing = false;
			this.rerunSearch?.();
		};
		window.setTimeout(step, 0);
	}

	private showSearchHit(count: HTMLElement): void {
		for (const layer of this.pageLayers()) layer.querySelectorAll(".notelens-search-hit").forEach(el => el.removeClass("notelens-search-hit", "notelens-search-current"));
		const total = this.searchHits.length;
		count.setText(total ? `${this.searchIndex + 1}/${total}` : (this.searchEl?.querySelector<HTMLInputElement>("input"))?.value ? "0" : "");
		// Handwriting has no element of its own: a frame is drawn around the line.
		this.topLayerEl.querySelectorAll(".notelens-ink-hit").forEach(el => el.remove());
		for (const hit of this.searchHits) {
			if (!hit.box) continue;
			const frame = this.topLayerEl.createDiv({ cls: "notelens-ink-hit" });
			frame.dataset.id = hit.id;
			frame.style.left = `${hit.box.x - 6}px`;
			frame.style.top = `${hit.box.y - 6}px`;
			frame.style.width = `${hit.box.w + 12}px`;
			frame.style.height = `${hit.box.h + 12}px`;
		}
		for (const hit of this.searchHits) {
			this.pageElement(hit.id)?.addClass("notelens-search-hit");
		}
		const current = this.searchHits[this.searchIndex];
		if (!current) return;
		this.pageElement(current.id)?.addClass("notelens-search-current");
		this.panToScene(current.x, current.y, Math.max(this.data.viewTransform.scale, 0.8));
	}

	// ------------------------------------------------------------------
	// Clipboard: Ctrl+C / Ctrl+X / Ctrl+V for board objects
	// ------------------------------------------------------------------

	/** Where a paste lands: under the pointer when it is over the board, else the viewport centre (stepping for repeats). */
	private pasteTarget(w: number, h: number): { x: number; y: number } {
		const p = this.lastPointerClient;
		const r = this.workspaceEl.getBoundingClientRect();
		if (p && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom) {
			const el = this.workspaceEl.ownerDocument.elementFromPoint(p.x, p.y) as HTMLElement | null;
			if (el && (this.workspaceEl.contains(el)) && !el.closest(".onenote-ribbon-dock, .notelens-insert-dock, .notelens-document-dock, .onenote-quick-tags, .notelens-pen-panel, .notelens-calculator, .notelens-translator, .notelens-recorder, .notelens-navigator, .notelens-shortcuts, .notelens-tag-summary, .notelens-minimap, .notelens-settings-panel, .notelens-bookmarks-dock, .notelens-pages-dock")) {
				const s = this.getSceneCoords(p.x, p.y);
				return { x: s.x - w / 2, y: s.y - h / 2 };
			}
		}
		const c = this.getViewportCenterScene();
		const step = (this.pasteCount % 6) * 24;
		return { x: c.x - w / 2 + step, y: c.y - h / 2 + step };
	}

	private copySelection(cut: boolean): void {
		const payload: ClipboardPayload = {
			notelens: 1,
			strokes: this.data.strokes.filter(s => this.selStrokes.has(s.id)),
			shapes: this.data.shapes.filter(s => this.selShapes.has(s.id)),
			badges: this.data.badges.filter(b => this.selBadges.has(b.id)),
			texts: this.data.texts.filter(t => this.selTexts.has(t.id)),
			tables: this.data.tables.filter(t => this.selTables.has(t.id)),
			embeds: this.data.embeds.filter(em => this.selEmbeds.has(em.id))
		};
		const count = payload.strokes.length + payload.shapes.length + payload.badges.length + payload.texts.length + payload.tables.length + payload.embeds.length;
		if (!count) return;
		const copy = JSON.parse(JSON.stringify(payload)) as ClipboardPayload;
		this.clipboardPayload = copy;
		this.pasteCount = 0;
		void navigator.clipboard?.writeText(CLIP_PREFIX + JSON.stringify(copy)).catch(() => { /* memory copy still works */ });
		new Notice(tr("{p0}: {p1} {p2}. Ctrl+V pega donde esté el ratón.", { p0: cut ? "Cortado" : "Copiado", p1: count, p2: count === 1 ? "objeto" : "objetos" }));
		if (cut) this.deleteSelection();
	}

	private pasteObjects(payload: ClipboardPayload): void {
		const items = [...payload.strokes.flatMap(s => s.points), ...payload.shapes, ...payload.badges, ...payload.texts, ...payload.tables, ...payload.embeds];
		if (!items.length) return;
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		const expand = (x: number, y: number, w = 0, h = 0) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x + w); maxY = Math.max(maxY, y + h); };
		for (const p of payload.strokes.flatMap(s => s.points)) expand(p.x, p.y);
		for (const s of payload.shapes) expand(Math.min(s.x, s.x + s.w), Math.min(s.y, s.y + s.h), Math.abs(s.w), Math.abs(s.h));
		for (const b of payload.badges) expand(b.x, b.y, 120, 30);
		for (const t of payload.texts) expand(t.x, t.y, t.w ?? 200, t.h ?? 40);
		for (const t of payload.tables) expand(t.x, t.y, t.w, t.h);
		for (const em of payload.embeds) expand(em.x, em.y, em.w, em.h || 100);
		const w = maxX - minX, h = maxY - minY;
		const target = this.pasteTarget(w, h);
		const dx = target.x - minX, dy = target.y - minY;
		this.pasteCount++;

		this.history.push();
		this.commitTextEditor();
		this.clearSelection(false);
		const remap = <T extends { id: string; pageId?: string; x?: number; y?: number }>(item: T, prefix: string): T => {
			const copy = JSON.parse(JSON.stringify(item)) as T;
			copy.id = genId(prefix);
			copy.pageId = this.data.activePageId;
			if (typeof copy.x === "number") copy.x += dx;
			if (typeof copy.y === "number") copy.y += dy;
			return copy;
		};
		for (const s of payload.strokes) { const c = remap(s, "stroke"); c.points = c.points.map(p => ({ ...p, x: p.x + dx, y: p.y + dy })); this.data.strokes.push(c); this.selStrokes.add(c.id); }
		for (const s of payload.shapes) { const c = remap(s, "shape"); this.data.shapes.push(c); this.selShapes.add(c.id); }
		for (const b of payload.badges) { const c = remap(b, "badge"); this.data.badges.push(c); this.selBadges.add(c.id); }
		for (const t of payload.texts) { const c = remap(t, "text"); this.data.texts.push(c); this.selTexts.add(c.id); }
		for (const t of payload.tables) { const c = remap(t, "table"); this.data.tables.push(c); this.selTables.add(c.id); }
		for (const em of payload.embeds) { const c = remap(em, "embed"); this.data.embeds.push(c); this.selEmbeds.add(c.id); }
		this.renderAll();
		this.renderSelectionBox();
		this.save();
	}

	private selectAll(): void {
		this.commitTextEditor();
		if (this.currentTool !== "select") this.setTool("select");
		this.clearSelection(false);
		for (const s of this.pageStrokes) this.selStrokes.add(s.id);
		for (const s of this.pageShapes) this.selShapes.add(s.id);
		for (const b of this.pageBadges) this.selBadges.add(b.id);
		for (const t of this.pageTexts) this.selTexts.add(t.id);
		for (const t of this.pageTables) this.selTables.add(t.id);
		for (const em of this.pageEmbeds) this.selEmbeds.add(em.id);
		this.renderSelectionBox();
	}

	/** Ctrl+D: clones the selection slightly offset and selects the copies. */
	private duplicateSelection(): void {
		if (!this.hasSelection()) return;
		this.history.push();
		const offset = 24;
		const clone = <T extends { id: string; x?: number; y?: number }>(item: T, prefix: string): T => {
			const copy = JSON.parse(JSON.stringify(item)) as T;
			copy.id = genId(prefix);
			if (typeof copy.x === "number") copy.x += offset;
			if (typeof copy.y === "number") copy.y += offset;
			return copy;
		};
		const newStrokes = this.data.strokes.filter(s => this.selStrokes.has(s.id)).map(s => {
			const copy = clone(s, "stroke");
			copy.points = copy.points.map(p => ({ ...p, x: p.x + offset, y: p.y + offset }));
			return copy;
		});
		const newShapes = this.data.shapes.filter(s => this.selShapes.has(s.id)).map(s => clone(s, "shape"));
		const newBadges = this.data.badges.filter(b => this.selBadges.has(b.id)).map(b => clone(b, "badge"));
		const newTexts = this.data.texts.filter(t => this.selTexts.has(t.id)).map(t => clone(t, "text"));
		const newTables = this.data.tables.filter(t => this.selTables.has(t.id)).map(t => clone(t, "table"));
		this.data.strokes.push(...newStrokes);
		this.data.shapes.push(...newShapes);
		this.data.badges.push(...newBadges);
		this.data.texts.push(...newTexts);
		this.data.tables.push(...newTables);
		this.clearSelection(false);
		for (const s of newStrokes) this.selStrokes.add(s.id);
		for (const s of newShapes) this.selShapes.add(s.id);
		for (const b of newBadges) this.selBadges.add(b.id);
		for (const t of newTexts) this.selTexts.add(t.id);
		for (const t of newTables) this.selTables.add(t.id);
		this.renderAll();
		this.renderSelectionBox();
		this.save();
	}

	private deleteSelection(): void {
		if (!this.hasSelection()) return;
		this.history.push();
		this.data.strokes = this.data.strokes.filter(s => !this.selStrokes.has(s.id));
		this.data.shapes = this.data.shapes.filter(s => !this.selShapes.has(s.id));
		this.data.badges = this.data.badges.filter(b => !this.selBadges.has(b.id));
		this.data.texts = this.data.texts.filter(t => !this.selTexts.has(t.id));
		this.data.tables = this.data.tables.filter(table => !this.selTables.has(table.id));
		this.data.embeds = this.data.embeds.filter(em => !this.selEmbeds.has(em.id));
		this.clearSelection(false);
		this.renderAll();
		this.save();
	}

	// ------------------------------------------------------------------
	// ToolbarHost
	// ------------------------------------------------------------------

	setTool(tool: ToolId): void {
		const previousTool = this.currentTool;
		if (tool === "eraser" && previousTool !== "eraser") this.toolBeforeEraser = previousTool === "highlighter" ? "highlighter" : "pen";
		if (tool !== "eraser") this.showEraseGhost(null);
		this.currentTool = tool;
		this.activeBadgeTag = null;
		this.syncToolCursor();
		if (tool !== "text") this.hideTextPlacementHint();
		if (tool !== "place_badge") {
			this.workspaceEl.removeAttribute("data-badge-tag");
			panelHooks(this.workspaceEl).__clearActiveTag?.();
		}
		// Keep selected figures available to the shape panel for post-draw edits,
		// and keep the selection when the same tool is chosen again.
		const sameTool = tool === previousTool;
		if (tool !== "select" && !sameTool && !(tool === "shape" && this.selShapes.size > 0)) this.clearSelection();
		if (tool !== "pen" && tool !== "highlighter") {
			panelHooks(this.workspaceEl).__closePenPanel?.();
		}
		this.syncToolbar();
	}

	private syncToolbar(): void {
		panelHooks(this.workspaceEl).__refreshToolbar?.();
		panelHooks(this.workspaceEl).__refreshNavigation?.();
		panelHooks(this.workspaceEl).__refreshPaperSettings?.();
	}

	private syncToolCursor(): void {
		if (!this.workspaceEl) return;
		this.workspaceEl.setAttr("data-tool", this.currentTool);
		// The hand joins the ink tools here: dragging must move the board even
		// when the pen lands on a note, a table or a PDF.
		this.workspaceEl.setAttr("data-pass-ink", ["hand", "pen", "highlighter", "eraser", "shape"].includes(this.currentTool) ? "true" : "false");
		if (this.currentTool !== "text") this.hideTextPlacementHint();
		if (this.currentTool !== "eraser") this.hideEraserCursor();
		if (this.currentTool !== "pen" && this.currentTool !== "highlighter") this.hideInkCursor();
	}

	/** The inks laid out on the tray. The first of the pens is null: the one that follows the paper. */
	getTrayInks(): (string | null)[] {
		return this.currentTool === "highlighter" ? this.plugin.settings.trayHighlights : [null, ...this.plugin.settings.trayInks];
	}

	useTrayInk(index: number): void {
		const hex = this.getTrayInks()[index];
		if (this.currentTool === "highlighter") { if (hex) this.setHighlighterColor(hex); return; }
		if (this.currentTool === "text") {
			if (hex) this.setTextColor(hex);
			else { this.textColorChosen = false; this.applyContrastDefaults(); }
			return;
		}
		if (!["pen", "shape"].includes(this.currentTool)) this.setTool("pen");
		if (hex) { this.trayInkSlot = index; this.setPenColor(hex); return; }
		this.penColorChosen = false;
		this.applyContrastDefaults();
	}

	/** Which tray ink is in the pen, or -1 when it is one that is not on the tray. */
	activeTrayInk(): number {
		const same = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase();
		if (this.currentTool === "highlighter") return this.getTrayInks().findIndex(hex => same(hex, this.highlighterColorHex));
		if (this.currentTool === "text") return this.textColorChosen ? this.getTrayInks().findIndex(hex => same(hex, this.textColor)) : 0;
		return this.penColorChosen ? this.getTrayInks().findIndex(hex => same(hex, this.penColorHex)) : 0;
	}

	/** A colour chosen in the panel takes the place on the tray of the last one used, so it stays at hand. */
	private keepInkAtHand(hex: string, marker: boolean): void {
		const inks = marker ? this.plugin.settings.trayHighlights : this.plugin.settings.trayInks;
		if (inks.some(ink => ink.toLowerCase() === hex.toLowerCase())) return;
		const slot = marker ? inks.length - 1 : clamp(this.trayInkSlot - 1, 0, inks.length - 1);
		inks[slot] = hex.toLowerCase();
		void this.plugin.saveSettings();
	}

	setPenColor(hex: string): void {
		this.penColorChosen = true;
		this.keepInkAtHand(hex, false);
		this.penColorHex = hex;
		this.updateDerivedColors();
		// Recent colors (most recent first, unique, max 6)
		this.recentColors = [hex, ...this.recentColors.filter(c => c.toLowerCase() !== hex.toLowerCase())].slice(0, 6);
		// OneNote behavior: with ink selected, the new color applies to it.
		this.applyToSelectedStrokes(s => { if (s.type === "pen") s.color = this.derivedColorFor("pen"); });
		if (this.currentTool === "shape") this.applyToSelectedShapes(shape => { shape.color = this.derivedColorFor("pen"); });
		this.syncToolbar();
	}

	setHighlighterColor(hex: string): void {
		this.highlighterColorHex = hex;
		this.keepInkAtHand(hex, true);
		this.updateDerivedColors();
		this.recentColors = [hex, ...this.recentColors.filter(c => c.toLowerCase() !== hex.toLowerCase())].slice(0, 6);
		this.applyToSelectedStrokes(s => { if (s.type === "highlighter") s.color = this.derivedColorFor("highlighter"); });
		this.syncToolbar();
	}

	/** Switches the pen nib; selected pen strokes adopt it too, like a colour change. */
	setPenStyle(style: PenStyle): void {
		this.penStyle = style;
		if (this.currentTool !== "pen") this.setTool("pen");
		this.applyToSelectedStrokes(s => { if (s.type === "pen") s.style = style; });
		this.plugin.settings.penStyle = style;
		void this.plugin.saveSettings();
		this.syncToolbar();
	}

	setStrokeWidth(w: number): void {
		if (this.currentTool === "highlighter") {
			this.highlighterWidth = clamp(w, 8, 42);
			this.applyToSelectedStrokes(s => { if (s.type === "highlighter") s.width = this.highlighterWidth; });
		} else {
			this.strokeWidth = clamp(w, 1, 24);
			this.applyToSelectedStrokes(s => { if (s.type === "pen") s.width = this.strokeWidth; });
			if (this.currentTool === "shape") this.applyToSelectedShapes(shape => { shape.width = this.strokeWidth; });
		}
		this.rememberTools();
		this.syncToolbar();
	}

	setStrokeIntensity(v: number): void {
		if (this.currentTool === "highlighter") {
			this.highlighterIntensity = clamp(v, 0.1, 0.9);
		} else {
			this.strokeIntensity = clamp(v, 0.05, 1);
		}
		this.updateDerivedColors();
		this.rememberTools();
		this.applyToSelectedStrokes(s => { s.color = setColorAlpha(s.color, this.intensityAlphaFor(s.type)); });
		this.syncToolbar();
	}

	/** The tools are picked up again as they were left: size, nib and rubber. */
	private rememberTools(): void {
		const s = this.plugin.settings;
		Object.assign(s, {
			penWidth: this.strokeWidth, highlighterWidth: this.highlighterWidth, highlighterOpacity: this.highlighterIntensity,
			textSize: this.textSize, defaultTextFont: this.textFont,
			eraserSize: this.eraserSize, eraserMode: this.eraserMode, eraserOnly: this.eraserOnly, eraserReturns: this.eraserReturns
		});
		const win = windowOf(this.workspaceEl);
		if (this.rememberTimer !== null) win.clearTimeout(this.rememberTimer);
		this.rememberTimer = win.setTimeout(() => { this.rememberTimer = null; void this.plugin.saveSettings(); }, 500);
	}

	setEraserOnly(only: "all" | "highlighter"): void { this.eraserOnly = only; this.rememberTools(); this.syncToolbar(); }
	setEraserReturns(on: boolean): void { this.eraserReturns = on; this.rememberTools(); this.syncToolbar(); }

	setEraserSize(v: number): void {
		this.eraserSize = Math.round(clamp(v, 4, 48));
		this.rememberTools();
		this.syncEraserCursorSize();
		this.syncToolbar();
	}

	setEraserMode(mode: EraserMode): void {
		this.eraserMode = mode;
		this.rememberTools();
		this.syncEraserCursorSize();
		this.syncToolbar();
	}

	setSelectionMode(mode: SelectionMode): void {
		this.selectionMode = mode;
		if (this.currentTool !== "select") this.setTool("select");
		this.workspaceEl.setAttr("data-selection-mode", mode);
		this.syncToolbar();
	}

	/** Zooms out or in so every object on the board is visible at once. */
	fitToContent(): void {
		const rect = this.workspaceEl.getBoundingClientRect();
		const bounds = getCanvasContentBounds(this.activePageDocument(), { x: 0, y: 0, w: 0, h: 0 });
		if (!(bounds.w > 0) || !(bounds.h > 0)) { this.resetView(); return; }
		const pad = 80;
		const scale = clamp(Math.min(rect.width / (bounds.w + pad * 2), rect.height / (bounds.h + pad * 2)), MIN_SCALE, MAX_SCALE);
		this.panToScene(bounds.x + bounds.w / 2, bounds.y + bounds.h / 2, scale);
	}

	setTextSize(v: number): void {
		this.textSize = clamp(v, 10, 72);
		this.rememberTools();
		this.applyToSelectedTexts(t => { t.fontSize = this.textSize; });
		this.syncToolbar();
	}

	setTextColor(hex: string): void {
		this.textColorChosen = true;
		this.textColor = hex;
		this.applyToSelectedTexts(t => { t.color = hex; });
		this.syncToolbar();
	}

	setTextFont(font: CanvasFont): void {
		this.textFont = font;
		this.rememberTools();
		this.applyToSelectedTexts(t => { t.fontFamily = font; });
		this.syncToolbar();
	}

	setShapeKind(kind: ShapeKind): void {
		this.shapeKind = kind;
		this.syncToolbar();
	}

	setShapeFillColor(hex: string): void {
		this.shapeFillColor = hex;
		this.shapeFillEnabled = true;
		this.applyToSelectedShapes(shape => {
			if (!this.isFillableShape(shape.kind)) return;
			shape.fill = hex;
			shape.fillOpacity = this.shapeFillOpacity;
		});
		this.syncToolbar();
	}

	setShapeFillOpacity(opacity: number): void {
		this.shapeFillOpacity = clamp(opacity, 0, 1);
		this.shapeFillEnabled = true;
		this.applyToSelectedShapes(shape => {
			if (!this.isFillableShape(shape.kind)) return;
			shape.fill = this.shapeFillColor;
			shape.fillOpacity = this.shapeFillOpacity;
		});
		this.syncToolbar();
	}

	setShapeFillEnabled(enabled: boolean): void {
		this.shapeFillEnabled = enabled;
		this.applyToSelectedShapes(shape => {
			if (!this.isFillableShape(shape.kind)) return;
			shape.fill = enabled ? this.shapeFillColor : undefined;
			shape.fillOpacity = enabled ? this.shapeFillOpacity : 0;
		});
		this.syncToolbar();
	}

	private intensityAlphaFor(type: "pen" | "highlighter"): number {
		return type === "highlighter" ? this.highlighterIntensity : this.strokeIntensity;
	}

	private derivedColorFor(type: "pen" | "highlighter"): string {
		return type === "highlighter"
			? hexToRgba(this.highlighterColorHex, this.highlighterIntensity)
			: this.strokeIntensity >= 0.999 ? this.penColorHex : hexToRgba(this.penColorHex, this.strokeIntensity);
	}

	/** Applies a mutation to every selected stroke, with history + re-render. */
	private applyToSelectedStrokes(mutate: (s: Stroke) => void): void {
		if (this.selStrokes.size === 0) return;
		this.history.push();
		let touched = false;
		for (const s of this.pageStrokes) {
			if (this.selStrokes.has(s.id)) { mutate(s); touched = true; }
		}
		if (!touched) return;
		this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
		this.save();
	}

	private applyToSelectedShapes(mutate: (shape: Shape) => void): void {
		if (this.selShapes.size === 0) return;
		this.history.push();
		let touched = false;
		for (const shape of this.pageShapes) {
			if (!this.selShapes.has(shape.id)) continue;
			mutate(shape);
			touched = true;
		}
		if (!touched) return;
		this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
		this.save();
	}

	private isFillableShape(kind: ShapeKind): boolean {
		return kind !== "line" && kind !== "arrow";
	}

	/** Applies a mutation to every selected text box, with history + re-render. */
	private applyToSelectedTexts(mutate: (t: TextBox) => void): void {
		if (this.selTexts.size === 0) return;
		this.history.push();
		let touched = false;
		for (const t of this.pageTexts) {
			if (!this.selTexts.has(t.id)) continue;
			mutate(t);
			const el = this.pageElement(t.id);
			if (el) this.applyTextStyles(el, t);
			touched = true;
		}
		if (touched) this.save();
	}

	setLineColor(hex: string): void {
		this.history.push();
		this.data.lineColor = hex;
		this.updateBackground();
		this.save();
	}

	private updateDerivedColors(): void {
		this.strokeColor = this.strokeIntensity >= 0.999
			? this.penColorHex
			: hexToRgba(this.penColorHex, this.strokeIntensity);
		this.highlighterColor = hexToRgba(this.highlighterColorHex, this.highlighterIntensity);
	}

	setGridSize(size: GridSize): void {
		this.history.push();
		this.data.gridSize = size;
		this.updateBackgroundPosition();
		this.save();
	}

	toggleCalculator(): void {
		this.calculator?.toggle();
		if (this.calculator?.isOpen()) this.closeOtherPanelsIfNarrow("calculator");
		this.syncToolbar();
	}

	/**
	 * On a narrow pane (phone, or a tablet split view) the floating panels
	 * take the full width, so only one can be read at a time: opening one
	 * puts the others away.
	 */
	private lastOpenedPanel: "calculator" | "recorder" | "translator" | "navigator" | null = null;
	private closeOtherPanelsIfNarrow(keep: "calculator" | "recorder" | "translator" | "navigator"): void {
		this.lastOpenedPanel = keep;
		if (this.workspaceEl.getBoundingClientRect().width > 700) return;
		if (keep !== "calculator" && this.calculator?.isOpen()) this.calculator.toggle();
		if (keep !== "recorder" && this.recorder?.isOpen() && !this.recorder.isLive()) this.recorder.toggle();
		if (keep !== "translator" && this.translator?.isOpen()) this.translator.toggle();
		if (keep !== "navigator" && this.navigator?.isOpen()) this.navigator.toggle();
	}

	isCalculatorOpen(): boolean { return this.calculator?.isOpen() ?? false; }

	toggleRecorder(): void {
		this.recorder?.toggle();
		if (this.recorder?.isOpen()) this.closeOtherPanelsIfNarrow("recorder");
		this.syncToolbar();
	}

	isRecorderOpen(): boolean { return this.recorder?.isOpen() ?? false; }
	isTranslatorOpen(): boolean { return this.translator?.isOpen() ?? false; }

	/** Writes the MP3 next to the board's attachments and drops an audio player on the page. */
	async saveRecording(sound: ArrayBuffer, seconds: number, extension: string): Promise<void> {
		const stamp = localStamp();
		let path = `${getLocale() === "es" ? "Grabacion" : "Recording"}_${stamp}.${extension}`;
		try {
			path = await this.app.fileManager.getAvailablePathForAttachment(path, this.file?.path ?? "");
		} catch { /* vault root when no attachment folder is configured */ }
		const parent = path.split("/").slice(0, -1).join("/");
		if (parent && !this.app.vault.getFolderByPath(parent)) {
			await this.app.vault.createFolder(parent).catch(() => { /* folder already exists */ });
		}
		const saved = await this.app.vault.createBinary(path, sound);
		this.insertVaultFile(saved, undefined, "audio");
		new Notice(tr("Grabación guardada ({p0}): {p1}", { p0: formatClock(seconds), p1: saved.name }));
	}

	setCalculatorUnit(unit: AngleUnit): void { this.calculatorUnit = unit; }

	/** Drops "expresión = resultado" on the board as a text box. */
	insertCalculation(expression: string, result: string): void {
		this.history.push();
		const tb: TextBox = {
			id: genId("text"), pageId: this.data.activePageId, x: 0, y: 0, text: tr("{p0} = {p1}", { p0: expression, p1: result }),
			fontSize: this.textSize, color: this.textColor, fontFamily: this.textFont, variant: "text", autoWidth: true, h: 48
		};
		tb.w = this.measureAutoWidth(tb);
		const at = this.getInsertionPoint(tb.w, tb.h ?? 48);
		tb.x = at.x;
		tb.y = at.y;
		this.data.texts.push(tb);
		this.renderTextBox(tb);
		this.clearSelection(false);
		this.selTexts.add(tb.id);
		this.renderSelectionBox();
		this.save();
	}

	insertMathBlock(initial = ""): void {
		new InkEquationModal(
			this.app,
			initial,
			(source) => this.placeFormula(source),
			(source, into) => {
				try {
					into.appendChild(renderMath(toRenderableLatex(source), true));
					void finishRenderMath();
				} catch {
					into.createSpan({ cls: "notelens-math-placeholder", text: tr("No se puede representar todavía") });
				}
			},
			tidyFormulaText,
			(onProgress) => this.captureBoardFormula(onProgress)
		).open();
	}

	/**
	 * Ink to maths, as in OneNote: the selected handwriting is read, shown in
	 * the equation dialog with the ink itself so it can be corrected by writing
	 * over it or picking another reading, and on Insert the typeset formula
	 * takes the place of the ink. One undo brings the ink back.
	 */
	convertSelectedInkToMath(): void {
		const strokes = this.pageStrokes.filter(s => this.selStrokes.has(s.id) && s.type !== "highlighter");
		if (!strokes.length) return;
		const ink = strokes.map(s => ({ width: s.width, points: s.points.map(p => ({ x: p.x, y: p.y })) }));
		const recognition = recognizeInkFormula(ink);
		const all = strokes.flatMap(s => s.points);
		const left = Math.min(...all.map(p => p.x)), top = Math.min(...all.map(p => p.y));
		const heights = strokes.map(s => Math.max(...s.points.map(p => p.y)) - Math.min(...s.points.map(p => p.y))).sort((a, b) => a - b);
		const letter = heights[Math.floor(heights.length / 2)] || 24;
		const ids = new Set(strokes.map(s => s.id));
		new InkEquationModal(
			this.app,
			recognition.source,
			(source) => {
				this.history.push();
				this.data.strokes = this.data.strokes.filter(s => !ids.has(s.id));
				const formula: TextBox = {
					id: genId("text"), pageId: this.data.activePageId, x: left, y: top,
					text: source, fontSize: Math.round(Math.min(72, Math.max(14, letter * 0.85))),
					color: strokes[0].color || (isLightColor(this.data.backgroundColor) ? "#111827" : "#f8fafc"),
					w: 320, h: 60, fontFamily: this.textFont, variant: "math", autoWidth: true
				};
				this.data.texts.push(formula);
				this.clearSelection(false);
				this.renderAll();
				this.selTexts.add(formula.id);
				this.renderSelectionBox();
				this.save();
			},
			(source, into) => {
				try {
					into.appendChild(renderMath(toRenderableLatex(source), true));
					void finishRenderMath();
				} catch {
					into.createSpan({ cls: "notelens-math-placeholder", text: tr("No se puede representar todavía") });
				}
			},
			tidyFormulaText,
			(onProgress) => this.captureBoardFormula(onProgress),
			ink
		).open();
	}

	/**
	 * Ink to text, as in OneNote: the selected handwriting becomes a text box
	 * in the same place, at about the same size and in the same colour. Words
	 * already in this vault (note names, headings, this board's text) are
	 * preferred over look-alikes. One undo brings the ink back.
	 */
	convertSelectedInkToText(): void {
		const strokes = this.pageStrokes.filter(s => this.selStrokes.has(s.id) && s.type !== "highlighter");
		if (!strokes.length) return;
		const ink = strokes.map(s => ({ width: s.width, points: s.points.map(p => ({ x: p.x, y: p.y })) }));
		const reading = recognizeInkText(ink, this.vaultVocabulary());
		if (!reading.text.trim()) {
			new Notice(tr("No he podido leer esa tinta como texto."));
			return;
		}
		const all = strokes.flatMap(s => s.points);
		const left = Math.min(...all.map(p => p.x)), top = Math.min(...all.map(p => p.y));
		const ids = new Set(strokes.map(s => s.id));
		this.history.push();
		this.data.strokes = this.data.strokes.filter(s => !ids.has(s.id));
		const box: TextBox = {
			id: genId("text"), pageId: this.data.activePageId, x: left, y: top,
			text: reading.text,
			// Small letters are about half the font size in most typefaces.
			fontSize: Math.round(Math.min(72, Math.max(12, (reading.xHeight || 12) * 1.8))),
			color: strokes[0].color || this.textColor, fontFamily: this.textFont, variant: "text", autoWidth: true
		};
		box.w = this.measureAutoWidth(box);
		this.data.texts.push(box);
		this.clearSelection(false);
		this.renderAll();
		this.selTexts.add(box.id);
		this.renderSelectionBox();
		this.save();
		new Notice(tr("Tinta convertida en texto. Ctrl+Z la recupera."));
	}

	/** Words this person writes: note names, headings and the text on this board. */
	private vaultVocabulary(): Set<string> {
		const words = new Set<string>();
		const add = (text: string | undefined) => {
			for (const w of (text ?? "").split(/[^\p{L}\p{N}]+/u)) if (w.length > 1 && w.length < 24) words.add(w.toLowerCase());
		};
		for (const t of this.data.texts) add(t.text);
		const files = this.app.vault.getMarkdownFiles().slice(0, 5000);
		for (const file of files) {
			add(file.basename);
			for (const h of this.app.metadataCache.getFileCache(file)?.headings ?? []) add(h.heading);
		}
		return words;
	}

	/**
	 * Same region picker as the translator's OCR, but rasterised and read with
	 * the formula recogniser instead of the prose one.
	 */
	private captureBoardFormula(onProgress: (message: string) => void): Promise<string> {
		return this.captureBoardText("__formula__", onProgress);
	}

	/** Language the board reader transcribes in, from the settings. */
	get ocrLanguage(): string { return this.plugin.settings.ocrLanguage || "es"; }
	get translationPrivateOnly(): boolean { return this.plugin.settings.translationPrivateOnly === true; }

	/** Drops a formula on the board and leaves it selected, ready to move. */
	private placeFormula(source: string): void {
		const at = this.getInsertionPoint(320, 70);
		this.history.push();
		const formula: TextBox = {
			id: genId("text"), pageId: this.data.activePageId, x: at.x, y: at.y,
			text: source, fontSize: this.textSize,
			color: isLightColor(this.data.backgroundColor) ? "#111827" : "#f8fafc",
			w: 320, h: 60, fontFamily: this.textFont, variant: "math", autoWidth: true
		};
		this.data.texts.push(formula);
		this.renderTextBox(formula);
		this.clearSelection(false);
		this.selTexts.add(formula.id);
		this.renderSelectionBox();
		this.save();
	}

	setBackground(p: BackgroundPattern): void {
		this.history.push();
		if (p === "margin") {
			this.data.background = "lines";
			this.data.marginEnabled = true;
		} else {
			this.data.background = p;
		}
		this.updateBackground();
		this.save();
	}

	setMarginEnabled(enabled: boolean): void {
		this.history.push();
		if (this.data.background === "margin") this.data.background = "lines";
		this.data.marginEnabled = enabled;
		this.updateBackground();
		this.save();
	}

	setBackgroundColor(hex: string): void {
		this.history.push();
		this.data.backgroundColor = hex;
		this.updateBackground();
		this.save();
	}

	resetView(): void {
		this.history.push();
		this.data.viewTransform = { x: 0, y: 0, scale: 1 };
		this.applyStageTransform();
		this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
		this.syncToolbar();
		this.save();
	}

	getZoomPercent(): number {
		return Math.round(this.data.viewTransform.scale * 100);
	}

	getFocusModeEnabled(): boolean { return this.focusModeEnabled; }

	toggleFocusMode(): void {
		this.focusModeEnabled = !this.focusModeEnabled;
		this.workspaceEl.toggleClass("is-focus-mode", this.focusModeEnabled);
		panelHooks(this.workspaceEl).__refreshFocusMode?.();
	}

	zoomIn(): void { this.zoomBy(1.15); }
	zoomOut(): void { this.zoomBy(1 / 1.15); }

	private zoomBy(factor: number): void {
		const rect = this.workspaceEl.getBoundingClientRect();
		const mouseX = rect.width / 2;
		const mouseY = rect.height / 2;
		const vt = this.data.viewTransform;
		const newScale = clamp(vt.scale * factor, MIN_SCALE, MAX_SCALE);
		vt.x = mouseX - (mouseX - vt.x) * (newScale / vt.scale);
		vt.y = mouseY - (mouseY - vt.y) * (newScale / vt.scale);
		vt.scale = newScale;
		this.applyStageTransform();
		this.renderer.renderAll(this.pageStrokes, this.pageShapes, vt);
		this.syncToolbar();
		this.save();
	}

	private clearCanvas(): void {
		this.history.push();
		this.data.strokes = this.data.strokes.filter(item => !this.belongsToActivePage(item));
		this.data.shapes = this.data.shapes.filter(item => !this.belongsToActivePage(item));
		this.data.badges = this.data.badges.filter(item => !this.belongsToActivePage(item));
		this.data.texts = this.data.texts.filter(item => !this.belongsToActivePage(item));
		this.data.tables = this.data.tables.filter(item => !this.belongsToActivePage(item));
		this.data.embeds = this.data.embeds.filter(item => !this.belongsToActivePage(item));
		this.data.bookmarks = this.data.bookmarks.filter(item => !this.belongsToActivePage(item));
		this.clearSelection(false);
		this.hideFormatBar();
		this.renderAll();
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.refreshTagSummary();
		this.save();
		new Notice(tr("Página limpiada"));
	}

	undo(): void { this.history.undo(); }
	redo(): void { this.history.redo(); }

	insertPdf(): void {
		new PdfPickModal(this.app, (file) => this.insertPdfFile(file)).open();
	}

	private insertPdfFile(file: TFile): void {
		new PdfModeModal(this.app, (mode) => {
			this.history.push();
			const c = this.getViewportCenterScene();
			const w = mode === "pages" ? 700 : 640;
			const h = mode === "pages" ? 0 : 480;
			const embed: Embed = {
				id: genId("embed"), pageId: this.data.activePageId, kind: "pdf", src: file.path,
				x: c.x - w / 2, y: c.y - (h || 500) / 2, w, h, pdfMode: mode
			};
			this.data.embeds.push(embed);
			renderEmbedFrame(this, this.layerFor(embed), embed);
			this.save();
		}).open();
	}

	insertVideo(): void {
		new VideoInsertModal(this.app, (embed) => {
			this.history.push();
			embed.pageId = this.data.activePageId;
			const c = this.getViewportCenterScene();
			embed.x = c.x - embed.w / 2;
			embed.y = c.y - embed.h / 2;
			this.data.embeds.push(embed);
			renderEmbedFrame(this, this.layerFor(embed), embed);
			this.save();
		}).open();
	}

	insertImage(): void {
		new ImagePickModal(this.app, (file) => {
			this.history.push();
			const c = this.getViewportCenterScene();
			const embed: Embed = {
				id: genId("embed"), pageId: this.data.activePageId, kind: "image", src: file.path,
				x: c.x - 240, y: c.y - 180, w: 480, h: 0
			};
			this.data.embeds.push(embed);
			renderEmbedFrame(this, this.layerFor(embed), embed);
			this.save();
		}).open();
	}

	insertFile(): void {
		new VaultFilePickModal(this.app, (file) => this.insertVaultFile(file)).open();
	}

	// ------------------------------------------------------------------
	// Links to other notes and boards
	// ------------------------------------------------------------------

	insertLink(): void {
		new NoteOrBoardPickModal(this.app, this.currentPath, (file) => this.insertVaultFile(file)).open();
	}

	toggleNavigator(): void {
		this.navigator?.toggle();
		if (this.navigator?.isOpen()) this.closeOtherPanelsIfNarrow("navigator");
		this.syncToolbar();
	}

	isNavigatorOpen(): boolean { return this.navigator?.isOpen() ?? false; }

	listBoards(): TFile[] {
		return this.app.vault.getFiles().filter(isBoardFile).sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	listNotes(query: string): TFile[] {
		const q = query.trim().toLowerCase();
		return this.app.vault.getFiles()
			.filter(file => file.extension.toLowerCase() === "md" && (!q || file.path.toLowerCase().includes(q)))
			.sort((a, b) => b.stat.mtime - a.stat.mtime)
			.slice(0, q ? 60 : 30);
	}

	openPath(path: string, newLeaf: boolean): void {
		this.openLink(path, newLeaf);
	}

	openLink(path: string, newLeaf: boolean): void {
		if (/^https?:\/\//i.test(path)) { window.open(path, "_blank", "noopener,noreferrer"); return; }
		const file = this.app.vault.getFileByPath(path);
		if (!(file instanceof TFile)) {
			void this.app.workspace.openLinkText(path, this.file?.path ?? "", newLeaf);
			return;
		}
		void this.saver?.flush(this.data);
		void this.app.workspace.getLeaf(newLeaf).openFile(file);
	}

	createBoard(): void {
		void this.saver?.flush(this.data);
		void this.plugin.createNewOneNoteFile();
	}

	linkPath(path: string): void {
		const file = this.app.vault.getFileByPath(path);
		if (file instanceof TFile) this.insertVaultFile(file);
	}

	/** A blank Word document or presentation, saved in the vault and opened on the board. */
	async insertNewOffice(kind: "docx" | "pptx", variant?: string): Promise<void> {
		const make = async (chosen: string) => {
			const title = officeTitle(kind, chosen);
			const bytes = newOfficeFile(kind, title, chosen);
			const saved = await this.importLocalFile(new File([new Uint8Array(bytes)], `${title}.${kind}`));
			if (!saved) { new Notice(tr("No se pudo crear el documento.")); return; }
			this.insertVaultFile(saved);
		};
		if (variant) await make(variant);
		else new OfficeTemplateModal(this.app, kind, (chosen) => void make(chosen)).open();
	}

	async uploadFileFromDevice(): Promise<void> {
		const picker = createEl("input");
		picker.type = "file";
		picker.onchange = async () => {
			const localFile = picker.files?.[0];
			if (!localFile) return;
			const saved = await this.importLocalFile(localFile);
			if (!saved) { new Notice(tr("NoteLens: no se pudo añadir el archivo.")); return; }
			this.insertVaultFile(saved);
			new Notice(tr("Archivo añadido: {p0}", { p0: saved.name }));
		};
		picker.click();
	}

	/**
	 * Copies a file from outside the vault into it, beside the board's other
	 * attachments, and answers with what the vault now holds.
	 */
	private async importLocalFile(localFile: File): Promise<TFile | null> {
		try {
			const safeName = localFile.name.replace(/[\\/:*?"<>|]/g, "-");
			let path = safeName || `notelens-file-${Date.now()}`;
			try {
				path = await this.app.fileManager.getAvailablePathForAttachment(path, this.file?.path ?? "");
			} catch { /* fall back to the vault root */ }
			const parent = path.split("/").slice(0, -1).join("/");
			if (parent && !this.app.vault.getFolderByPath(parent)) {
				await this.app.vault.createFolder(parent).catch(() => { /* folder already exists */ });
			}
			return await this.app.vault.createBinary(path, await localFile.arrayBuffer());
		} catch (error) {
			console.error("NoteLens: file import failed", error);
			return null;
		}
	}

	/**
	 * Brings files from outside into the vault and onto the board: pasted, or
	 * dragged in from a file explorer. Without a spot they land under the
	 * pointer, the way a paste does.
	 */
	private async importFilesOntoBoard(files: File[], at?: { x: number; y: number }): Promise<void> {
		this.clearSelection(false);
		const names: string[] = [];
		for (const local of files) {
			const saved = await this.importLocalFile(local);
			if (!saved) continue;
			// Several at once are fanned out rather than stacked on one another.
			const spot = at ? { x: at.x - 160 + names.length * 28, y: at.y - 75 + names.length * 28 } : this.pasteTarget(320, 150);
			this.insertVaultFile(saved, spot);
			this.pasteCount++;
			names.push(saved.name);
		}
		if (!names.length) { new Notice(tr("NoteLens: no se pudo añadir el archivo.")); return; }
		new Notice(names.length === 1
			? tr("Archivo añadido: {p0}", { p0: names[0] })
			: tr("{p0} archivos añadidos a la pizarra.", { p0: names.length }));
	}

	/**
	 * The file a piece of text names, when this vault holds it.
	 *
	 * Understands what people actually copy: the full path from the file
	 * explorer (`C:\\…\\Bóveda\\Materia\\Nota.md`), a path relative to the vault,
	 * a `[[wikilink]]`, a `file://` URL and Obsidian's own `obsidian://open`
	 * address. Anything pointing outside the vault is not a file we can show.
	 */
	private vaultFileFromText(text: string): TFile | null {
		const raw = text.trim().replace(/^"|"$/g, "");
		if (!raw || /[\r\n]/.test(raw)) return null;
		let candidate = raw;
		const wiki = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(raw);
		if (wiki) {
			candidate = wiki[1];
		} else if (/^obsidian:\/\//i.test(raw)) {
			try {
				candidate = new URL(raw).searchParams.get("file") ?? "";
			} catch { return null; }
		} else if (/^file:\/\//i.test(raw)) {
			try {
				candidate = decodeURIComponent(new URL(raw).pathname).replace(/^\/([A-Za-z]:)/, "$1");
			} catch { return null; }
		}
		candidate = candidate.replace(/\\/g, "/").trim();
		if (!candidate) return null;
		const base = this.vaultBasePath();
		if (base && candidate.toLowerCase().startsWith(`${base}/`)) candidate = candidate.slice(base.length + 1);
		else if (/^([A-Za-z]:\/|\/)/.test(candidate)) return null;
		const direct = this.app.vault.getFileByPath(candidate);
		if (direct instanceof TFile) return direct;
		// Only something written as a reference gets looked up by name: pasting a
		// word that happens to match a note must stay the word you pasted.
		const isReference = !!wiki || /^(obsidian|file):\/\//i.test(raw) || candidate.includes("/") || /\.[a-z0-9]{1,6}$/i.test(candidate);
		if (!isReference) return null;
		// A name without its folder, or without the extension, still finds its note.
		return this.app.metadataCache?.getFirstLinkpathDest(candidate.replace(/\.md$/i, ""), this.currentPath ?? "") ?? null;
	}

	/** Where this vault lives on disk, in forward slashes; empty where the app cannot say. */
	private vaultBasePath(): string {
		const adapter = this.app.vault.adapter as { getBasePath?: () => string };
		if (typeof adapter?.getBasePath !== "function") return "";
		try {
			return adapter.getBasePath().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
		} catch {
			return "";
		}
	}

	private insertVaultFile(file: TFile, at?: { x: number; y: number }, as?: "audio"): void {
		const extension = file.extension.toLowerCase();
		if (extension === "pdf") {
			this.insertPdfFile(file);
			return;
		}
		if (extension === "epub") {
			new EpubModeModal(this.app, (mode) => this.placeVaultFile(file, at, mode)).open();
			return;
		}
		this.placeVaultFile(file, at, undefined, as);
	}

	private placeVaultFile(file: TFile, at?: { x: number; y: number }, epubMode?: "card" | "reader", as?: "audio"): void {
		this.history.push();
		const kind = as ?? this.embedKindFor(file);
		const c = this.getViewportCenterScene();
		const dimensions = kind === "video" ? { w: 560, h: 315 }
			: kind === "audio" ? { w: 430, h: 104 }
			: kind === "image" ? { w: 480, h: 0 }
			: kind === "note" ? { w: 320, h: 150 }
			: kind === "board" ? { w: 320, h: 96 }
			: kind === "office" ? (file.extension.toLowerCase() === "pptx" ? { w: 720, h: 520 } : { w: 640, h: 720 })
			: epubMode === "reader" ? { w: 520, h: 620 }
			: { w: 360, h: 112 };
		const spot = at ?? this.getInsertionPoint(dimensions.w, dimensions.h || 120);
		// Cards land where they were asked for; media without a spot is centred on the view.
		const centred = !at && kind !== "note" && kind !== "board";
		const embed: Embed = {
			id: genId("embed"), pageId: this.data.activePageId, kind, src: file.path,
			x: centred ? c.x - dimensions.w / 2 : spot.x,
			y: centred ? c.y - dimensions.h / 2 : spot.y,
			w: dimensions.w, h: dimensions.h,
			epubMode: kind === "epub" ? epubMode ?? "card" : undefined
		};
		this.data.embeds.push(embed);
		renderEmbedFrame(this, this.layerFor(embed), embed);
		this.save();
	}

	private embedKindFor(file: TFile): EmbedKind {
		const ext = file.extension.toLowerCase();
		if (["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"].includes(ext)) return "image";
		if (["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus"].includes(ext)) return "audio";
		if (["mp4", "webm", "mov", "mkv", "m4v"].includes(ext)) return "video";
		if (ext === "epub") return "epub";
		if (ext === "docx" || ext === "pptx") return "office";
		if (ext === "md") return "note";
		if (isBoardFile(file)) return "board";
		return "file";
	}

	// ------------------------------------------------------------------
	// EmbedHost
	// ------------------------------------------------------------------

	onEmbedChanged(): void { this.save(); }

	/** Draws one embed again where it belongs, after something about it changed. */
	refreshEmbed(embed: Embed): void {
		this.history.push();
		this.pageElement(embed.id)?.remove();
		renderEmbedFrame(this, this.layerFor(embed), embed);
		this.renderSelectionBox();
		this.save();
	}

	/**
	 * Anything an embed has to let go of when its frame goes, which is on every
	 * full repaint and not only when the board closes: an undo used to leave the
	 * old PDF, chart or document alive behind the new one.
	 */
	registerCleanup(fn: () => void): void { this.embedCleanups.push(fn); }

	private releaseEmbeds(): void {
		const cleanups = this.embedCleanups;
		this.embedCleanups = [];
		for (const fn of cleanups) {
			try { fn(); } catch (error) { console.error("NoteLens: could not release an embed", error); }
		}
	}

	onEmbedDeleted(embed: Embed): void {
		this.history.push();
		this.data.embeds.remove(embed);
		this.save();
	}

	shouldPassPointerToCanvas(): boolean {
		return ["pen", "highlighter", "eraser", "shape"].includes(this.currentTool);
	}

	selectEmbed(embed: Embed): void {
		if (this.currentTool !== "select") return;
		this.clearSelection(false);
		this.selEmbeds.add(embed.id);
		this.renderSelectionBox();
	}

	openVaultFile(path: string): void {
		if (/^https?:\/\//i.test(path)) {
			window.open(path, "_blank", "noopener,noreferrer");
			return;
		}
		void this.app.workspace.openLinkText(path, this.file?.path ?? "", true);
	}
	onDragStart(): void { this.history.push(); }
	onDragEnd(): void { this.save(); }

	// ------------------------------------------------------------------
	// Badges
	// ------------------------------------------------------------------

	private onPickTag(tag: QuickTag): void {
		this.commitTextEditor();
		this.currentTool = "place_badge";
		this.activeBadgeTag = tag;
		// Each tag places with its own cursor, so you always see what you are about to drop.
		this.workspaceEl.setAttr("data-badge-tag", tag.id);
		this.hideTextPlacementHint();
		panelHooks(this.workspaceEl).__closePenPanel?.();
		this.syncToolCursor();
		this.syncToolbar();
		new Notice(tr("Toca en el lienzo para colocar: {p0}", { p0: tr(tag.label) }));
	}

	private createBadgeAt(x: number, y: number, tag: QuickTag): void {
		const sourceTitle = stripLeadingEmoji(tag.label).trim() || tag.label;
		const defaultTitle = tr(sourceTitle);
		const place = (content: HoverNoteContent) => {
			this.history.push();
			const checklist = content.checklist?.length ? content.checklist : undefined;
			const badge: Badge = {
				id: genId("badge"), pageId: this.data.activePageId, x, y, tagId: tag.id, label: tag.label,
				title: content.title.trim() || defaultTitle,
				tooltip: content.text || undefined,
				sketch: content.sketch,
				images: content.images,
				checklist,
				done: checklist?.length ? checklist.every(item => item.done) : false
			};
			this.data.badges.push(badge);
			this.renderBadge(badge);
			this.save();
			this.currentTool = "pen";
			this.activeBadgeTag = null;
			this.workspaceEl.removeAttribute("data-badge-tag");
			panelHooks(this.workspaceEl).__clearActiveTag?.();
			this.syncToolCursor();
			this.syncToolbar();
		};

		new HoverNoteModal(this.app, this.tagLook(tag), { title: defaultTitle, text: "" }, (content) => {
			if (content) place(content);
		}).open();
	}

	/** How a tag's editor presents itself: its sign, its colour and the paper of this board. */
	private tagLook(tag: QuickTag): HoverNoteLook {
		return {
			name: tr(stripLeadingEmoji(tag.label).trim() || tag.label), icon: tag.icon, color: tag.color,
			paper: { color: this.data.backgroundColor, light: isLightColor(this.data.backgroundColor) },
			taskMode: tag.id === "tag_todo"
		};
	}

	/**
	 * Runs `act` when an element is tapped: a press that stayed still and ended
	 * quickly, told apart from a stroke drawn across it or a drag that merely
	 * began on it. `double` says whether this tap closed a pair, which is the
	 * touch screen's double click.
	 *
	 * The press is read from the pointer events themselves and not from
	 * `click`: once a touch has been used to draw, the browser withholds the
	 * click it would otherwise synthesise, and the tap would be lost.
	 */
	private onTap(el: HTMLElement, act: (double: boolean) => void): void {
		let press: { x: number; y: number; at: number } | null = null;
		let lastTap = 0;
		el.addEventListener("pointerdown", (e) => {
			press = { x: e.clientX, y: e.clientY, at: performance.now() };
		});
		// The press is left to bubble: the board still ends whatever it started.
		el.addEventListener("pointerup", (e) => {
			const start = press;
			press = null;
			if (!start || e.button !== 0) return;
			const now = performance.now();
			if (now - start.at > TAP_MAX_MS) return;
			if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_SLOP) return;
			const double = now - lastTap <= DOUBLE_TAP_MS;
			lastTap = double ? 0 : now;
			act(double);
		});
		// A click of its own would reach the board underneath; a double one
		// selects the words in the label. Neither is wanted here.
		el.addEventListener("click", (e) => e.stopPropagation());
		el.addEventListener("dblclick", (e) => { e.preventDefault(); e.stopPropagation(); });
	}

	/**
	 * Draws each saved section where it was saved, so the board shows how it is
	 * organised without opening a panel to find out. They are faint until the
	 * pointer reaches one, sit under everything else on the page, and go inert
	 * while a tool paints: a marker must never eat a stroke.
	 */
	private renderBookmarkMarkers(): void {
		for (const old of Array.from(this.topLayerEl.querySelectorAll(".notelens-bookmark-marker"))) old.remove();
		const marks = this.data.bookmarks.filter(item => this.belongsToActivePage(item));
		marks.forEach((bookmark, index) => {
			const el = this.topLayerEl.createDiv({ cls: "notelens-bookmark-marker" });
			el.setAttr("data-id", bookmark.id);
			el.style.left = `${bookmark.x}px`;
			el.style.top = `${bookmark.y}px`;
			setIcon(el.createSpan({ cls: "notelens-bookmark-marker-icon" }), "bookmark");
			el.createSpan({ cls: "notelens-bookmark-marker-index", text: String(index + 1) });
			el.createSpan({ cls: "notelens-bookmark-marker-label", text: bookmark.label });
			el.title = tr("Marcador «{p0}». Clic para volver a esta vista", { p0: bookmark.label });
			this.onTap(el, () => this.goToViewportBookmark(bookmark.id));
		});
	}

	private renderBadge(badge: Badge): void {
		const tag = quickTagById(badge.tagId);
		const el = this.topLayerEl.createDiv({ cls: "onenote-placed-badge" });
		el.setAttr("data-id", badge.id);
		el.style.left = `${badge.x}px`;
		el.style.top = `${badge.y}px`;
		el.setCssStyles({ transformOrigin: "top left" });
		el.style.transform = `scale(${badge.scale ?? 1})`;
		el.style.setProperty("--tag-color", tag.color);
		el.setAttr("data-tag", badge.tagId);
		const hasImages = !!badge.images?.length;
		el.toggleClass("has-sketch", !!badge.sketch || hasImages);
		const checkable = badge.tagId === "tag_todo" || badge.tagId === "tag_question";
		el.toggleClass("is-checkable", checkable);
		el.toggleClass("is-done", !!badge.done);
		const iconEl = el.createSpan({ cls: "onenote-tag-icon" });
		setIcon(iconEl, badge.done ? "check-circle-2" : tag.icon);
		const fallback = tr(stripLeadingEmoji(badge.label));
		const excerpt = badge.title?.trim()
			|| (badge.tagId === "tag_hover" && badge.tooltip ? badge.tooltip.split("\n")[0].slice(0, 48) + (badge.tooltip.length > 48 ? "…" : "") : fallback);
		el.createSpan({ cls: "onenote-badge-label", text: excerpt });
		if (badge.tagId === "tag_todo" && badge.checklist?.length) {
			const completed = badge.checklist.filter(item => item.done).length;
			el.createSpan({ cls: "onenote-badge-progress", text: `${completed}/${badge.checklist.length}` });
		}
		if (badge.sketch) setIcon(el.createSpan({ cls: "onenote-badge-sketch-mark" }), "pen-tool");
		if (hasImages) setIcon(el.createSpan({ cls: "onenote-badge-sketch-mark" }), "image");
		const badgeClose = el.createEl("button", { cls: "onenote-badge-close" });
		setIcon(badgeClose, "x");
		badgeClose.title = tr("Quitar etiqueta");
		badgeClose.addEventListener("pointerdown", (e) => e.stopPropagation());
		badgeClose.addEventListener("click", (e) => {
			e.stopPropagation();
			this.history.push();
			el.remove();
			this.data.badges.remove(badge);
			this.selBadges.delete(badge.id);
			this.refreshTagSummary();
			this.renderSelectionBox();
			this.save();
		});
		if (badge.tagId === "tag_todo" && badge.checklist?.length) {
			const pending = badge.checklist.find(item => !item.done);
			el.title = pending
				? tr("{p0}. Clic completa un paso: «{p1}». Pasa el cursor para marcar el que quieras", { p0: excerpt, p1: pending.text || (pending.sketch ? tr("paso a mano") : tr("sin nombre")) })
				: tr("{p0}. Todos los pasos hechos; clic reabre el último", { p0: excerpt });
		} else if (checkable) el.title = badge.done ? tr("{p0}. Hecho; clic para volver a marcar como pendiente", { p0: excerpt }) : tr("{p0}. Clic para cambiar su estado; doble clic para editar", { p0: excerpt });
		else if (badge.tagId === "tag_hover") el.title = tr("{p0}. Doble clic para editarla", { p0: excerpt });
		else el.title = tr("{p0}. Clic para ver el resumen de etiquetas", { p0: tr(tag.label) });

		// A tag stays live under a tool that paints, so it can be ticked off or
		// opened with the stylus, and nothing is ever drawn on it. Only a press
		// that stayed still and ended quickly counts as a tap: a line that
		// merely crosses the tag on its way is still a line.
		this.onTap(el, (double) => {
			if (double) { this.editBadgeNote(badge); return; }
			if (badge.tagId === "tag_todo" && badge.checklist?.length) this.advanceChecklist(badge);
			else if (checkable) this.toggleBadgeDone(badge);
			else if (badge.tagId === "tag_hover") this.showHoverTooltip(badge);
			else this.toggleTagSummary(badge.tagId);
		});
		el.addEventListener("pointerdown", (e) => {
			if (this.currentTool !== "select" || e.button !== 0) return;
			e.stopPropagation();
			e.preventDefault();
			this.routeElementDrag(e, "badge", badge.id);
		});

		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			// Holding the stylus still on a tag is part of the drawing too.
			if (this.longPressIsDrawing()) return;
			const menu = new Menu();
			menu.addItem(item => item
				.setTitle(badge.tagId === "tag_todo" ? tr("Editar checklist, notas e imágenes") : tr("Editar título, nota e imágenes"))
				.setIcon("pencil")
				.onClick(() => this.editBadgeNote(badge)));
			const menuChecklist = badge.tagId === "tag_todo" ? badge.checklist ?? [] : [];
			if (menuChecklist.length) {
				const pending = menuChecklist.find(item => !item.done);
				if (pending) {
					menu.addItem(item => item
						.setTitle(tr("Completar el siguiente paso: {p0}", { p0: pending.text || (pending.sketch ? tr("paso a mano") : tr("sin nombre")) }))
						.setIcon("square-check-big")
						.onClick(() => this.advanceChecklist(badge)));
				}
				menu.addItem(item => item
					.setTitle(tr("Marcar todos los pasos como hechos"))
					.setIcon("check-circle-2")
					.setDisabled(menuChecklist.every(item => item.done))
					.onClick(() => this.setChecklistAll(badge, true)));
				menu.addItem(item => item
					.setTitle(tr("Marcar todos los pasos como pendientes"))
					.setIcon("circle")
					.setDisabled(menuChecklist.every(item => !item.done))
					.onClick(() => this.setChecklistAll(badge, false)));
			} else if (badge.tagId === "tag_todo" || badge.tagId === "tag_question") {
				menu.addItem(item => item
					.setTitle(badge.done ? tr("Marcar como pendiente") : (badge.tagId === "tag_todo" ? tr("Marcar como hecha") : tr("Marcar como resuelta")))
					.setIcon(badge.done ? "circle" : "check-circle-2")
					.onClick(() => this.toggleBadgeDone(badge)));
			}
			menu.addItem(item => item
				.setTitle(tr("Eliminar etiqueta"))
				.setIcon("trash")
				.onClick(() => {
					this.history.push();
					el.remove();
					this.data.badges.remove(badge);
					this.refreshTagSummary();
					this.save();
				}));
			menu.showAtMouseEvent(e);
		});

		el.addEventListener("pointerenter", () => this.showHoverTooltip(badge));
		el.addEventListener("pointerleave", () => this.scheduleHoverTooltipHide());
	}

	/**
	 * A task badge is done only when every step is. Called after any change to
	 * the checklist so the badge, the summary and the search stay in sync.
	 */
	private syncBadgeDone(badge: Badge): void {
		if (badge.tagId === "tag_todo" && badge.checklist?.length) {
			badge.done = badge.checklist.every(item => item.done);
		}
	}

	/** Repaints one badge in place and refreshes everything that mirrors it. */
	private refreshBadge(badge: Badge): void {
		if (this.belongsToActivePage(badge)) {
			const el = this.pageElement(badge.id);
			el?.remove();
			this.renderBadge(badge);
		}
		this.refreshTagSummary();
		this.save();
	}

	private toggleBadgeDone(badge: Badge): void {
		this.history.push();
		badge.done = !badge.done;
		this.refreshBadge(badge);
	}

	/** Ticks a single step; the badge follows only when the whole list is done. */
	private toggleChecklistItem(badge: Badge, itemId: string): void {
		const item = badge.checklist?.find(entry => entry.id === itemId);
		if (!item) return;
		this.history.push();
		item.done = !item.done;
		this.syncBadgeDone(badge);
		this.refreshBadge(badge);
		if (this.hoverTooltipBadgeId === badge.id) this.showHoverTooltip(badge);
	}

	/**
	 * Board click on a task with steps: completes the next pending one, or
	 * reopens the last when everything is already done. One step per click.
	 */
	private advanceChecklist(badge: Badge): void {
		const checklist = badge.checklist;
		if (!checklist?.length) return;
		this.history.push();
		const pending = checklist.find(item => !item.done);
		const target = pending ?? [...checklist].reverse().find(item => item.done);
		if (!target) return;
		target.done = !target.done;
		this.syncBadgeDone(badge);
		this.refreshBadge(badge);
		if (this.hoverTooltipBadgeId === badge.id) this.showHoverTooltip(badge);
		const completed = checklist.filter(item => item.done).length;
		new Notice(tr("{p0}: {p1} · {p2}/{p3}", { p0: target.text || (target.sketch ? tr("Paso a mano") : tr("Paso")), p1: target.done ? tr("hecho") : tr("pendiente"), p2: completed, p3: checklist.length }), 2200);
	}

	/** The "todas de esa tarea" path: every step at once, from the context menu. */
	private setChecklistAll(badge: Badge, done: boolean): void {
		if (!badge.checklist?.length) return;
		this.history.push();
		for (const item of badge.checklist) item.done = done;
		this.syncBadgeDone(badge);
		this.refreshBadge(badge);
		if (this.hoverTooltipBadgeId === badge.id) this.showHoverTooltip(badge);
		new Notice(done ? tr("Todos los pasos marcados como hechos") : tr("Todos los pasos marcados como pendientes"), 2200);
	}

	private editBadgeNote(badge: Badge): void {
		const tag = quickTagById(badge.tagId);
		const fallbackTitle = stripLeadingEmoji(tag.label).trim() || tag.label;
		new HoverNoteModal(this.app, this.tagLook(tag), { title: badge.title ?? fallbackTitle, text: badge.tooltip ?? "", sketch: badge.sketch, images: badge.images, checklist: badge.checklist }, (content) => {
			if (!content) return;
			this.history.push();
			badge.title = content.title;
			badge.tooltip = content.text || undefined;
			badge.sketch = content.sketch;
			badge.images = content.images;
			if (badge.tagId === "tag_todo") {
				badge.checklist = content.checklist?.length ? content.checklist : undefined;
				badge.done = !!badge.checklist?.length && badge.checklist.every(item => item.done);
			}
			if (this.belongsToActivePage(badge)) {
				const el = this.pageElement(badge.id);
				el?.remove();
				this.renderBadge(badge);
			}
			this.refreshTagSummary();
			this.save();
		}).open();
	}

	// ------------------------------------------------------------------
	// Tag summary (OneNote's "Find tags" pane)
	// ------------------------------------------------------------------

	private tagSummaryEl: HTMLElement | null = null;
	private tagSummaryFilter: string | null = null;
	private tagSummaryPageFilter: string | null = null;
	private tagSummaryPendingOnly = false;
	private tagSummaryQuery = "";

	toggleTagSummary(tagId?: string): void {
		if (this.tagSummaryEl && (!tagId || tagId === this.tagSummaryFilter)) {
			this.tagSummaryEl.remove();
			this.tagSummaryEl = null;
			this.tagSummaryQuery = "";
			return;
		}
		this.tagSummaryFilter = tagId ?? null;
		if (!this.tagSummaryEl) {
			const panel = this.workspaceEl.createDiv({ cls: "notelens-tag-summary" });
			for (const type of ["pointerdown", "pointerup", "dblclick"]) panel.addEventListener(type, (e) => e.stopPropagation());
			panel.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
			this.tagSummaryEl = panel;
		}
		this.refreshTagSummary();
	}

	/** Text near a badge, so the summary shows what the tag is about. */
	private badgeContext(badge: Badge): string {
		if (badge.tooltip) return badge.tooltip;
		if (badge.checklist?.length) return badge.checklist.map(item => item.text || (item.sketch ? tr("paso a mano") : "")).filter(Boolean).join(" · ");
		let best: { text: string; d: number } | null = null;
		for (const t of this.data.texts.filter(text => (text.pageId ?? this.data.activePageId) === (badge.pageId ?? this.data.activePageId))) {
			if (!t.text.trim()) continue;
			const cx = t.x + (t.w ?? 200) / 2;
			const cy = t.y + (t.h ?? 40) / 2;
			const d = Math.hypot(cx - badge.x, cy - badge.y);
			if (d < 420 && (!best || d < best.d)) best = { text: t.text, d };
		}
		return best ? best.text.split("\n")[0].slice(0, 80) : "";
	}

	private refreshTagSummary(): void {
		const panel = this.tagSummaryEl;
		if (!panel) return;
		panel.empty();
		const header = panel.createDiv({ cls: "notelens-tag-summary-header" });
		header.createSpan({ text: tr("Etiquetas de la libreta") });
		const closeBtn = header.createEl("button", { cls: "notelens-embed-close" });
		setIcon(closeBtn, "x");
		closeBtn.onclick = () => this.toggleTagSummary();
		let applySearch = () => {};
		const search = createPanelSearch(panel, tr("Buscar etiquetas…"), this.tagSummaryQuery, query => {
			this.tagSummaryQuery = query;
			applySearch();
		});

		const filters = panel.createDiv({ cls: "notelens-tag-summary-filters" });
		const allBtn = filters.createEl("button", { cls: "onenote-tag-chip", text: tr("Todas") });
		allBtn.toggleClass("active", this.tagSummaryFilter === null);
		allBtn.onclick = () => { this.tagSummaryFilter = null; this.refreshTagSummary(); };
		const pageScoped = this.data.badges.filter(b => this.tagSummaryPageFilter === null || (b.pageId ?? this.data.activePageId) === this.tagSummaryPageFilter);
		for (const tag of QUICK_TAGS) {
			const count = pageScoped.filter(b => b.tagId === tag.id).length;
			const chip = filters.createEl("button", { cls: "onenote-tag-chip" });
			chip.style.setProperty("--tag-color", tag.color);
			setIcon(chip.createSpan({ cls: "onenote-tag-icon" }), tag.icon);
			// A row of zeroes says nothing and still takes the eye: the number shows
			// only where there is something to count.
			chip.createSpan({ text: count ? tr("{p0} {p1}", { p0: tr(tag.label), p1: count }) : tr(tag.label) });
			chip.toggleClass("active", this.tagSummaryFilter === tag.id);
			chip.onclick = () => { this.tagSummaryFilter = tag.id; this.refreshTagSummary(); };
		}
		// Page filter, shown only when the notebook has more than one page.
		if (this.data.pages.length > 1) {
			if (this.tagSummaryPageFilter && !this.data.pages.some(page => page.id === this.tagSummaryPageFilter)) {
				this.tagSummaryPageFilter = null;
			}
			const pageRow = panel.createDiv({ cls: "notelens-panel-page-filter" });
			const pageSelect = pageRow.createEl("select", { cls: "notelens-panel-page-select" });
			pageSelect.title = tr("Mostrar solo las etiquetas de una página");
			pageSelect.createEl("option", { value: "__all__", text: tr("Todas las páginas ({p0})", { p0: this.data.pages.length }) });
			for (const page of this.data.pages) {
				const counted = this.data.badges.filter(b => (b.pageId ?? this.data.activePageId) === page.id).length;
				pageSelect.createEl("option", { value: page.id, text: tr("{p0} ({p1})", { p0: this.getPageTitle(page.id), p1: counted }) });
			}
			pageSelect.value = this.tagSummaryPageFilter ?? "__all__";
			pageSelect.onchange = () => {
				this.tagSummaryPageFilter = pageSelect.value === "__all__" ? null : pageSelect.value;
				this.refreshTagSummary();
			};
		}

		const pendingRow = panel.createEl("label", { cls: "notelens-fill-toggle" });
		const pendingToggle = pendingRow.createEl("input");
		pendingToggle.type = "checkbox";
		pendingToggle.checked = this.tagSummaryPendingOnly;
		pendingRow.createSpan({ text: tr("Solo pendientes") });
		pendingToggle.onchange = () => { this.tagSummaryPendingOnly = pendingToggle.checked; this.refreshTagSummary(); };

		const list = panel.createDiv({ cls: "notelens-tag-summary-list" });
		const items = this.data.badges
			.filter(b => this.tagSummaryPageFilter === null || (b.pageId ?? this.data.activePageId) === this.tagSummaryPageFilter)
			.filter(b => (this.tagSummaryFilter === null || b.tagId === this.tagSummaryFilter) && !(this.tagSummaryPendingOnly && b.done));
		const empty = list.createDiv({ cls: "notelens-bookmarks-empty hidden" });
		const searchableRows: Array<{ row: HTMLElement; values: Array<string | undefined> }> = [];
		for (const badge of items) {
			const tag = quickTagById(badge.tagId);
			const context = this.badgeContext(badge);
			const pageTitle = this.getPageTitle(badge.pageId);
			const row = list.createDiv({ cls: "notelens-tag-summary-item" });
			row.style.setProperty("--tag-color", tag.color);
			row.toggleClass("is-done", !!badge.done);
			if (badge.tagId === "tag_todo" || badge.tagId === "tag_question") {
				const box = row.createEl("input");
				box.type = "checkbox";
				box.checked = !!badge.done;
				box.title = badge.tagId === "tag_todo" ? tr("Tarea hecha") : tr("Duda resuelta");
				box.onclick = (e) => { e.stopPropagation(); this.toggleBadgeDone(badge); };
			} else {
				setIcon(row.createSpan({ cls: "onenote-tag-icon" }), tag.icon);
			}
			const body = row.createDiv({ cls: "notelens-tag-summary-body" });
			const meta = body.createDiv({ cls: "notelens-tag-summary-meta" });
			meta.createSpan({ cls: "notelens-tag-summary-kind", text: tr(tag.label) });
			meta.createSpan({ cls: "notelens-tag-summary-page", text: pageTitle });
			body.createDiv({ cls: "notelens-tag-summary-text", text: badge.title?.trim() || context || tr("Sin título. Doble clic en la etiqueta para editarla.") });
			if (badge.tagId === "tag_todo" && badge.checklist?.length) {
				const completed = badge.checklist.filter(item => item.done).length;
				const nextItem = badge.checklist.find(item => !item.done);
				const next = nextItem ? (nextItem.text || (nextItem.sketch ? tr("paso a mano") : "")) : undefined;
				const progress = tr("{p0}/{p1} completados", { p0: completed, p1: badge.checklist.length });
				body.createDiv({ cls: "notelens-tag-summary-note", text: next ? tr("{p0} · Siguiente: {p1}", { p0: progress, p1: next }) : progress });
			}
			if (badge.title?.trim() && context && context !== badge.title.trim()) {
				body.createDiv({ cls: "notelens-tag-summary-note", text: context });
			}
			searchableRows.push({
				row,
				values: [tag.label, tr(tag.label), badge.label, badge.title, context, pageTitle, ...(badge.checklist ?? []).map(item => item.text), ...(badge.images ?? []).map(image => image.name), badge.done ? tr("completada resuelta") : tr("pendiente")]
			});
			row.onclick = () => {
				const pageId = badge.pageId ?? this.data.activePageId;
				if (pageId !== this.data.activePageId) this.goToDocumentPage(pageId);
				windowOf(this.workspaceEl).requestAnimationFrame(() => {
					this.panToScene(badge.x, badge.y, Math.max(this.data.viewTransform.scale, 1));
					this.clearSelection(false);
					this.selBadges.add(badge.id);
					this.renderSelectionBox();
				});
			};
		}
		applySearch = () => {
			let visible = 0;
			for (const entry of searchableRows) {
				const matches = matchesPanelSearch(this.tagSummaryQuery, ...entry.values);
				entry.row.toggleClass("hidden", !matches);
				if (matches) visible++;
			}
			if (items.length === 0) {
				empty.setText(this.data.badges.length ? tr("Nada que mostrar con estos filtros.") : tr("Coloca etiquetas desde la barra de abajo: Importante, Duda, Idea clave, Tarea o Nota flotante."));
				empty.removeClass("hidden");
			} else if (visible === 0) {
				empty.setText(tr("No hay etiquetas que coincidan con la búsqueda."));
				empty.removeClass("hidden");
			} else {
				empty.addClass("hidden");
			}
			search.setCount(visible, items.length);
		};
		applySearch();
		const pending = pageScoped.filter(b => (b.tagId === "tag_todo" || b.tagId === "tag_question") && !b.done).length;
		if (this.data.badges.length) panel.createDiv({
			cls: "notelens-calculator-help",
			text: pending
				? (pending === 1 ? tr("1 pendiente entre tareas y dudas.") : tr("{p0} pendientes entre tareas y dudas.", { p0: pending }))
				: tr("No hay tareas ni dudas pendientes.")
		});
	}

	/**
	 * Hover card of a placed tag. Every tag type gets its own card: colour,
	 * header, and what it says when the badge has no explanation yet.
	 */
	private showHoverTooltip(badge: Badge): void {
		this.cancelHoverTooltipHide();
		this.hideHoverTooltip();
		const tag = quickTagById(badge.tagId);
		const el = this.topLayerEl.createDiv({ cls: "onenote-top-tooltip" });
		el.setAttr("data-tag", badge.tagId);
		el.style.setProperty("--tag-color", tag.color);
		el.toggleClass("is-done", !!badge.done);
		const checklist = badge.tagId === "tag_todo" ? badge.checklist ?? [] : [];
		const completed = checklist.filter(item => item.done).length;
		const light = isLightColor(this.data.backgroundColor);
		const name = tr(stripLeadingEmoji(tag.label).trim() || tag.label);
		const title = badge.title?.trim() || name;
		const head = el.createDiv({ cls: "onenote-top-tooltip-head" });
		setIcon(head.createSpan({ cls: "onenote-top-tooltip-icon" }), badge.done ? "check-circle-2" : tag.icon);
		const words = head.createDiv({ cls: "onenote-top-tooltip-words" });
		words.createDiv({ cls: "onenote-top-tooltip-title", text: title });
		// The kind of tag is only said when the title does not say it already.
		const kind = badge.tagId === "tag_question" ? (badge.done ? tr("Duda resuelta") : tr("Duda pendiente"))
			: badge.tagId === "tag_todo" ? (badge.done ? tr("Tarea hecha") : tr("Tarea pendiente")) : title.toLowerCase() === name.toLowerCase() ? "" : name;
		if (kind) words.createDiv({ cls: "onenote-top-tooltip-kind", text: checklist.length ? `${kind} (${completed}/${checklist.length})` : kind });
		const edit = head.createEl("button", { cls: "onenote-top-tooltip-edit", type: "button" });
		setIcon(edit, "pencil");
		edit.title = tr("Editar");
		edit.setAttr("aria-label", tr("Editar {p0}", { p0: title }));
		edit.addEventListener("pointerdown", (event) => event.stopPropagation());
		edit.addEventListener("click", (event) => { event.stopPropagation(); this.hideHoverTooltip(); this.editBadgeNote(badge); });
		if (checklist.length) {
			el.toggleClass("has-sketches", checklist.some(item => !!item.sketch));
			const list = el.createDiv({ cls: "onenote-top-tooltip-checklist" });
			for (const item of checklist) {
				// Each step is its own button: ticking one never touches the others.
				const row = list.createEl("button", { cls: "onenote-top-tooltip-checklist-item" });
				row.toggleClass("is-done", item.done);
				setIcon(row.createSpan(), item.done ? "square-check-big" : "square");
				if (item.sketch) {
					const handwriting = row.createEl("img", { cls: "onenote-top-tooltip-step-sketch" });
					showDrawing(handwriting, item.sketch, light, () => this.placeHoverTooltip(el, badge));
					handwriting.alt = item.text || tr("Paso escrito a mano");
					// Inline, so a stale stylesheet can never let the ink spill out of the card.
					handwriting.setCssStyles({ display: "block", width: "auto", height: "auto", maxWidth: "100%", maxHeight: "68px" });
				} else {
					row.createSpan({ text: item.text });
				}
				row.title = item.done ? tr("Marcar este paso como pendiente") : tr("Marcar solo este paso como hecho");
				row.addEventListener("pointerdown", (event) => event.stopPropagation());
				row.addEventListener("click", (event) => {
					event.stopPropagation();
					event.preventDefault();
					this.toggleChecklistItem(badge, item.id);
				});
			}
			const allDone = completed === checklist.length;
			const bulk = el.createEl("button", { cls: "onenote-top-tooltip-bulk" });
			setIcon(bulk.createSpan(), allDone ? "circle" : "check-check");
			bulk.createSpan({ text: allDone ? tr("Marcar todos como pendientes") : tr("Marcar todos como hechos") });
			bulk.addEventListener("pointerdown", (event) => event.stopPropagation());
			bulk.addEventListener("click", (event) => {
				event.stopPropagation();
				event.preventDefault();
				this.setChecklistAll(badge, !allDone);
			});
		}
		const images = badge.images ?? [];
		if (badge.sketch || images.length) {
			const preview = el.createDiv({ cls: "onenote-top-tooltip-sketch" });
			void tagPicture(badge.id, badge.sketch, images, light).then(picture => {
				if (!picture || this.hoverTooltipEl !== el) { if (!picture) preview.remove(); return; }
				picture.setAttr("role", "img");
				picture.setAttr("aria-label", tr("Trazos de la nota"));
				preview.appendChild(picture);
				this.placeHoverTooltip(el, badge);
			});
		}
		if (badge.tooltip) {
			el.createDiv({ cls: "onenote-top-tooltip-body", text: badge.tooltip });
			// What was written reads before the steps and the drawing under it.
			const next = el.querySelector(".onenote-top-tooltip-checklist, .onenote-top-tooltip-sketch");
			if (next) el.insertBefore(el.lastElementChild as HTMLElement, next);
		} else if (!badge.sketch && !images.length && !checklist.length) {
			const hints: Record<string, string> = {
				tag_star: tr("Vuelve aquí al repasar. Doble clic para anotar por qué es importante."),
				tag_question: badge.done ? tr("Ya está resuelta.") : tr("Pregúntalo en clase o búscalo. Clic para marcarla resuelta."),
				tag_idea: tr("El concepto que hay que recordar. Doble clic para resumirlo."),
				tag_todo: badge.done ? tr("Completada.") : tr("Clic para marcarla hecha. Doble clic para añadir pasos."),
				tag_hover: tr("Doble clic para escribir o dibujar la nota.")
			};
			const near = this.badgeContext(badge);
			el.createDiv({ cls: "onenote-top-tooltip-hint", text: near ? tr("Junto a: «{p0}»", { p0: near }) : (hints[badge.tagId] ?? "") });
			if (near) el.createDiv({ cls: "onenote-top-tooltip-hint", text: hints[badge.tagId] ?? "" });
		}
		el.addClass("is-interactive");
		el.addEventListener("pointerenter", () => this.cancelHoverTooltipHide());
		el.addEventListener("pointerleave", () => this.scheduleHoverTooltipHide());
		this.hoverTooltipEl = el;
		this.hoverTooltipBadgeId = badge.id;
		this.placeHoverTooltip(el, badge);
	}

	/** Puts the card over its tag, or under it, wherever its real size fits: a drawing arrives a moment later than the words. */
	private placeHoverTooltip(el: HTMLElement, badge: Badge): void {
		const badgeEl = this.pageElement(badge.id);
		const badgeW = (badgeEl?.offsetWidth ?? 120) * (badge.scale ?? 1);
		const badgeH = (badgeEl?.offsetHeight ?? 28) * (badge.scale ?? 1);
		const vt = this.data.viewTransform;
		const screenTop = vt.y + badge.y * vt.scale;
		const viewport = this.workspaceEl.getBoundingClientRect();
		const cardScreenH = el.offsetHeight * vt.scale;
		const roomAbove = screenTop - 170;
		const roomBelow = viewport.height - (screenTop + badgeH * vt.scale) - 62;
		const below = roomAbove < cardScreenH + 14 && (roomBelow >= cardScreenH + 14 || roomBelow > roomAbove);
		el.toggleClass("is-below", below);
		const desiredScreenX = vt.x + (badge.x + badgeW / 2) * vt.scale;
		const halfCardScreenW = el.offsetWidth * vt.scale / 2;
		const minScreenX = halfCardScreenW + 12;
		const maxScreenX = viewport.width - halfCardScreenW - 12;
		const safeScreenX = minScreenX <= maxScreenX ? clamp(desiredScreenX, minScreenX, maxScreenX) : viewport.width / 2;
		el.style.left = `${(safeScreenX - vt.x) / vt.scale}px`;
		el.style.top = below ? `${badge.y + badgeH + 12}px` : `${badge.y - 10}px`;
		// The arrow keeps pointing at the tag even when the card had to move aside.
		const shift = clamp((desiredScreenX - safeScreenX) / vt.scale, -(el.offsetWidth / 2 - 22), el.offsetWidth / 2 - 22);
		el.style.setProperty("--arrow", `${shift}px`);
	}

	private cancelHoverTooltipHide(): void {
		if (this.hoverTooltipHideTimer === null) return;
		window.clearTimeout(this.hoverTooltipHideTimer);
		this.hoverTooltipHideTimer = null;
	}

	/** Small grace period so moving from the badge onto its card does not close it. */
	private scheduleHoverTooltipHide(): void {
		this.cancelHoverTooltipHide();
		this.hoverTooltipHideTimer = window.setTimeout(() => {
			this.hoverTooltipHideTimer = null;
			this.hideHoverTooltip();
		}, 220);
	}

	private hideHoverTooltip(): void {
		this.cancelHoverTooltipHide();
		this.hoverTooltipEl?.remove();
		this.hoverTooltipEl = null;
		this.hoverTooltipBadgeId = null;
	}

	// ------------------------------------------------------------------
	// Text boxes
	// ------------------------------------------------------------------

	private createTextBoxAt(x: number, y: number, stickyColor?: string, variant: "text" | "code" | "math" = "text"): void {
		this.history.push();
		this.clearSelection();
		const tb: TextBox = {
			id: genId("text"), pageId: this.data.activePageId, x, y,
			// Code reads at its own size, not at the prose size in the text panel;
			// the A+ / A- buttons still grow it from there.
			text: "", fontSize: variant === "code" ? 14 : this.textSize,
			color: stickyColor ? "#302b19" : variant === "code" ? "#e2e8f0" : this.textColor || (isLightColor(this.data.backgroundColor) ? "#111827" : "#f8fafc"),
			stickyColor,
			w: stickyColor ? 220 : variant === "code" ? 440 : variant === "math" ? 320 : 160,
			h: stickyColor ? 150 : variant === "code" ? 180 : variant === "math" ? 60 : 48,
			autoWidth: !stickyColor && variant === "text",
			fontFamily: variant === "code" ? "mono" : stickyColor ? "rounded" : this.textFont,
			variant,
			language: variant === "code" ? "plaintext" : undefined
		};
		this.data.texts.push(tb);
		const el = this.renderTextBox(tb);
		this.save();
		this.beginTextEdit(tb, el);
	}

	addStickyNote(): void {
		const c = this.getInsertionPoint(220, 150);
		this.createStickyNoteAt(c.x, c.y);
	}

	insertCodeBlock(): void {
		const c = this.getInsertionPoint(440, 180);
		this.createTextBoxAt(c.x, c.y, undefined, "code");
	}

	insertTable(): void {
		const c = this.getInsertionPoint(520, 220);
		this.insertTableAt(c.x, c.y);
	}

	private insertTableAt(x: number, y: number): void {
		this.history.push();
		const table: CanvasTable = {
			id: genId("table"), pageId: this.data.activePageId, x, y,
			w: 520, h: 220, rows: 3, cols: 3, header: false,
			cells: [["", "", ""], ["", "", ""], ["", "", ""]]
		};
		this.data.tables.push(table);
		const el = this.renderTable(table);
		this.save();
		(el.querySelector<HTMLTextAreaElement>(".notelens-table-cell"))?.focus();
	}

	/**
	 * Dictation: the browser speech API needs Google services that Obsidian's
	 * Electron build does not ship, so it never worked there. The operating
	 * system's own dictation does work in any focused text field and needs no
	 * connection, so open a text box, focus it and point the user to it.
	 */
	startDictation(): void {
		const at = this.getInsertionPoint(320, 48);
		this.createTextBoxAt(at.x, at.y);
		const editor = this.activeTextEditor;
		if (!editor) return;
		const isMac = Platform.isMacOS || Platform.isIosApp;
		const shortcut = isMac ? "pulsa Fn dos veces (o Control dos veces)" : "pulsa Win+H";
		const hint = this.topLayerEl.createDiv({ cls: "notelens-dictation-hint" });
		setIcon(hint.createSpan(), "mic");
		hint.createSpan({ text: tr(" Dictado: {p0} y habla. Se escribe aquí. Esc termina.", { p0: shortcut }) });
		hint.style.left = `${at.x}px`;
		hint.style.top = `${at.y + 56}px`;
		const remove = () => { hint.remove(); editor.removeEventListener("blur", remove); };
		editor.addEventListener("blur", remove);
		editor.focus();
		new Notice(tr("Dictado del sistema: {p0} con el cuadro de texto activo. Funciona sin conexión.", { p0: shortcut }), 7000);
	}

	getViewportBookmarks(): ViewportBookmark[] {
		return this.data.bookmarks;
	}

	get aiBaseUrl(): string { return this.plugin.settings.aiBaseUrl; }
	get aiModel(): string { return this.plugin.settings.aiModel; }

	setAiModel(model: string): void {
		this.plugin.settings.aiModel = model;
		void this.plugin.saveSettings();
	}

	/** Leen is behind a flag until his release; see src/features.ts. */
	private assistantWanted(): boolean {
		return EXPERIMENTAL.assistant && this.plugin.settings.showAssistantPet;
	}

	get assistantName(): string { return this.plugin.settings.assistantName || "Leen"; }

	get petScale(): number { return this.plugin.settings.petScale ?? 1; }
	get petBubbles(): boolean { return this.plugin.settings.petBubbles !== false; }
	get aiUseBoardContext(): boolean { return this.plugin.settings.aiUseBoardContext === true; }

	/** Opens Obsidian's settings on the NoteLens tab. */
	usePaperByDefault(): void {
		const s = this.plugin.settings;
		s.defaultBackground = this.data.background === "margin" ? "lines" : this.data.background;
		s.defaultMargin = this.marginEnabled;
		s.defaultPageColor = this.backgroundColor;
		s.defaultLineColor = this.lineColor;
		s.defaultGridSize = this.gridSize;
		void this.plugin.saveSettings();
		new Notice(tr("Las pizarras nuevas empezarán con este papel."));
	}

	openPluginSettings(): void {
		const app = this.app as unknown as {
			setting?: { open(): void; openTabById(id: string): void };
		};
		try {
			app.setting?.open();
			app.setting?.openTabById(this.plugin.manifest.id);
		} catch {
			new Notice(tr("Abre Ajustes › Plugins de la comunidad › NoteLens"));
		}
	}

	getPetPosition(): { x: number | null; y: number | null } {
		return { x: this.plugin.settings.petX, y: this.plugin.settings.petY };
	}

	setPetPosition(x: number, y: number): void {
		this.plugin.settings.petX = Math.min(Math.max(x, 0), 1);
		this.plugin.settings.petY = Math.min(Math.max(y, 0), 1);
		void this.plugin.saveSettings();
	}

	setAssistantName(name: string): void {
		this.plugin.settings.assistantName = name.trim().slice(0, 24) || "Leen";
		void this.plugin.saveSettings();
	}

	/**
	 * Carries out one thing the assistant asked for and describes it in Spanish,
	 * so the chat can report exactly what landed on the board.
	 */
	runAssistantAction(action: AssistantAction): string {
		const body = action.body.trim();
		if (!body) return "nada que escribir";
		switch (action.kind) {
			case "posit": {
				const palette: Record<string, string> = {
					amarillo: "#fff2a8", naranja: "#ffd9a0", rosa: "#ffd7e5",
					verde: "#d8f5c9", azul: "#cde8ff", lila: "#eadbff", blanco: "#f4f1e8"
				};
				const color = palette[(action.color ?? "").toLowerCase()] ?? "#fff2a8";
				const at = this.getInsertionPoint(220, 150);
				this.history.push();
				const note: TextBox = {
					id: genId("text"), pageId: this.data.activePageId, x: at.x, y: at.y,
					text: body.slice(0, 400), fontSize: this.textSize, color: "#302b19",
					stickyColor: color, w: 220, h: 150, fontFamily: "rounded", variant: "text"
				};
				this.data.texts.push(note);
				this.renderTextBox(note);
				this.save();
				return "un posit";
			}
			case "latex": {
				const at = this.getInsertionPoint(320, 70);
				this.history.push();
				const formula: TextBox = {
					id: genId("text"), pageId: this.data.activePageId, x: at.x, y: at.y,
					text: body.slice(0, 400), fontSize: this.textSize,
					color: isLightColor(this.data.backgroundColor) ? "#111827" : "#f8fafc",
					w: 320, h: 60, fontFamily: this.textFont, variant: "math", autoWidth: true
				};
				this.data.texts.push(formula);
				this.renderTextBox(formula);
				this.save();
				return "una fórmula";
			}
			case "tarea": {
				const parts = body.split(/\s*;\s*/).filter(Boolean);
				const title = parts.shift() ?? "Tarea";
				const at = this.getInsertionPoint(220, 60);
				this.history.push();
				const badge: Badge = {
					id: genId("badge"), pageId: this.data.activePageId, x: at.x, y: at.y,
					tagId: "tag_todo", label: "Tarea", title: title.slice(0, 120),
					checklist: parts.slice(0, 12).map(step => ({ id: genId("task_item"), text: step.slice(0, 200), done: false })),
					done: false
				};
				this.data.badges.push(badge);
				this.renderBadge(badge);
				this.refreshTagSummary();
				this.save();
				return parts.length ? `una tarea con ${parts.length} paso${parts.length === 1 ? "" : "s"}` : "una tarea";
			}
			default: {
				this.insertAssistantText(body);
				return "un cuadro de texto";
			}
		}
	}

	/** Everything readable on the current page, so the assistant can use it as context. */
	getBoardText(): string {
		const parts: string[] = [];
		for (const text of this.data.texts) {
			if (!this.belongsToActivePage(text) || !text.text.trim()) continue;
			parts.push(text.text.trim());
		}
		for (const table of this.data.tables) {
			if (!this.belongsToActivePage(table)) continue;
			const rows = table.cells.map(row => row.join(" | ").trim()).filter(Boolean);
			if (rows.length) parts.push(`${table.title?.trim() || "Tabla"}:\n${rows.join("\n")}`);
		}
		for (const badge of this.data.badges) {
			if (!this.belongsToActivePage(badge)) continue;
			const steps = (badge.checklist ?? []).map(item => `- [${item.done ? "x" : " "}] ${item.text || "(paso a mano)"}`);
			const body = [badge.title?.trim(), badge.tooltip?.trim(), ...steps].filter(Boolean).join("\n");
			if (body) parts.push(`${quickTagById(badge.tagId).label}: ${body}`);
		}
		return parts.join("\n\n");
	}

	/** Text belonging only to the active selection; local tools prefer this. */
	getSelectionText(): string {
		if (!this.hasSelection()) return "";
		const parts: string[] = [];
		for (const text of this.pageTexts) {
			if (this.selTexts.has(text.id) && text.text.trim()) parts.push(text.text.trim());
		}
		for (const table of this.pageTables) {
			if (!this.selTables.has(table.id)) continue;
			const rows = table.cells.map(row => row.join(" | ").trim()).filter(Boolean);
			if (rows.length) parts.push(`${table.title?.trim() || "Tabla"}:\n${rows.join("\n")}`);
		}
		for (const badge of this.pageBadges) {
			if (!this.selBadges.has(badge.id)) continue;
			const steps = (badge.checklist ?? []).map(item => `- [${item.done ? "x" : " "}] ${item.text || "(paso a mano)"}`);
			const body = [badge.title?.trim(), badge.tooltip?.trim(), ...steps].filter(Boolean).join("\n");
			if (body) parts.push(`${quickTagById(badge.tagId).label}: ${body}`);
		}
		return parts.join("\n\n");
	}

	openFormulaReader(): void {
		void this.captureBoardFormula(() => {}).then(source => {
			if (source.trim()) this.insertMathBlock(tidyFormulaText(source));
		}).catch(() => new Notice(tr("No he podido leer la escritura. Escribe la notación abajo.")));
	}

	/** Fast board operations exposed by the local assistant. */
	runBoardUtility(utility: BoardUtility): string {
		if (utility === "polish-ink") {
			const strokes = this.pageStrokes.filter(stroke => this.selStrokes.has(stroke.id));
			if (!strokes.length) return tr("Selecciona uno o varios trazos para pulir la tinta");
			this.history.push();
			for (const stroke of strokes) {
				if (stroke.points.length < 3) continue;
				const first = stroke.points[0];
				const last = stroke.points[stroke.points.length - 1];
				const chord = Math.hypot(last.x - first.x, last.y - first.y);
				let path = 0;
				for (let i = 1; i < stroke.points.length; i++) path += Math.hypot(stroke.points[i].x - stroke.points[i - 1].x, stroke.points[i].y - stroke.points[i - 1].y);
				if (chord > 12 && chord / Math.max(path, 0.01) > 0.94) {
					// Preserve pressure samples while snapping an intentional line.
					stroke.points = stroke.points.map((point, index) => {
						const t = index / Math.max(1, stroke.points.length - 1);
						return { x: first.x + (last.x - first.x) * t, y: first.y + (last.y - first.y) * t, p: point.p };
					});
				} else {
					const original = stroke.points;
					stroke.points = original.map((point, index) => {
						if (index === 0 || index === original.length - 1) return point;
						const before = original[index - 1], after = original[index + 1];
						return {
							x: before.x * 0.2 + point.x * 0.6 + after.x * 0.2,
							y: before.y * 0.2 + point.y * 0.6 + after.y * 0.2,
							p: before.p * 0.15 + point.p * 0.7 + after.p * 0.15
						};
					});
				}
			}
			this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
			this.renderSelectionBox();
			this.save();
			return `${strokes.length} trazo${strokes.length === 1 ? "" : "s"} suavizado${strokes.length === 1 ? "" : "s"}`;
		}

		interface LayoutItem { x: number; y: number; w: number; h: number; move(x: number, y: number): void }
		const items: LayoutItem[] = [];
		for (const shape of this.pageShapes) if (this.selShapes.has(shape.id)) items.push({ x: shape.x, y: shape.y, w: shape.w, h: shape.h, move: (x, y) => { shape.x = x; shape.y = y; } });
		for (const badge of this.pageBadges) if (this.selBadges.has(badge.id)) {
			const scale = badge.scale ?? 1;
			items.push({ x: badge.x, y: badge.y, w: 150 * scale, h: 38 * scale, move: (x, y) => { badge.x = x; badge.y = y; } });
		}
		for (const text of this.pageTexts) if (this.selTexts.has(text.id)) items.push({ x: text.x, y: text.y, w: text.w ?? 260, h: text.h ?? 60, move: (x, y) => { text.x = x; text.y = y; } });
		for (const table of this.pageTables) if (this.selTables.has(table.id)) items.push({ x: table.x, y: table.y, w: table.w, h: table.h, move: (x, y) => { table.x = x; table.y = y; } });
		for (const embed of this.pageEmbeds) if (this.selEmbeds.has(embed.id)) items.push({ x: embed.x, y: embed.y, w: embed.w, h: embed.h, move: (x, y) => { embed.x = x; embed.y = y; } });
		if (items.length < 2) return tr("Selecciona al menos dos objetos para ordenarlos");

		this.history.push();
		items.sort((a, b) => a.y - b.y || a.x - b.x);
		const originX = Math.min(...items.map(item => item.x));
		const originY = Math.min(...items.map(item => item.y));
		const columns = Math.max(1, Math.ceil(Math.sqrt(items.length)));
		const columnWidths = Array.from({ length: columns }, (_, column) => Math.max(...items.filter((_item, index) => index % columns === column).map(item => item.w), 0));
		const rows = Math.ceil(items.length / columns);
		const rowHeights = Array.from({ length: rows }, (_, row) => Math.max(...items.slice(row * columns, (row + 1) * columns).map(item => item.h), 0));
		const gap = 28;
		const columnX = columnWidths.map((_width, index) => originX + columnWidths.slice(0, index).reduce((sum, width) => sum + width + gap, 0));
		const rowY = rowHeights.map((_height, index) => originY + rowHeights.slice(0, index).reduce((sum, height) => sum + height + gap, 0));
		items.forEach((item, index) => item.move(columnX[index % columns], rowY[Math.floor(index / columns)]));
		this.renderAll();
		this.renderSelectionBox();
		this.save();
		return `${items.length} objetos ordenados en una cuadrícula`;
	}

	/** Drops an assistant answer on the board as a text box you can edit. */
	insertAssistantText(text: string): void {
		const trimmed = text.trim();
		if (!trimmed) return;
		this.history.push();
		const at = this.getInsertionPoint(420, 160);
		const tb: TextBox = {
			id: genId("text"), pageId: this.data.activePageId, x: at.x, y: at.y,
			text: trimmed, fontSize: this.textSize,
			color: isLightColor(this.data.backgroundColor) ? "#111827" : "#f8fafc",
			w: 420, autoWidth: false, fontFamily: this.textFont, variant: "text"
		};
		this.data.texts.push(tb);
		this.renderTextBox(tb);
		this.clearSelection(false);
		this.selTexts.add(tb.id);
		this.renderSelectionBox();
		this.save();
	}

	getDocumentPages(): DocumentPage[] { return this.data.pages; }
	getActivePageId(): string { return this.data.activePageId; }
	getPageTitle(id = this.data.activePageId): string {
		return this.data.pages.find(page => page.id === id)?.title ?? tr("Página");
	}

	addDocumentPage(): void {
		this.commitTextEditor();
		this.syncActivePageMeta();
		this.history.push();
		const page = createDocumentPage(tr("Página {p0}", { p0: this.data.pages.length + 1 }), {
			background: this.data.background,
			marginEnabled: this.marginEnabled,
			backgroundColor: this.data.backgroundColor,
			lineColor: this.data.lineColor,
			gridSize: this.data.gridSize
		});
		this.data.pages.push(page);
		this.applyPageMeta(page);
		this.clearSelection(false);
		this.closeSearch();
		this.hideHoverTooltip();
		this.renderAll();
		this.updateBackground();
		this.syncToolbar();
		panelHooks(this.workspaceEl).__refreshTitle?.();
		panelHooks(this.workspaceEl).__refreshPages?.(page.id);
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.refreshTagSummary();
		this.save();
	}

	/** A copy of a page and everything on it, right after it. */
	duplicateDocumentPage(id: string): void {
		this.commitTextEditor();
		this.syncActivePageMeta();
		const index = this.data.pages.findIndex(page => page.id === id);
		if (index < 0) return;
		this.history.push();
		const source = this.data.pages[index];
		const page: DocumentPage = { ...source, viewTransform: { ...source.viewTransform }, id: genId("page"), title: tr("{p0} (copia)", { p0: source.title }).slice(0, 80) };
		this.data.pages.splice(index + 1, 0, page);
		const copy = <T extends { id: string; pageId?: string }>(list: T[], prefix: string) => {
			for (const item of list.filter(o => o.pageId === id)) list.push({ ...(JSON.parse(JSON.stringify(item)) as T), id: genId(prefix), pageId: page.id });
		};
		copy(this.data.strokes, "stroke"); copy(this.data.shapes, "shape"); copy(this.data.badges, "badge");
		copy(this.data.texts, "text"); copy(this.data.tables, "table"); copy(this.data.embeds, "embed");
		this.save();
		this.goToDocumentPage(page.id);
	}

	/** Puts a page at another place of the notebook; the one on screen stays on screen. */
	moveDocumentPage(id: string, to: number): void {
		const from = this.data.pages.findIndex(page => page.id === id);
		const target = clamp(to, 0, this.data.pages.length - 1);
		if (from < 0 || from === target) return;
		this.syncActivePageMeta();
		this.history.push();
		const [page] = this.data.pages.splice(from, 1);
		this.data.pages.splice(target, 0, page);
		panelHooks(this.workspaceEl).__refreshPages?.();
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.refreshTagSummary();
		this.save();
	}

	drawPageThumbnail(id: string, canvas: HTMLCanvasElement, width: number, height: number): void {
		const page = this.data.pages.find(item => item.id === id);
		if (!page) return;
		// The page on screen carries its paper on the document until it is put away.
		const shown = id === this.data.activePageId ? { ...page, backgroundColor: this.data.backgroundColor, background: this.data.background } : page;
		drawPageThumbnail(canvas, shown, this.data, width, height);
	}

	goToDocumentPage(id: string): void {
		const page = this.data.pages.find(item => item.id === id);
		if (!page || page.id === this.data.activePageId) return;
		this.commitTextEditor();
		this.syncActivePageMeta();
		this.applyPageMeta(page);
		this.clearSelection(false);
		this.closeSearch();
		this.hideHoverTooltip();
		this.hideFormatBar();
		this.renderAll();
		this.updateBackground();
		this.syncToolbar();
		panelHooks(this.workspaceEl).__refreshTitle?.();
		panelHooks(this.workspaceEl).__refreshPages?.();
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.refreshTagSummary();
		this.save();
	}

	renameDocumentPage(id: string, title: string): void {
		const page = this.data.pages.find(item => item.id === id);
		const clean = title.trim().slice(0, 80);
		if (!page || !clean || page.title === clean) return;
		this.history.push();
		page.title = clean;
		panelHooks(this.workspaceEl).__refreshTitle?.();
		panelHooks(this.workspaceEl).__refreshPages?.();
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.refreshTagSummary();
		this.save();
	}

	deleteDocumentPage(id: string): void {
		if (this.data.pages.length <= 1) {
			new Notice(tr("La libreta debe conservar al menos una página."));
			return;
		}
		const index = this.data.pages.findIndex(page => page.id === id);
		if (index < 0) return;
		this.commitTextEditor();
		this.syncActivePageMeta();
		this.history.push();
		const wasActive = id === this.data.activePageId;
		this.data.pages.splice(index, 1);
		this.data.strokes = this.data.strokes.filter(item => item.pageId !== id);
		this.data.shapes = this.data.shapes.filter(item => item.pageId !== id);
		this.data.badges = this.data.badges.filter(item => item.pageId !== id);
		this.data.texts = this.data.texts.filter(item => item.pageId !== id);
		this.data.tables = this.data.tables.filter(item => item.pageId !== id);
		this.data.embeds = this.data.embeds.filter(item => item.pageId !== id);
		this.data.bookmarks = this.data.bookmarks.filter(item => item.pageId !== id);
		if (wasActive) this.applyPageMeta(this.data.pages[Math.min(index, this.data.pages.length - 1)]);
		this.clearSelection(false);
		this.closeSearch();
		this.renderAll();
		this.updateBackground();
		this.syncToolbar();
		panelHooks(this.workspaceEl).__refreshTitle?.();
		panelHooks(this.workspaceEl).__refreshPages?.();
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.refreshTagSummary();
		this.save();
		new Notice(tr("Página eliminada. Puedes recuperarla con Ctrl+Z."));
	}

	/**
	 * Saves the current view at once, without a dialog in the way: the new
	 * bookmark opens in the list with its name selected so typing renames it.
	 */
	addViewportBookmark(): void {
		const label = tr("Sección {p0}", { p0: this.data.bookmarks.length + 1 });
		const c = this.getViewportCenterScene();
		this.history.push();
		const bookmark: ViewportBookmark = { id: genId("bookmark"), pageId: this.data.activePageId, label, x: c.x, y: c.y, scale: this.data.viewTransform.scale };
		this.data.bookmarks.push(bookmark);
		this.renderBookmarkMarkers();
		panelHooks(this.workspaceEl).__refreshBookmarks?.(bookmark.id);
		this.save();
	}

	renameViewportBookmark(id: string, label: string): void {
		const bookmark = this.data.bookmarks.find(item => item.id === id);
		if (!bookmark || !label.trim()) return;
		this.history.push();
		bookmark.label = label.trim();
		this.renderBookmarkMarkers();
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.save();
	}

	deleteViewportBookmark(id: string): void {
		const bookmark = this.data.bookmarks.find(item => item.id === id);
		if (!bookmark) return;
		this.history.push();
		this.data.bookmarks.remove(bookmark);
		this.renderBookmarkMarkers();
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.save();
	}

	goToViewportBookmark(id: string): void {
		const bookmark = this.data.bookmarks.find(item => item.id === id);
		if (!bookmark) return;
		const pageId = bookmark.pageId ?? this.data.activePageId;
		if (pageId !== this.data.activePageId) this.goToDocumentPage(pageId);
		windowOf(this.workspaceEl).requestAnimationFrame(() => this.panToScene(bookmark.x, bookmark.y, bookmark.scale));
	}

	private panToScene(sceneX: number, sceneY: number, targetScale = this.data.viewTransform.scale): void {
		const rect = this.workspaceEl.getBoundingClientRect();
		const start = { ...this.data.viewTransform };
		const scale = clamp(targetScale, MIN_SCALE, MAX_SCALE);
		const target = { x: rect.width / 2 - sceneX * scale, y: rect.height / 2 - sceneY * scale, scale };
		const started = performance.now();
		const duration = 320;
		const animate = () => {
			// Not the time the frame brings: each window counts from its own start.
			const t = Math.min(1, (performance.now() - started) / duration);
			const eased = 1 - Math.pow(1 - t, 3);
			this.data.viewTransform.x = start.x + (target.x - start.x) * eased;
			this.data.viewTransform.y = start.y + (target.y - start.y) * eased;
			this.data.viewTransform.scale = start.scale + (target.scale - start.scale) * eased;
			this.applyStageTransform();
			this.renderer.renderAll(this.pageStrokes, this.pageShapes, this.data.viewTransform);
			if (t < 1) windowOf(this.workspaceEl).requestAnimationFrame(animate);
			else {
				this.syncToolbar();
				this.save();
			}
		};
		windowOf(this.workspaceEl).requestAnimationFrame(animate);
	}

	/**
	 * Pictures of every formula on the page, taken from the boxes on screen, in
	 * ink colour: the export page is white whatever the board looks like.
	 */
	private async rasterizeFormulas(doc: OneNoteDocument): Promise<Map<string, RasterImage>> {
		const out = new Map<string, RasterImage>();
		for (const tb of doc.texts) {
			// A sentence with $…$ in it: the whole box as a picture, so the
			// maths prints typeset among its words. Turned boxes keep their text.
			if (tb.variant !== "math" && tb.variant !== "code" && !tb.rotation) {
				const el = this.pageElement(tb.id);
				if (el?.querySelector("mjx-container")) {
					const image = await rasterizeTextBox(el, "#111827");
					if (image) out.set(tb.id, image);
				}
				continue;
			}
			if (tb.variant !== "math") continue;
			const box = this.domLayerEl.querySelector<HTMLElement>(`.notelens-math-block[data-id="${tb.id}"]`);
			const math = box?.querySelector<HTMLElement>("mjx-container");
			if (!math) continue;
			const image = await rasterizeMath(math, "#111827");
			if (image) out.set(tb.id, { ...image, dx: math.offsetLeft, dy: math.offsetTop });
		}
		return out;
	}

	async exportA4Pdf(): Promise<void> {
		try {
			const page = this.activePageDocument();
			const bytes = createA4Pdf(page, this.getViewportSceneBounds(), await this.rasterizeFormulas(page));
			const stamp = localStamp();
			const base = `NoteLens-${stamp}.pdf`;
			let path = base;
			try {
				path = await this.app.fileManager.getAvailablePathForAttachment(base, this.file?.path ?? "");
			} catch { /* use vault root when no attachment folder is configured */ }
			const parent = path.split("/").slice(0, -1).join("/");
			if (parent && !this.app.vault.getFolderByPath(parent)) {
				await this.app.vault.createFolder(parent).catch(() => { /* folder already exists */ });
			}
			const saved = await this.app.vault.createBinary(path, bytes);
			new Notice(tr("PDF A4 creado: {p0}", { p0: saved.name }));
			void this.app.workspace.openLinkText(saved.path, this.file?.path ?? "", true);
		} catch (error) {
			console.error("NoteLens: PDF export failed", error);
			new Notice(tr("No se pudo exportar el PDF A4."));
		}
	}

	async exportSharePackage(): Promise<void> {
		try {
			new Notice(tr("Preparando paquete editable de NoteLens..."));
			this.syncActivePageMeta();
			const title = this.file?.basename ?? "Pizarra NoteLens";
			const result = await buildSharePackage(this.app, this.data, title);
			const name = `${title.replace(/[\\/:*?"<>|]/g, "-") || "Pizarra NoteLens"}.nlshare`;
			let path = name;
			try {
				path = await this.app.fileManager.getAvailablePathForAttachment(name, this.file?.path ?? "");
			} catch { /* place it in the vault root when attachments are not configured */ }
			const parent = path.split("/").slice(0, -1).join("/");
			if (parent && !this.app.vault.getFolderByPath(parent)) {
				await this.app.vault.createFolder(parent).catch(() => { /* folder already exists */ });
			}
			const saved = await this.app.vault.createBinary(path, result.bytes);
			const skipped = result.skippedAssets.length ? ` (${result.skippedAssets.length} adjunto(s) no disponible(s))` : "";
			new Notice(tr("Paquete editable creado: {p0}{p1}", { p0: saved.name, p1: skipped }));
		} catch (error) {
			console.error("NoteLens: share export failed", error);
			new Notice(tr("No se pudo crear el paquete para compartir."));
		}
	}

	async importSharePackage(): Promise<void> {
		const picker = createEl("input");
		picker.type = "file";
		picker.accept = ".nlshare,application/zip,application/x-notelens";
		picker.onchange = async () => {
			const source = picker.files?.[0];
			if (!source) return;
			try {
				new Notice(tr("Importando pizarra editable de NoteLens..."));
				const result = await importShareArchive(this.app, source, this.file?.parent?.path ?? "");
				const missing = result.missingAssets.length ? ` (${result.missingAssets.length} adjunto(s) no se pudieron recuperar)` : "";
				new Notice(tr("Pizarra importada: {p0}{p1}", { p0: result.file.basename, p1: missing }));
				const leaf = this.app.workspace.getLeaf(true);
				await leaf.openFile(result.file);
			} catch (error) {
				console.error("NoteLens: share import failed", error);
				new Notice(tr("No se pudo importar el paquete de NoteLens."));
			}
		};
		picker.click();
	}

	/** Translate button: opens the floating translator, preloaded with the selection or the box being edited. */
	translateText(): void {
		this.translator?.open();
		this.closeOtherPanelsIfNarrow("translator");
		this.syncToolbar();
	}

	setTranslateLanguages(from: string, to: string): void {
		this.plugin.settings.translateFrom = from;
		this.plugin.settings.translateTo = to;
		void this.plugin.saveSettings();
	}

	getTranslationSource(): TranslationSource {
		const editor = this.activeTextEditor;
		if (editor) return { text: this.editorPlainText(editor), kind: "editor", count: 1 };
		const targets = this.translatableSelection();
		if (targets.length) return { text: targets.map(t => t.text).join("\n\n"), kind: "selection", count: targets.length };
		return { text: "", kind: "none", count: 0 };
	}

	private translatableSelection(): TextBox[] {
		return this.data.texts.filter(t => this.selTexts.has(t.id) && t.variant !== "code" && t.variant !== "math" && t.text.trim());
	}

	replaceTranslationTarget(text: string): void {
		const editor = this.activeTextEditor;
		if (editor) {
			this.pushEditSession();
			if (editor.instanceOf(HTMLTextAreaElement)) {
				editor.value = text;
				editor.dispatchEvent(new Event("input"));
				return;
			}
			// A rich box: swap every word, which also reports the edit like typing does.
			editor.focus();
			const box = this.activeRichBox;
			if (box) this.editRich(box, editor, text, { from: 0, to: editableText(editor).length });
			return;
		}
		const targets = this.translatableSelection();
		if (targets.length === 0) { new Notice(tr("Selecciona el cuadro de texto que quieres sustituir.")); return; }
		this.history.push();
		if (targets.length === 1) {
			targets[0].text = text;
		} else {
			// Several boxes were joined with blank lines; hand each its own part when the count matches.
			const parts = text.split(/\n\s*\n/);
			targets.forEach((t, i) => { t.text = parts.length === targets.length ? parts[i].trim() : (i === 0 ? text : ""); });
		}
		this.renderAll();
		this.clearSelection(false);
		for (const t of targets) this.selTexts.add(t.id);
		this.renderSelectionBox();
		this.save();
	}

	addTranslationToBoard(text: string): void {
		this.history.push();
		const editorId = this.activeTextSourceEl?.getAttribute("data-id");
		const anchor = editorId ? this.data.texts.find(t => t.id === editorId) : this.translatableSelection()[0];
		const tb: TextBox = {
			id: genId("text"), pageId: this.data.activePageId, x: 0, y: 0, text, fontSize: this.textSize, color: anchor?.color ?? this.textColor,
			fontFamily: anchor?.fontFamily ?? this.textFont, variant: "text", autoWidth: true, h: 48
		};
		tb.w = anchor?.w ?? this.measureAutoWidth(tb);
		if (anchor) {
			const el = this.pageElement(anchor.id);
			tb.x = anchor.x;
			tb.y = anchor.y + (el?.offsetHeight ?? anchor.h ?? 48) + 12;
		} else {
			const at = this.getInsertionPoint(tb.w, tb.h ?? 48);
			tb.x = at.x;
			tb.y = at.y;
		}
		this.data.texts.push(tb);
		this.renderTextBox(tb);
		this.clearSelection(false);
		this.selTexts.add(tb.id);
		this.renderSelectionBox();
		this.save();
	}

	private getViewportSceneBounds(): { x: number; y: number; w: number; h: number } {
		const rect = this.workspaceEl.getBoundingClientRect();
		const vt = this.data.viewTransform;
		return { x: -vt.x / vt.scale, y: -vt.y / vt.scale, w: rect.width / vt.scale, h: rect.height / vt.scale };
	}

	private createStickyNoteAt(x: number, y: number, color = this.plugin.settings.defaultStickyColor || STICKY_COLORS[0]): void {
		this.createTextBoxAt(x, y, color);
	}

	private tableColumnWidths(table: CanvasTable): number[] {
		if (table.colWidths && table.colWidths.length === table.cols) return table.colWidths;
		return Array.from({ length: table.cols }, () => table.w / table.cols);
	}

	private tableRowHeights(table: CanvasTable): number[] {
		if (table.rowHeights && table.rowHeights.length === table.rows) return table.rowHeights;
		return Array.from({ length: table.rows }, () => Math.max(32, (table.h - 30) / table.rows));
	}

	private renderTable(table: CanvasTable): HTMLElement {
		// A table is filled in, not written over: it rides above the ink.
		const el = this.topLayerEl.createDiv({ cls: "notelens-table" });
		el.setAttr("data-id", table.id);
		el.style.left = `${table.x}px`;
		el.style.top = `${table.y}px`;
		el.style.width = `${table.w}px`;
		// At least as tall as it was made; taller when what is written needs it,
		// instead of cutting the last row off.
		el.style.minHeight = `${table.h}px`;
		el.style.transform = table.rotation ? `rotate(${table.rotation}deg)` : "";
		el.style.setProperty("--table-accent", tableAccent(table.color));
		el.toggleClass("is-striped", table.striped !== false);

		const header = el.createDiv({ cls: "notelens-table-header" });
		const titleWrap = header.createDiv({ cls: "notelens-table-name" });
		setIcon(titleWrap.createSpan({ cls: "notelens-table-icon" }), "table-2");
		const titleEl = titleWrap.createSpan({ cls: "notelens-table-title", text: table.title?.trim() || tr("Tabla") });
		titleEl.title = tr("Doble clic para renombrar la tabla");
		titleEl.addEventListener("dblclick", (event) => { event.stopPropagation(); this.renameTable(table, titleEl); });
		const controls = header.createDiv({ cls: "notelens-table-controls" });
		const control = (icon: string, title: string, action: () => void) => {
			const button = controls.createEl("button", { cls: "notelens-table-control" });
			setIcon(button, icon);
			button.title = tr(title);
			button.addEventListener("pointerdown", (event) => event.stopPropagation());
			button.onclick = (event) => { event.stopPropagation(); action(); };
		};
		const headerBtn = controls.createEl("button", { cls: "notelens-table-control" });
		setIcon(headerBtn, "heading");
		headerBtn.title = table.header ? tr("Quitar la fila de encabezado") : tr("Usar la primera fila como encabezado");
		headerBtn.toggleClass("active", !!table.header);
		headerBtn.addEventListener("pointerdown", (event) => event.stopPropagation());
		headerBtn.onclick = (event) => { event.stopPropagation(); this.history.push(); table.header = !table.header; this.renderAll(); this.save(); };
		control("palette", "Color de la tabla", () => this.showTableColors(table, controls));
		control("rows-3", "Añadir fila al final", () => this.insertTableRow(table, table.rows));
		control("columns-3", "Añadir columna al final", () => this.insertTableColumn(table, table.cols));
		control("bar-chart-3", "Crear un gráfico con estos datos", () => this.chartFromTable(table));
		control("trash-2", "Eliminar tabla", () => {
			this.history.push();
			this.data.tables.remove(table);
			el.remove();
			this.save();
		});

		header.addEventListener("pointerdown", (event) => {
			if (this.currentTool !== "select" || event.button !== 0) return;
			event.stopPropagation();
			event.preventDefault();
			this.routeElementDrag(event, "table", table.id);
		});

		const widths = this.tableColumnWidths(table);
		const heights = this.tableRowHeights(table);
		const grid = el.createDiv({ cls: "notelens-table-grid" });
		grid.style.gridTemplateColumns = widths.map(w => `${w}px`).join(" ");
		grid.style.gridTemplateRows = heights.map(h => `minmax(${h}px, auto)`).join(" ");
		const cells: HTMLTextAreaElement[] = [];
		// Numbers line up on the right, the way a column of figures is read.
		const numeric = (value: string) => /^\s*[-+−]?[\d.,\s]+(%|€|\$)?\s*$/.test(value) && /\d/.test(value);
		// A cell grows with what is written in it rather than scrolling.
		const fit = (input: HTMLTextAreaElement) => {
			input.setCssStyles({ minHeight: "0px" });
			if (input.scrollHeight > input.clientHeight + 1) input.style.minHeight = `${input.scrollHeight}px`;
		};
		for (let row = 0; row < table.rows; row++) {
			for (let col = 0; col < table.cols; col++) {
				const input = grid.createEl("textarea", { cls: "notelens-table-cell" });
				// One line tall to begin with (a textarea starts at two); fit() grows it.
				input.rows = 1;
				cells.push(input);
				const isHeader = !!table.header && row === 0;
				if (isHeader) input.addClass("is-header");
				if (table.headerColumn && col === 0) input.addClass("is-header-column");
				if (!isHeader && (row - (table.header ? 1 : 0)) % 2 === 1) input.addClass("is-alt-row");
				input.placeholder = isHeader && !(table.headerColumn && col === 0) ? tr("Encabezado") : "";
				input.value = cellText(table.cells, row, col);
				input.toggleClass("is-number", !isHeader && numeric(input.value));
				input.toggleClass("is-formula", isFormula(table.cells[row]?.[col]));
				// A cell that works something out shows the result, and its formula while it is being written.
				input.addEventListener("focus", () => { if (isFormula(table.cells[row][col])) input.value = table.cells[row][col]; });
				input.addEventListener("blur", () => {
					for (let r = 0; r < table.rows; r++) for (let c = 0; c < table.cols; c++) {
						const cell = cells[r * table.cols + c];
						const formula = isFormula(table.cells[r]?.[c]);
						if (!cell || (!formula && !cell.hasClass("is-formula"))) continue;
						cell.value = cellText(table.cells, r, c);
						cell.toggleClass("is-formula", formula);
						cell.toggleClass("is-number", !(table.header && r === 0) && numeric(cell.value));
					}
				});
				input.setAttr("aria-label", tr("Fila {p0}, columna {p1}", { p0: row + 1, p1: col + 1 }));
				input.addEventListener("pointerdown", (event) => event.stopPropagation());
				input.addEventListener("input", () => {
					table.cells[row][col] = input.value;
					input.toggleClass("is-number", !isHeader && numeric(input.value));
					fit(input);
					this.save();
				});
				// Tab walks the cells like a spreadsheet; Tab in the last one adds a row.
				input.addEventListener("keydown", (event) => {
					if (event.key !== "Tab") return;
					event.preventDefault();
					event.stopPropagation();
					const index = row * table.cols + col + (event.shiftKey ? -1 : 1);
					if (index >= 0 && index < cells.length) { cells[index].focus(); cells[index].select(); return; }
					if (index < cells.length) return;
					this.insertTableRow(table, table.rows);
					window.setTimeout(() => {
						const fresh = this.pageElement(table.id)?.querySelectorAll<HTMLTextAreaElement>(".notelens-table-cell");
						fresh?.[table.rows * table.cols - table.cols]?.focus();
					}, 0);
				});
				input.addEventListener("contextmenu", (event) => {
					event.preventDefault();
					event.stopPropagation();
					this.showTableCellMenu(event, table, row, col);
				});
			}
		}

		// Borders between columns and rows can be dragged, like in OneNote.
		let offset = 0;
		for (let col = 0; col < table.cols - 1; col++) {
			offset += widths[col];
			const handle = grid.createDiv({ cls: "notelens-table-col-handle" });
			handle.style.left = `${offset}px`;
			handle.title = tr("Arrastra para cambiar el ancho de la columna");
			handle.addEventListener("pointerdown", (event) => this.startTableColumnResize(event, table, col));
		}
		offset = 0;
		for (let row = 0; row < table.rows - 1; row++) {
			offset += heights[row];
			const handle = grid.createDiv({ cls: "notelens-table-row-handle" });
			handle.style.top = `${offset}px`;
			handle.title = tr("Arrastra para cambiar el alto de la fila");
			handle.addEventListener("pointerdown", (event) => this.startTableRowResize(event, table, row));
		}

		windowOf(this.workspaceEl).requestAnimationFrame(() => { for (const input of cells) fit(input); });

		const resize = el.createDiv({ cls: "notelens-table-resize" });
		resize.title = tr("Redimensionar tabla");
		resize.addEventListener("pointerdown", (event) => this.startTableResize(event, table, el));
		el.addEventListener("dblclick", (event) => {
			if (this.currentTool !== "select") return;
			event.stopPropagation();
			this.selectAt(this.getSceneCoords(event.clientX, event.clientY), table.id);
		});
		el.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			this.showTableCellMenu(event, table, -1, -1);
		});
		return el;
	}

	/** A row of colour swatches under the table's header, plus the striped-rows switch. */
	private showTableColors(table: CanvasTable, anchor: HTMLElement): void {
		const host = anchor.closest(".notelens-table");
		if (!host) return;
		host.querySelector(".notelens-table-colors")?.remove();
		const pop = host.createDiv({ cls: "notelens-table-colors" });
		pop.addEventListener("pointerdown", (event) => event.stopPropagation());
		for (const [id, name] of TABLE_COLORS) {
			const swatch = pop.createEl("button", { cls: "notelens-table-swatch" });
			swatch.style.setProperty("--swatch", tableAccent(id));
			swatch.title = tr(name);
			swatch.setAttr("aria-label", tr(name));
			swatch.toggleClass("is-active", (table.color ?? "sky") === id);
			swatch.addEventListener("click", (event) => {
				event.stopPropagation();
				this.history.push();
				table.color = id;
				this.renderAll();
				this.save();
			});
		}
		const stripes = pop.createEl("button", { cls: "notelens-table-stripes", text: tr("Filas alternas") });
		stripes.toggleClass("is-active", table.striped !== false);
		stripes.addEventListener("click", (event) => {
			event.stopPropagation();
			this.history.push();
			table.striped = table.striped === false;
			this.renderAll();
			this.save();
		});
		const win = windowOf(this.workspaceEl);
		const close = (event: PointerEvent) => {
			if (pop.contains(event.target as Node | null)) return;
			pop.remove();
			win.removeEventListener("pointerdown", close, true);
		};
		window.setTimeout(() => win.addEventListener("pointerdown", close, true), 0);
	}

	private showTableCellMenu(event: MouseEvent, table: CanvasTable, row: number, col: number): void {
		const menu = new Menu();
		if (row >= 0) {
			menu.addItem(item => item.setTitle(tr("Insertar fila arriba")).setIcon("arrow-up-to-line").onClick(() => this.insertTableRow(table, row)));
			menu.addItem(item => item.setTitle(tr("Insertar fila debajo")).setIcon("arrow-down-to-line").onClick(() => this.insertTableRow(table, row + 1)));
			menu.addItem(item => item.setTitle(tr("Insertar columna a la izquierda")).setIcon("arrow-left-to-line").onClick(() => this.insertTableColumn(table, col)));
			menu.addItem(item => item.setTitle(tr("Insertar columna a la derecha")).setIcon("arrow-right-to-line").onClick(() => this.insertTableColumn(table, col + 1)));
			menu.addSeparator();
			menu.addItem(item => item.setTitle(tr("Eliminar esta fila")).setIcon("minus").onClick(() => this.deleteTableRow(table, row)));
			menu.addItem(item => item.setTitle(tr("Eliminar esta columna")).setIcon("minus").onClick(() => this.deleteTableColumn(table, col)));
			menu.addSeparator();
		}
		menu.addItem(item => item.setTitle(tr(table.header ? "Quitar fila de encabezado" : "Primera fila como encabezado")).setIcon("heading").onClick(() => {
			this.history.push();
			table.header = !table.header;
			this.renderAll();
			this.save();
		}));
		menu.addItem(item => item.setTitle(tr(table.headerColumn ? "Quitar columna de encabezado" : "Primera columna como encabezado")).setIcon("panel-left").onClick(() => {
			this.history.push();
			table.headerColumn = !table.headerColumn;
			this.renderAll();
			this.save();
		}));
		menu.addItem(item => item.setTitle(tr("Repartir columnas por igual")).setIcon("columns-3").onClick(() => {
			this.history.push();
			table.colWidths = undefined;
			table.rowHeights = undefined;
			this.renderAll();
			this.save();
		}));
		menu.addItem(item => item.setTitle(tr("Renombrar tabla")).setIcon("pencil").onClick(() => {
			const titleEl = this.pageElement(table.id)?.querySelector<HTMLElement>(".notelens-table-title") ?? null;
			if (titleEl) this.renameTable(table, titleEl);
		}));
		if (col >= 0) {
			menu.addSeparator();
			menu.addItem(item => item.setTitle(tr("Ordenar por esta columna, de menor a mayor")).setIcon("arrow-up-narrow-wide").onClick(() => this.sortTable(table, col, false)));
			menu.addItem(item => item.setTitle(tr("Ordenar por esta columna, de mayor a menor")).setIcon("arrow-down-wide-narrow").onClick(() => this.sortTable(table, col, true)));
			menu.addItem(item => item.setTitle(tr("Sumar esta columna debajo")).setIcon("sigma").onClick(() => this.totalTableColumn(table, col, getLocale() === "es" ? "=suma" : "=sum")));
			menu.addItem(item => item.setTitle(tr("Media de esta columna debajo")).setIcon("divide").onClick(() => this.totalTableColumn(table, col, getLocale() === "es" ? "=media" : "=average")));
			menu.addSeparator();
		}
		menu.addItem(item => item.setTitle(tr("Copiar como tabla de Markdown")).setIcon("clipboard-copy").onClick(() => {
			void navigator.clipboard.writeText(toMarkdownTable(table.cells)).then(() => new Notice(tr("Tabla copiada como Markdown.")), () => new Notice(tr("No se pudo copiar.")));
		}));
		menu.addItem(item => item.setTitle(tr("Crear gráfico con estos datos")).setIcon("bar-chart-3").onClick(() => this.chartFromTable(table)));
		menu.addSeparator();
		menu.addItem(item => item.setTitle(tr("Eliminar tabla")).setIcon("trash-2").onClick(() => {
			this.history.push();
			this.data.tables.remove(table);
			this.renderAll();
			this.save();
		}));
		menu.showAtMouseEvent(event);
	}

	private sortTable(table: CanvasTable, col: number, descending: boolean): void {
		const first = table.header ? 1 : 0;
		// A last row that adds up the others is not one of them.
		const last = table.cells[table.rows - 1]?.some(isFormula) ? table.rows - 1 : table.rows;
		const order = sortRows(table.cells, Array.from({ length: last - first }, (_, i) => first + i), col, descending);
		this.history.push();
		const rows = order.map(row => table.cells[row]), heights = order.map(row => table.rowHeights?.[row]);
		rows.forEach((cells, i) => { table.cells[first + i] = cells; });
		if (table.rowHeights) heights.forEach((h, i) => { if (h !== undefined) table.rowHeights![first + i] = h; });
		this.renderAll();
		this.save();
	}

	/** Writes a formula under the column: in the row of totals if there is one, or in a new one. */
	private totalTableColumn(table: CanvasTable, col: number, formula: string): void {
		const last = table.cells[table.rows - 1];
		const free = last && !last[col]?.trim() && (last.some(isFormula) || last.every(cell => !cell.trim()));
		if (free) this.history.push();
		else {
			if (table.rows >= 40) return;
			this.insertTableRow(table, table.rows);
		}
		const row = table.cells[table.rows - 1];
		row[col] = formula;
		if (col > 0 && !row[0]?.trim()) row[0] = formula.startsWith("=su") ? tr("Total") : tr("Media");
		this.renderAll();
		this.save();
	}

	private insertTableRow(table: CanvasTable, at: number): void {
		if (table.rows >= 40) return;
		this.history.push();
		const heights = this.tableRowHeights(table);
		const index = clamp(at, 0, table.rows);
		table.cells.splice(index, 0, Array.from({ length: table.cols }, () => ""));
		heights.splice(index, 0, 36);
		table.rows++;
		table.rowHeights = heights;
		table.h = 30 + heights.reduce((n, h) => n + h, 0);
		this.renderAll();
		this.save();
	}

	private insertTableColumn(table: CanvasTable, at: number): void {
		if (table.cols >= 24) return;
		this.history.push();
		const widths = this.tableColumnWidths(table);
		const index = clamp(at, 0, table.cols);
		for (const row of table.cells) row.splice(index, 0, "");
		const width = clamp(table.w / (table.cols + 1), 60, 240);
		widths.splice(index, 0, width);
		table.cols++;
		table.colWidths = widths;
		table.w = widths.reduce((n, w) => n + w, 0);
		this.renderAll();
		this.save();
	}

	private deleteTableRow(table: CanvasTable, row: number): void {
		if (table.rows <= 1) return;
		this.history.push();
		const heights = this.tableRowHeights(table);
		table.cells.splice(row, 1);
		heights.splice(row, 1);
		table.rows--;
		table.rowHeights = heights;
		table.h = 30 + heights.reduce((n, h) => n + h, 0);
		this.renderAll();
		this.save();
	}

	private deleteTableColumn(table: CanvasTable, col: number): void {
		if (table.cols <= 1) return;
		this.history.push();
		const widths = this.tableColumnWidths(table);
		for (const row of table.cells) row.splice(col, 1);
		widths.splice(col, 1);
		table.cols--;
		table.colWidths = widths;
		table.w = widths.reduce((n, w) => n + w, 0);
		this.renderAll();
		this.save();
	}

	private startTableColumnResize(event: PointerEvent, table: CanvasTable, col: number): void {
		event.stopPropagation();
		event.preventDefault();
		this.history.push();
		const widths = [...this.tableColumnWidths(table)];
		const startX = event.clientX;
		const scale = this.data.viewTransform.scale;
		const el = this.pageElement(table.id);
		const grid = el?.querySelector<HTMLElement>(".notelens-table-grid");
		const win = windowOf(this.workspaceEl);
		const onMove = (move: PointerEvent) => {
			const delta = (move.clientX - startX) / scale;
			const next = [...widths];
			next[col] = clamp(widths[col] + delta, 40, 800);
			table.colWidths = next;
			table.w = next.reduce((n, w) => n + w, 0);
			if (grid) grid.style.gridTemplateColumns = next.map(w => `${w}px`).join(" ");
			if (el) el.style.width = `${table.w}px`;
			this.renderSelectionBox();
		};
		const onUp = () => {
			win.removeEventListener("pointermove", onMove, { capture: true });
			win.removeEventListener("pointerup", onUp, { capture: true });
			this.renderAll();
			this.save();
		};
		win.addEventListener("pointermove", onMove, { capture: true });
		win.addEventListener("pointerup", onUp, { capture: true });
	}

	private startTableRowResize(event: PointerEvent, table: CanvasTable, row: number): void {
		event.stopPropagation();
		event.preventDefault();
		this.history.push();
		const heights = [...this.tableRowHeights(table)];
		const startY = event.clientY;
		const scale = this.data.viewTransform.scale;
		const el = this.pageElement(table.id);
		const grid = el?.querySelector<HTMLElement>(".notelens-table-grid");
		const win = windowOf(this.workspaceEl);
		const onMove = (move: PointerEvent) => {
			const delta = (move.clientY - startY) / scale;
			const next = [...heights];
			next[row] = clamp(heights[row] + delta, 28, 600);
			table.rowHeights = next;
			table.h = 30 + next.reduce((n, h) => n + h, 0);
			if (grid) grid.style.gridTemplateRows = next.map(h => `minmax(${h}px, auto)`).join(" ");
			if (el) el.style.height = `${table.h}px`;
			this.renderSelectionBox();
		};
		const onUp = () => {
			win.removeEventListener("pointermove", onMove, { capture: true });
			win.removeEventListener("pointerup", onUp, { capture: true });
			this.renderAll();
			this.save();
		};
		win.addEventListener("pointermove", onMove, { capture: true });
		win.addEventListener("pointerup", onUp, { capture: true });
	}

	private startTableResize(event: PointerEvent, table: CanvasTable, el: HTMLElement): void {
		event.stopPropagation();
		event.preventDefault();
		this.history.push();
		const startX = event.clientX;
		const startY = event.clientY;
		const startW = table.w;
		const startH = table.h;
		const widths = [...this.tableColumnWidths(table)];
		const heights = [...this.tableRowHeights(table)];
		const scale = this.data.viewTransform.scale;
		const grid = el.querySelector<HTMLElement>(".notelens-table-grid");
		const win = windowOf(this.workspaceEl);
		const onMove = (move: PointerEvent) => {
			table.w = clamp(startW + (move.clientX - startX) / scale, 220, 1400);
			table.h = clamp(startH + (move.clientY - startY) / scale, 120, 1200);
			// Columns and rows keep their proportions while the whole table scales.
			table.colWidths = widths.map(w => w * table.w / startW);
			table.rowHeights = heights.map(h => h * (table.h - 30) / Math.max(1, startH - 30));
			if (grid) {
				grid.style.gridTemplateColumns = table.colWidths.map(w => `${w}px`).join(" ");
				grid.style.gridTemplateRows = table.rowHeights.map(h => `minmax(${h}px, auto)`).join(" ");
			}
			el.style.width = `${table.w}px`;
			el.style.minHeight = `${table.h}px`;
			this.renderSelectionBox();
		};
		const onUp = () => {
			win.removeEventListener("pointermove", onMove, { capture: true });
			win.removeEventListener("pointerup", onUp, { capture: true });
			this.renderAll();
			this.save();
		};
		win.addEventListener("pointermove", onMove, { capture: true });
		win.addEventListener("pointerup", onUp, { capture: true });
	}

	// ------------------------------------------------------------------
	// Charts
	// ------------------------------------------------------------------

	insertChart(): void {
		new ChartEditorModal(this.app, DEFAULT_CHART, (spec) => this.placeChart(spec)).open();
	}

	/** Inline rename of a table: the header label turns into an input; Enter saves, Esc cancels. */
	private renameTable(table: CanvasTable, titleEl: HTMLElement): void {
		const input = createEl("input", { cls: "notelens-table-rename", type: "text", value: table.title?.trim() || "Tabla" });
		titleEl.replaceWith(input);
		for (const type of ["pointerdown", "pointerup", "dblclick"]) input.addEventListener(type, (event) => event.stopPropagation());
		let done = false;
		const finish = (commit: boolean) => {
			if (done) return;
			done = true;
			const label = input.value.trim();
			if (commit && label && label !== (table.title ?? "Tabla")) {
				this.history.push();
				table.title = label === "Tabla" ? undefined : label;
				this.save();
			}
			titleEl.setText(table.title?.trim() || "Tabla");
			input.replaceWith(titleEl);
		};
		input.addEventListener("keydown", (event) => {
			event.stopPropagation();
			if (event.key === "Enter") { event.preventDefault(); finish(true); }
			else if (event.key === "Escape") { event.preventDefault(); finish(false); }
		});
		input.addEventListener("blur", () => finish(true));
		input.focus();
		input.select();
	}

	private chartFromTable(table: CanvasTable): void {
		const spec = specFromTable(table);
		if (table.title?.trim()) spec.title = table.title.trim();
		new ChartEditorModal(this.app, spec, (saved) => this.placeChart(saved, { x: table.x, y: table.y + table.h + 16 })).open();
	}

	private placeChart(spec: ChartData, at?: { x: number; y: number }): void {
		this.history.push();
		const size = { w: 460, h: 300 };
		const pos = at ?? this.getInsertionPoint(size.w, size.h);
		const embed: Embed = { id: genId("embed"), pageId: this.data.activePageId, kind: "chart", src: "chart", chart: spec, x: pos.x, y: pos.y, w: size.w, h: size.h };
		this.data.embeds.push(embed);
		renderEmbedFrame(this, this.layerFor(embed), embed);
		this.clearSelection(false);
		this.selEmbeds.add(embed.id);
		this.renderSelectionBox();
		this.save();
	}

	editChart(embed: Embed): void {
		new ChartEditorModal(this.app, embed.chart ?? DEFAULT_CHART, (spec) => {
			this.history.push();
			embed.chart = spec;
			this.pageElement(embed.id)?.remove();
			renderEmbedFrame(this, this.layerFor(embed), embed);
			this.renderSelectionBox();
			this.save();
		}).open();
	}

	private renderTextBox(tb: TextBox): HTMLElement {
		const el = this.layerForText(tb).createDiv({ cls: "onenote-textbox" });
		if (tb.stickyColor) el.addClass("notelens-sticky-note");
		if (tb.variant === "code") {
			el.addClass("notelens-code-block");
			el.setAttr("data-language", tb.language || "plaintext");
		}
		if (tb.variant === "math") el.addClass("notelens-math-block");
		el.setAttr("data-id", tb.id);
		el.style.left = `${tb.x}px`;
		el.style.top = `${tb.y}px`;
		el.style.transform = tb.rotation
			? `rotate(${tb.rotation}deg)`
			: tb.stickyColor ? `rotate(var(--sticky-tilt, 0deg))` : "";
		el.contentEditable = "false";
		el.setAttr("role", "textbox");
		// Styles first: a run only writes down what it changes about the box.
		this.applyTextStyles(el, tb);
		this.paintTextContent(el, tb);
		this.syncFittedSize(el, tb);

		this.attachBoxChrome(el, tb);

		el.addEventListener("pointerdown", (e) => {
			if (this.currentTool === "select" && e.button === 0) {
				e.stopPropagation();
				e.preventDefault();
				this.routeElementDrag(e, "text", tb.id);
			} else if (this.currentTool === "text" && e.button === 0) {
				e.stopPropagation();
				e.preventDefault();
				this.beginTextEdit(tb, el);
			}
		});

		// Double-click edits with any tool that lets the box receive the pointer
		// (select or text). A single click with the select tool selects or drags it.
		el.addEventListener("dblclick", (e) => {
			e.stopPropagation();
			e.preventDefault();
			this.beginTextEdit(tb, el);
		});

		el.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });

		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const menu = new Menu();
			menu.addItem(item => item
				.setTitle(tr("Eliminar cuadro de texto"))
				.setIcon("trash")
				.onClick(() => {
					this.history.push();
					this.hideFormatBar();
					el.remove();
					this.data.texts.remove(tb);
					this.save();
				}));
			menu.showAtMouseEvent(e);
		});

		return el;
	}

	/**
	 * Writing on a phone. The tap that makes a box is also what raises the
	 * keyboard, so the focus has to survive the rest of that gesture; and the
	 * keyboard then covers the bottom half of the screen, which is exactly where
	 * a box tapped low on the board sits. The board slides up so what is being
	 * written stays in sight, and slides back when the keyboard goes away.
	 */
	/**
	 * Shows the board raised over a keyboard without moving the canvas element:
	 * the ink, the DOM layer, the page background and the pointer maths all take
	 * the same offset, so nothing is left unpainted and a touch still lands where
	 * it looks. The document never learns about it.
	 */
	private setKeyboardLift(lift: number): void {
		const next = Number.isFinite(lift) ? Math.max(0, lift) : 0;
		if (next === this.keyboardLift) return;
		this.keyboardLift = next;
		this.renderer.setLift(next);
		this.applyStageTransform();
		this.renderInk();
	}

	private keepEditorUsableOnTouch(editor: HTMLElement): void {
		this.stopMobileEditor?.();
		if (!Platform.isMobile) return;
		// The docked bar sits on the bottom edge of the board, so the room the box
		// needs is what is left above it, not the whole board.
		this.stopMobileEditor = trackMobileEditor(
			editor,
			lift => this.setKeyboardLift(lift),
			this.workspaceEl,
			() => this.formatBarEl?.classList.contains("is-docked") ? this.formatBarEl.offsetHeight + 8 : 0
		);
	}

	private beginTextEdit(tb: TextBox, el: HTMLElement): void {
		if (this.activeTextSourceEl === el && this.activeTextEditor) {
			this.activeTextEditor.focus({ preventScroll: true });
			return;
		}
		this.commitTextEditor();
		this.hideTextPlacementHint();
		this.editSessionPushed = false;
		// Prose is edited as it will look; code and formulas keep their source.
		if (tb.variant !== "code" && tb.variant !== "math") { this.beginRichEdit(tb, el); return; }
		const editor = this.layerForText(tb).createEl("textarea", { cls: "notelens-text-editor" });
		if (tb.variant === "code") {
			editor.addClass("notelens-code-editor");
			editor.setAttr("wrap", "off");
			editor.spellcheck = false;
			editor.placeholder = tr("Escribe o pega código. Tab indenta, Ctrl+Enter termina.");
		}
		if (tb.variant === "math") {
			editor.addClass("notelens-math-editor");
			editor.placeholder = tr("Escribe como en la calculadora: x^2/2 + sqrt(x), sum_(i=1)^n i, int_0^1 x^2 dx, [[a,b],[c,d]]. También vale LaTeX.");
			this.mathPreviewEl = this.domLayerEl.createDiv({ cls: "notelens-math-preview" });
			this.mathPreviewEl.style.left = `${tb.x}px`;
			this.mathPreviewEl.style.top = `${tb.y + (tb.h ?? 60) + 8}px`;
			this.mathPreviewEl.style.minWidth = `${tb.w ?? 320}px`;
		}
		editor.value = tb.text;
		editor.style.left = `${tb.x}px`;
		editor.style.top = `${tb.y}px`;
		this.applyTextStyles(editor, tb);
		if (tb.variant === "math") {
			editor.style.width = `${Math.max(320, tb.w ?? 320)}px`;
			this.refreshMathPreview(tb);
		}
		editor.style.height = `${Math.max(tb.h ?? 48, editor.scrollHeight + 4)}px`;
		el.setCssStyles({ visibility: "hidden" });
		this.activeTextEditor = editor;
		this.activeTextSourceEl = el;
		const openedAt = performance.now();
		// Capture the full layout before focus can synchronously open the native keyboard.
		this.keepEditorUsableOnTouch(editor);
		editor.focus({ preventScroll: true });
		editor.setSelectionRange(editor.value.length, editor.value.length);
		editor.addEventListener("pointerdown", (e) => e.stopPropagation());
		editor.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
		editor.addEventListener("input", () => {
			this.pushEditSession();
			tb.text = editor.value;
			if (tb.variant === "math") this.refreshMathPreview(tb);
			if (tb.autoWidth) {
				tb.w = this.measureAutoWidth(tb);
				editor.style.width = `${tb.w}px`;
			}
			editor.setCssStyles({ height: "auto" });
			tb.h = Math.max(48, editor.scrollHeight + 4);
			editor.style.height = `${tb.h}px`;
			this.save();
		});
		editor.addEventListener("keydown", (e) => {
			if (e.isComposing || e.key === "Process") return;
			if (e.key === "Escape") {
				e.preventDefault();
				this.commitTextEditor();
			} else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
				e.preventDefault();
				// An explicit finish must not be mistaken for the short focus-steal guard used just after opening.
				this.commitTextEditor();
			} else if (e.key === "Tab") {
				// Tab must never leave the editor: it indents (Shift+Tab outdents).
				e.preventDefault();
				this.indentInEditor(editor, e.shiftKey, tb.variant === "code" ? "    " : "\t");
				editor.dispatchEvent(new Event("input"));
			} else if (e.key === "Enter" && tb.variant === "code" && !e.shiftKey) {
				e.preventDefault();
				this.newlineKeepingIndent(editor);
				editor.dispatchEvent(new Event("input"));
			} else if (e.key === "Enter" && tb.variant !== "code" && !e.shiftKey && continueList(editor)) {
				e.preventDefault();
				editor.dispatchEvent(new Event("input"));
			}
		});
		editor.addEventListener("blur", (event) => {
			const next = event.relatedTarget as Node | null;
			if (next && this.formatBarEl?.contains(next)) return;
			// A focus steal in the same click that opened the editor is not
			// the user leaving: take the focus back instead of committing.
			if (!next && editor.isConnected && performance.now() - openedAt < 250) {
				windowOf(this.workspaceEl).requestAnimationFrame(() => { if (this.activeTextEditor === editor) editor.focus({ preventScroll: true }); });
				return;
			}
			this.commitTextEditor();
		});
		this.showFormatBar(tb, editor);
	}

	/**
	 * Opens a text box for editing in place: the words carry their own weight,
	 * underline, colour and highlight while they are typed, because the box being
	 * edited is the same rich element the board paints.
	 */
	private beginRichEdit(tb: TextBox, el: HTMLElement): void {
		const editor = this.layerForText(tb).createDiv({ cls: "notelens-text-editor notelens-rich-editor" });
		editor.contentEditable = "true";
		editor.setAttr("role", "textbox");
		editor.setAttr("aria-multiline", "true");
		editor.setAttr("data-placeholder", tr("Escribe aquí"));
		editor.style.left = `${tb.x}px`;
		editor.style.top = `${tb.y}px`;
		this.applyTextStyles(editor, tb);
		this.fillRichEditor(editor, tb);
		editor.toggleClass("is-empty", !editableText(editor).trim());
		editor.style.height = `${Math.max(tb.h ?? 48, editor.scrollHeight + 4)}px`;
		el.setCssStyles({ visibility: "hidden" });
		this.activeTextEditor = editor;
		this.activeTextSourceEl = el;
		this.activeRichBox = tb;
		this.richPast = [];
		this.richFuture = [];
		this.richRememberedAt = Number.NEGATIVE_INFINITY;
		this.richPending = null;
		const openedAt = performance.now();
		// Native webviews may resize both viewports before focus() returns.
		this.keepEditorUsableOnTouch(editor);
		editor.focus({ preventScroll: true });
		const end = editableText(editor).length;
		selectOffsets(editor, end, end);

		editor.addEventListener("pointerdown", (e) => e.stopPropagation());
		editor.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
		editor.addEventListener("paste", (e) => {
			// The words only: pasted HTML would drag foreign fonts and colours onto the board.
			e.preventDefault();
			const text = e.clipboardData?.getData("text/plain") ?? "";
			if (text) this.editRich(tb, editor, text);
		});
		// Before, not after: an undo comes back to the box as it was.
		editor.addEventListener("beforeinput", () => this.rememberRich(tb, editor));
		editor.addEventListener("input", (e) => {
			this.pushEditSession();
			if (!(e as InputEvent).isComposing) this.applyPendingRichStyle(tb, editor);
			this.syncRichText(tb, editor);
			this.resizeRichEditor(tb, editor);
			this.save();
		});
		editor.addEventListener("keydown", (e) => this.richEditorKey(e, editor, tb));
		editor.addEventListener("blur", (event) => {
			const next = event.relatedTarget as Node | null;
			if (next && this.formatBarEl?.contains(next)) return;
			if (!next && editor.isConnected && performance.now() - openedAt < 250) {
				windowOf(this.workspaceEl).requestAnimationFrame(() => { if (this.activeTextEditor === editor) editor.focus({ preventScroll: true }); });
				return;
			}
			this.commitTextEditor();
		});
		this.showFormatBar(tb, editor);
	}

	/** Fills the editor with the runs of the box, or with what its old marks meant. */
	private fillRichEditor(editor: HTMLElement, tb: TextBox): void {
		editor.empty();
		const runs = tb.runs?.length ? tb.runs : runsFromInline(tb.text, tb.highlight || DEFAULT_TEXT_HIGHLIGHT);
		renderRuns(editor, runs, this.baseStyle(editor, tb), (parent, text) => paintEditable(parent, text));
		closeEditable(editor);
	}

	/** What the box looks like before any run overrides it. */
	private baseStyle(el: HTMLElement, tb: TextBox): BaseStyle {
		return {
			bold: !!tb.bold,
			italic: !!tb.italic,
			underline: !!tb.underline,
			strike: !!tb.strike,
			color: getComputedStyle(el).color
		};
	}

	/**
	 * Stores what is on screen. The runs are the truth; `text` keeps the same
	 * words with Markdown marks so search, the summary tools and the exports go
	 * on reading a box as text.
	 */
	private syncRichText(tb: TextBox, editor: HTMLElement): void {
		const runs = readRuns(editor, this.baseStyle(editor, tb));
		tb.runs = runs.length ? runs : undefined;
		tb.text = runs.length ? runsToMarked(runs) : "";
	}

	private resizeRichEditor(tb: TextBox, editor: HTMLElement): void {
		// A box the browser left a stray <br> in is still empty to the eye, so the
		// hint is decided by the words rather than by the markup.
		editor.toggleClass("is-empty", !editableText(editor).trim());
		if (tb.autoWidth) {
			tb.w = this.measureAutoWidth(tb);
			editor.style.width = `${tb.w}px`;
		}
		editor.setCssStyles({ height: "auto" });
		tb.h = Math.max(48, editor.scrollHeight + 4);
		editor.style.height = `${tb.h}px`;
	}

	private richEditorKey(e: KeyboardEvent, editor: HTMLElement, tb: TextBox): void {
		if (e.isComposing || e.key === "Process") return;
		const mod = e.ctrlKey || e.metaKey;
		const key = e.key.toLowerCase();
		if (e.key === "Escape" || (mod && e.key === "Enter")) {
			e.preventDefault();
			this.commitTextEditor();
			return;
		}
		// The box edits itself as runs, which the browser's undo cannot follow,
		// so Ctrl+Z belongs to the box rather than to the page behind it.
		if (mod && (key === "z" || key === "y")) {
			e.preventDefault();
			e.stopPropagation();
			this.stepRich(tb, editor, key === "z" && !e.shiftKey);
			return;
		}
		// Ctrl+B, Ctrl+I and Ctrl+U format through the same path as the toolbar,
		// and never reach Obsidian's own shortcuts behind the board.
		if (mod && !e.altKey && ["b", "i", "u"].includes(key)) {
			e.preventDefault();
			e.stopPropagation();
			this.formatRich(tb, editor, key === "b" ? "bold" : key === "i" ? "italic" : "underline");
			return;
		}
		if (e.key === "Tab") {
			e.preventDefault();
			this.editRich(tb, editor, "\t");
			return;
		}
		if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			if (!this.continueRichList(tb, editor)) this.editRich(tb, editor, "\n");
		}
	}

	/**
	 * Replaces a stretch of a rich box with `text`, as typing would: the new
	 * text wears the style it is typed into, and the caret lands after it.
	 */
	private editRich(tb: TextBox, editor: HTMLElement, text: string, range?: { from: number; to: number }, remember = true): void {
		const { from, to } = range ?? selectionOffsets(editor);
		if (remember) this.rememberRich(tb, editor, true);
		const runs = spliceRuns(readRuns(editor, this.baseStyle(editor, tb)), from, to, text);
		this.paintRich(tb, editor, runs, from + text.length, from + text.length);
	}

	/** Repaints a rich box from runs and puts the selection back where it was. */
	private paintRich(tb: TextBox, editor: HTMLElement, runs: TextRun[], from: number, to: number): void {
		tb.runs = runs.length ? runs : undefined;
		tb.text = runs.length ? runsToMarked(runs) : "";
		this.fillRichEditor(editor, tb);
		selectOffsets(editor, from, to);
		this.resizeRichEditor(tb, editor);
		this.save();
	}

	/**
	 * Keeps the box as it stands, so Ctrl+Z can come back to it. Typing is
	 * gathered into steps rather than remembered a letter at a time.
	 */
	private rememberRich(tb: TextBox, editor: HTMLElement, force = false): void {
		const now = performance.now();
		if (!force && now - this.richRememberedAt < 500) return;
		// A step taken for a command must not swallow the first keystroke after
		// it: typing that follows deserves an undo step of its own.
		this.richRememberedAt = force ? Number.NEGATIVE_INFINITY : now;
		const { from, to } = selectionOffsets(editor);
		this.richPast.push({ runs: readRuns(editor, this.baseStyle(editor, tb)), from, to });
		if (this.richPast.length > 120) this.richPast.shift();
		this.richFuture.length = 0;
	}

	/** Steps a rich box back, or forward again, through its own history. */
	private stepRich(tb: TextBox, editor: HTMLElement, back: boolean): void {
		const source = back ? this.richPast : this.richFuture;
		const destination = back ? this.richFuture : this.richPast;
		const snapshot = source.pop();
		if (!snapshot) return;
		const here = selectionOffsets(editor);
		destination.push({ runs: readRuns(editor, this.baseStyle(editor, tb)), from: here.from, to: here.to });
		this.richRememberedAt = performance.now();
		this.richPending = null;
		this.paintRich(tb, editor, snapshot.runs, snapshot.from, snapshot.to);
	}

	/** Dresses the text just typed in the style armed with nothing selected. */
	private applyPendingRichStyle(tb: TextBox, editor: HTMLElement): void {
		const pending = this.richPending;
		if (!pending) return;
		const caret = selectionOffsets(editor).from;
		this.richPending = null;
		if (caret <= pending.from) return;
		const runs = styleRange(readRuns(editor, this.baseStyle(editor, tb)), pending.from, caret, pending.change);
		this.paintRich(tb, editor, runs, caret, caret);
		// Carrying on typing carries on in the same style.
		this.richPending = { from: caret, change: pending.change };
	}

	/** Enter inside a list item starts the next one; on an empty item it leaves the list. */
	private continueRichList(tb: TextBox, editor: HTMLElement): boolean {
		const text = editableText(editor);
		const { from, to } = selectionOffsets(editor);
		if (from !== to) return false;
		const lineStart = text.lastIndexOf("\n", from - 1) + 1;
		const line = text.slice(lineStart, from);
		const kind = listKindOf(line);
		if (!kind) return false;
		if (!line.replace(LIST_PREFIX, "").trim()) {
			this.editRich(tb, editor, "", { from: lineStart, to: from });
			return true;
		}
		const indent = /^\s*/.exec(line)?.[0] ?? "";
		const numbered = kind === "number" ? parseInt(line.trim(), 10) : NaN;
		const mark = Number.isFinite(numbered) ? `${numbered + 1}. ` : LIST_MARK[kind];
		this.editRich(tb, editor, `\n${indent}${mark}`);
		return true;
	}

	/** Puts the list prefix in, or takes it out, on every line the selection touches. */
	private toggleRichList(tb: TextBox, editor: HTMLElement, kind: ListKind): void {
		const { from, to } = selectionOffsets(editor);
		const wholeBox = from === to;
		const edits = planListToggle(editableText(editor), from, to, kind);
		if (!edits.length) return;
		this.pushEditSession();
		// Back to front: an edit never moves the ones still to come.
		this.rememberRich(tb, editor, true);
		for (const edit of edits.reverse()) {
			this.editRich(tb, editor, edit.text, { from: edit.from, to: edit.to }, false);
		}
		editor.focus();
		// Bulleting the whole box leaves the caret at the end, ready to write the next item.
		if (wholeBox) {
			const end = editableText(editor).length;
			selectOffsets(editor, end, end);
		}
		this.syncRichText(tb, editor);
		this.resizeRichEditor(tb, editor);
		this.save();
	}

	/** The words in the editor, whichever kind it is. */
	private editorPlainText(editor: HTMLElement): string {
		return editor.instanceOf(HTMLTextAreaElement) ? editor.value : editableText(editor);
	}

	private commitTextEditor(): void {
		const stopMobile = this.stopMobileEditor;
		this.stopMobileEditor = null;
		const editor = this.activeTextEditor;
		const source = this.activeTextSourceEl;
		if (!editor || !source) { stopMobile?.(); return; }
		const id = source.getAttribute("data-id");
		const tb = this.data.texts.find(text => text.id === id);
		this.activeTextEditor = null;
		this.activeRichBox = null;
		this.richPast = [];
		this.richFuture = [];
		this.richPending = null;
		this.activeTextSourceEl = null;
		stopMobile?.();
		this.mathPreviewEl?.remove();
		this.mathPreviewEl = null;
		editor.remove();
		source.setCssStyles({ visibility: "" });
		this.editSessionPushed = false;
		this.hideFormatBar();
		if (!tb) return;

		const raw = this.editorPlainText(editor);
		// A fenced block (```lang … ```) pasted into a plain box turns it into a
		// code block with that language; inside a code block it just sets the language.
		let replacement: string | null = null;
		const fence = /^```([\w+#.-]*)[ \t]*\r?\n([\s\S]*?)\r?\n?```\s*$/.exec(raw);
		if (fence && (tb.variant === "code" || tb.variant === "text") && !tb.stickyColor) {
			if (tb.variant !== "code") {
				tb.variant = "code";
				tb.fontFamily = "mono";
				tb.autoWidth = false;
				tb.w = Math.max(tb.w ?? 0, 440);
				tb.color = "#e2e8f0";
				source.addClass("notelens-code-block");
			}
			if (fence[1]) { tb.language = normalizeLanguage(fence[1]); tb.languagePinned = true; }
			replacement = fence[2];
		} else if (tb.variant === "code") {
			// Inside a code block an opening fence alone (```python) is enough to pick the language.
			const openFence = /^```([\w+#.-]+)[ \t]*\r?\n([\s\S]*)$/.exec(raw);
			if (openFence) {
				tb.language = normalizeLanguage(openFence[1]);
				tb.languagePinned = true;
				replacement = openFence[2];
			}
		}

		const empty = (replacement ?? raw).trim() === "" && !tb.stickyColor;
		if (empty) {
			// An abandoned click must not leave an invisible box behind.
			source.remove();
			this.data.texts.remove(tb);
			this.selTexts.delete(tb.id);
			this.renderSelectionBox();
			this.save();
			return;
		}
		if (replacement !== null) {
			// Fenced source replaced the prose: the runs of the old box mean nothing now.
			tb.text = replacement;
			tb.runs = undefined;
		} else if (editor.instanceOf(HTMLTextAreaElement)) {
			tb.text = editor.value;
		}
		// Code pasted without a fence still deserves its colours: what nobody
		// chose is guessed from the source, and re-guessed as it is edited.
		if (tb.variant === "code" && !tb.languagePinned) {
			tb.language = detectLanguage(tb.text) ?? "plaintext";
		}
		this.applyTextStyles(source, tb);
		this.paintTextContent(source, tb);
		this.syncFittedSize(source, tb);
		if (tb.variant === "code") {
			// A code block hugs its lines instead of keeping the editor's spare height.
			source.setCssStyles({ minHeight: "" });
			tb.h = Math.max(72, source.offsetHeight);
			source.style.minHeight = `${tb.h}px`;
		}
		this.attachBoxChrome(source, tb);
		// The box stays selected so size, font and color changes still apply to it.
		this.clearSelection(false);
		this.selTexts.add(tb.id);
		this.renderSelectionBox();
		this.save();
	}

	/**
	 * Paints a text box: math boxes render their LaTeX; plain boxes render
	 * text with inline $...$ and display $...$ segments typeset by MathJax.
	 */
	private paintTextContent(el: HTMLElement, tb: TextBox): void {
		el.empty();
		if (tb.variant === "math") {
			const src = tb.text.trim();
			if (!src) { el.createSpan({ cls: "notelens-math-placeholder", text: tr("Fórmula") }); return; }
			el.appendChild(this.renderMathSafe(toRenderableLatex(src), true));
			void finishRenderMath();
			return;
		}
		if (tb.variant === "code") { this.paintCode(el, tb); return; }
		// What the rich editor wrote wins; a box that never went through it still
		// carries its formatting as marks in the text.
		if (tb.runs?.length) {
			renderRuns(el, tb.runs, this.baseStyle(el, tb), (parent, text) => this.paintFragment(parent, text));
			return;
		}
		this.appendRich(el, tb.text);
	}

	/** A piece of plain text: inline $…$ and display $$…$$ typeset, links made clickable. */
	private paintFragment(parent: HTMLElement, text: string): void {
		if (!text.includes("$")) { this.appendLinkified(parent, text); return; }
		let typeset = false;
		for (const part of text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g)) {
			if (!part) continue;
			if (part.length > 4 && part.startsWith("$$") && part.endsWith("$$")) {
				parent.appendChild(this.renderMathSafe(toRenderableLatex(part.slice(2, -2)), true));
				typeset = true;
			} else if (part.length > 2 && part.startsWith("$") && part.endsWith("$")) {
				parent.appendChild(this.renderMathSafe(toRenderableLatex(part.slice(1, -1)), false));
				typeset = true;
			} else {
				this.appendLinkified(parent, part);
			}
		}
		if (typeset) void finishRenderMath();
	}

	/**
	 * Text with its inline marks turned into real formatting: `**negrita**`,
	 * `*cursiva*`, `__subrayado__`, `~~tachado~~`, `==resaltado==` and
	 * `` `código` ``. The marks stay in the stored text, so the box still saves
	 * as plain Markdown and the editor shows exactly what will be exported.
	 */
	private appendRich(el: HTMLElement, text: string): void {
		for (const run of parseInline(text)) {
			if (!run.text) continue;
			const classes = ["notelens-run"];
			if (run.bold) classes.push("is-bold");
			if (run.italic) classes.push("is-italic");
			if (run.underline) classes.push("is-underline");
			if (run.strike) classes.push("is-strike");
			if (run.mark) classes.push("is-mark");
			if (run.code) classes.push("is-code");
			if (classes.length === 1) { this.paintFragment(el, run.text); continue; }
			const span = el.createSpan({ cls: classes.join(" ") });
			// Code is shown verbatim: a URL inside backticks is a sample, not a link.
			if (run.code) span.setText(run.text);
			else this.paintFragment(span, run.text);
		}
	}

	/** Text with [[notas de la bóveda]] and http(s) URLs turned into clickable links. */
	private appendLinkified(el: HTMLElement, text: string): void {
		const pattern = /\[\[([^\]\n]+)\]\]|https?:\/\/[^\s<>"')\]]+/g;
		let last = 0;
		for (const m of text.matchAll(pattern)) {
			const index = m.index ?? 0;
			if (index > last) el.appendChild(document.createTextNode(text.slice(last, index)));
			const isWiki = !!m[1];
			const target = isWiki ? m[1].split("|")[0].trim() : m[0];
			const label = isWiki ? (m[1].split("|")[1] ?? m[1]).trim() : m[0];
			const a = el.createEl("a", { cls: isWiki ? "notelens-link internal-link" : "notelens-link external-link", text: label });
			a.title = isWiki ? `Abrir «${target}»` : target;
			a.addEventListener("pointerdown", (e) => e.stopPropagation());
			a.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); this.openVaultFile(target); });
			last = index + m[0].length;
		}
		if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
	}

	/** Header with language and copy button, line-number gutter, Prism-highlighted source. */
	/**
	 * A code block, line by line. Each line is its own row carrying its number,
	 * so the gutter cannot drift out of step with the code — which is what lets
	 * long lines fold, and lets a line be marked by pressing its number.
	 */
	private paintCode(el: HTMLElement, tb: TextBox): void {
		const lang = normalizeLanguage(tb.language);
		tb.language = lang;
		el.setAttr("data-language", lang);
		el.toggleClass("is-wrapped", !!tb.codeWrap);
		const header = el.createDiv({ cls: "notelens-code-header" });
		header.createSpan({ cls: "notelens-code-lang", text: CODE_LANGUAGES.find(([id]) => id === lang)?.[1] ?? lang });
		// A language nobody chose was guessed from the code itself; saying so is
		// what makes it safe to be wrong.
		if (lang !== "plaintext" && !tb.languagePinned) {
			const guessed = header.createSpan({ cls: "notelens-code-guess", text: tr("auto") });
			guessed.title = tr("Lenguaje deducido del propio código. Elige otro en la barra de formato si no acierta.");
		}
		const buttons = header.createDiv({ cls: "notelens-code-actions" });

		const wrap = buttons.createEl("button", { cls: "notelens-code-copy" });
		setIcon(wrap, "wrap-text");
		wrap.toggleClass("active", !!tb.codeWrap);
		wrap.title = tb.codeWrap ? tr("Líneas largas: plegadas. Pulsa para que se desplacen.") : tr("Líneas largas: se desplazan. Pulsa para plegarlas.");
		wrap.addEventListener("pointerdown", (e) => e.stopPropagation());
		wrap.addEventListener("click", (e) => {
			e.stopPropagation();
			this.history.push();
			tb.codeWrap = tb.codeWrap ? undefined : true;
			this.repaintCodeBlock(tb);
			this.save();
		});

		// Deleting is the corner cross every box on the board already carries;
		// a second one in the header was the same button twice.
		const copy = buttons.createEl("button", { cls: "notelens-code-copy" });
		setIcon(copy, "copy");
		copy.title = tr("Copiar código");
		copy.addEventListener("pointerdown", (e) => e.stopPropagation());
		copy.addEventListener("click", (e) => {
			e.stopPropagation();
			void navigator.clipboard?.writeText(tb.text).then(() => new Notice(tr("Código copiado")));
		});
		const body = el.createDiv({ cls: "notelens-code-body" });
		if (!tb.text) {
			body.createSpan({ cls: "notelens-math-placeholder", text: tr("Bloque de código vacío") });
			return;
		}
		const grammar = lang !== "plaintext" ? this.prism?.languages?.[lang] : undefined;
		const lines = grammar && this.prism
			// Tokenize rather than highlight: the tokens become real elements, so no
			// markup is ever parsed out of the code the user typed.
			? splitTokensIntoLines(flattenPrismTokens(this.prism.tokenize(tb.text, grammar)))
			: tb.text.split("\n").map(line => (line ? [{ text: line, cls: [] }] : []));
		const marks = new Set(tb.codeMarks ?? []);
		// The gutter is as wide as its widest number, so nothing shifts as it grows.
		body.style.setProperty("--code-gutter", `${String(lines.length).length + 1}ch`);
		lines.forEach((pieces, index) => {
			const number = index + 1;
			const row = body.createDiv({ cls: "notelens-code-line" });
			row.toggleClass("is-marked", marks.has(number));
			const gutter = row.createEl("button", { cls: "notelens-code-num", text: String(number) });
			gutter.title = marks.has(number) ? tr("Quitar la marca de esta línea") : tr("Marcar esta línea");
			gutter.addEventListener("pointerdown", (e) => e.stopPropagation());
			gutter.addEventListener("click", (e) => {
				e.stopPropagation();
				this.history.push();
				const next = new Set(tb.codeMarks ?? []);
				if (next.has(number)) next.delete(number); else next.add(number);
				tb.codeMarks = next.size ? Array.from(next).sort((a, b) => a - b) : undefined;
				this.repaintCodeBlock(tb);
				this.save();
			});
			const code = row.createEl("code", { cls: "notelens-code-source" });
			for (const piece of pieces) {
				if (piece.cls.length) code.createSpan({ cls: piece.cls.join(" "), text: piece.text });
				else code.appendText(piece.text);
			}
			// An empty line still needs its height, and an empty element has none.
			if (!pieces.length) code.appendText("\n");
		});
	}

	/** Redraws one code block in place, keeping the box the size its lines ask for. */
	private repaintCodeBlock(tb: TextBox): void {
		const el = this.pageElement(tb.id);
		if (!el) return;
		this.paintTextContent(el, tb);
		el.setCssStyles({ minHeight: "" });
		tb.h = Math.max(72, el.offsetHeight);
		el.style.minHeight = `${tb.h}px`;
		this.renderSelectionBox();
	}

	/** Indents (or outdents) the current line or every selected line. */
	private indentInEditor(editor: HTMLTextAreaElement, outdent: boolean, unit: string): void {
		const value = editor.value;
		const start = editor.selectionStart;
		const end = editor.selectionEnd;
		const lineStart = value.lastIndexOf("\n", start - 1) + 1;
		if (!outdent && start === end) {
			editor.setRangeText(unit, start, end, "end");
			return;
		}
		const lineEnd = value.indexOf("\n", end);
		const blockEnd = lineEnd === -1 ? value.length : lineEnd;
		const block = value.slice(lineStart, blockEnd);
		const changed = block.split("\n").map(line => {
			if (outdent) return line.startsWith(unit) ? line.slice(unit.length) : line.replace(/^(\t| {1,4})/, "");
			return unit + line;
		}).join("\n");
		editor.setRangeText(changed, lineStart, blockEnd, "preserve");
		editor.setSelectionRange(lineStart, lineStart + changed.length);
	}

	/** Enter keeps the indentation of the current line and adds one level after an opening bracket or colon. */
	private newlineKeepingIndent(editor: HTMLTextAreaElement): void {
		const value = editor.value;
		const start = editor.selectionStart;
		const lineStart = value.lastIndexOf("\n", start - 1) + 1;
		const line = value.slice(lineStart, start);
		const indent = /^[\t ]*/.exec(line)?.[0] ?? "";
		const opens = /[{([:]\s*$/.test(line) ? "    " : "";
		editor.setRangeText("\n" + indent + opens, start, editor.selectionEnd, "end");
	}

	private renderMathSafe(source: string, display: boolean): HTMLElement {
		try {
			return renderMath(source, display);
		} catch {
			const fallback = createSpan();
			fallback.className = "notelens-math-error";
			fallback.textContent = source;
			return fallback;
		}
	}

	private refreshMathPreview(tb: TextBox): void {
		const preview = this.mathPreviewEl;
		if (!preview) return;
		preview.empty();
		const src = tb.text.trim();
		if (!src) { preview.createSpan({ cls: "notelens-math-placeholder", text: tr("Vista previa de la fórmula") }); return; }
		preview.appendChild(this.renderMathSafe(toRenderableLatex(src), true));
		void finishRenderMath();
	}

	/** Width that fits the longest line, like OneNote boxes that grow as you type. */
	private measureAutoWidth(tb: TextBox): number {
		const ctx = this.textMeasurer ?? (this.textMeasurer = createEl("canvas").getContext("2d"));
		if (!ctx) return tb.w ?? 260;
		ctx.font = `${tb.italic ? "italic " : ""}${tb.bold ? "700" : "400"} ${tb.fontSize}px ${fontStack(tb.fontFamily ?? "sans")}`;
		let widest = 0;
		const words = tb.runs?.length ? runsToPlain(tb.runs) : tb.text;
		for (const line of words.split("\n")) widest = Math.max(widest, ctx.measureText(line).width);
		return clamp(Math.ceil(widest) + 24, 160, 640);
	}

	/** Resize handle and close button every text box carries. */
	private attachBoxChrome(el: HTMLElement, tb: TextBox): void {
		const resizeHandle = el.createDiv({ cls: "notelens-text-resize" });
		resizeHandle.title = tr("Redimensionar");
		resizeHandle.addEventListener("pointerdown", (e) => this.startTextResize(e, tb, el));
		const closeBtn = el.createEl("button", { cls: "notelens-box-close" });
		setIcon(closeBtn, "x");
		closeBtn.title = tr("Eliminar");
		closeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
		closeBtn.addEventListener("click", (e) => { e.stopPropagation(); this.removeTextBox(tb); });
		this.attachStudyCover(el, tb);
	}

	/**
	 * Revision cover: the box is drawn blurred under a card that says "tap to
	 * see", so a definition or a result can be recalled before it is read. A
	 * tap uncovers it until the board is opened again; the eye in the corner
	 * covers it back straight away.
	 */
	private attachStudyCover(el: HTMLElement, tb: TextBox): void {
		el.querySelector(".notelens-study-cover")?.remove();
		el.toggleClass("is-study-covered", !!tb.cover);
		if (!tb.cover) { el.removeClass("is-revealed"); return; }
		const cover = el.createDiv({ cls: "notelens-study-cover" });
		const face = cover.createDiv({ cls: "notelens-study-face" });
		setIcon(face.createSpan({ cls: "notelens-study-icon" }), "eye");
		face.createSpan({ text: tr("Toca para ver") });
		const again = cover.createEl("button", { cls: "notelens-study-again" });
		setIcon(again, "eye-off");
		again.title = tr("Tapar otra vez");
		for (const target of [face, again]) {
			target.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); });
			target.addEventListener("dblclick", (e) => e.stopPropagation());
		}
		face.addEventListener("click", (e) => { e.stopPropagation(); el.addClass("is-revealed"); });
		again.addEventListener("click", (e) => { e.stopPropagation(); el.removeClass("is-revealed"); });
	}

	/** Covers the selected boxes for revision, or uncovers them if all are covered. */
	private toggleStudyCover(): void {
		const boxes = this.pageTexts.filter(t => this.selTexts.has(t.id) && t.variant !== "code");
		if (!boxes.length) return;
		this.history.push();
		const cover = !boxes.every(t => t.cover);
		for (const tb of boxes) { tb.cover = cover || undefined; if (!cover) tb.study = undefined; }
		this.renderAll();
		this.renderSelectionBox();
		this.save();
		new Notice(cover ? tr("Tapado para repasar. Toca la tarjeta para verla, o pulsa Repasar para hacerlas todas.") : tr("Destapado."));
		this.syncToolbar();
	}

	/** The covered cards of the whole notebook, those due today first. */
	getStudyCards(): TextBox[] {
		return this.data.texts.filter(t => t.cover);
	}

	showStudyCard(id: string): void {
		const tb = this.data.texts.find(t => t.id === id);
		if (!tb) return;
		if (tb.pageId && tb.pageId !== this.data.activePageId) this.goToDocumentPage(tb.pageId);
		this.revealAllCovers(false);
		const rect = this.elementSceneRect(id);
		// A little above the middle: the answer buttons sit at the foot of the board.
		// and on a phone the whole card has to fit across.
		const wide = rect ? (this.workspaceEl.clientWidth - 48) / rect.w : 1;
		const scale = Math.min(clamp(this.data.viewTransform.scale, 0.8, 1.4), Math.max(0.35, wide));
		if (rect) this.panToScene(rect.x + rect.w / 2, rect.y + rect.h / 2 + 50 / scale, scale);
		for (const el of Array.from(this.workspaceEl.querySelectorAll(".is-study-current"))) el.removeClass("is-study-current");
		this.pageElement(id)?.addClass("is-study-current");
	}

	revealStudyCard(id: string): void { this.pageElement(id)?.addClass("is-revealed"); }

	gradeStudyCard(id: string, known: boolean): StudyState | null {
		const tb = this.data.texts.find(t => t.id === id);
		if (!tb) return null;
		tb.study = grade(tb.study, known);
		this.save();
		return tb.study;
	}

	endStudy(): void {
		for (const el of Array.from(this.workspaceEl.querySelectorAll(".is-study-current"))) el.removeClass("is-study-current");
		this.revealAllCovers(false);
		this.syncToolbar();
	}

	toggleReview(): void { this.review?.toggle(); this.syncToolbar(); }
	isReviewOpen(): boolean { return !!this.review?.isOpen(); }
	dueStudyCards(): number { return this.getStudyCards().filter(tb => isDue(tb)).length; }

	/** Every covered box on the page, uncovered for a moment, or covered back. */
	private revealAllCovers(show: boolean): void {
		for (const tb of this.pageTexts) if (tb.cover) this.pageElement(tb.id)?.toggleClass("is-revealed", show);
	}

	private removeTextBox(tb: TextBox): void {
		if (this.activeTextSourceEl?.getAttribute("data-id") === tb.id) this.commitTextEditor();
		this.history.push();
		this.hideFormatBar();
		this.data.texts.remove(tb);
		this.selTexts.delete(tb.id);
		this.pageElement(tb.id)?.remove();
		this.renderSelectionBox();
		this.save();
	}

	private startTextResize(e: PointerEvent, tb: TextBox, el: HTMLElement): void {
		e.stopPropagation();
		e.preventDefault();
		tb.autoWidth = false;
		this.history.push();
		const startX = e.clientX;
		const startY = e.clientY;
		const originalW = tb.w ?? el.offsetWidth;
		const originalH = tb.h ?? el.offsetHeight;
		const scale = this.data.viewTransform.scale;
		const win = windowOf(this.workspaceEl);
		const onMove = (event: PointerEvent) => {
			tb.w = clamp(originalW + (event.clientX - startX) / scale, 120, 900);
			tb.h = clamp(originalH + (event.clientY - startY) / scale, 34, 900);
			this.applyTextStyles(el, tb);
			this.renderSelectionBox();
			this.save();
		};
		const onUp = () => {
			win.removeEventListener("pointermove", onMove);
			win.removeEventListener("pointerup", onUp);
			win.removeEventListener("pointercancel", onUp);
			this.save();
		};
		win.addEventListener("pointermove", onMove);
		win.addEventListener("pointerup", onUp);
		win.addEventListener("pointercancel", onUp);
	}

	private updateToolPointerPreview(e: PointerEvent): void {
		const target = e.target && "closest" in e.target ? e.target as Element : null;
		const focused = this.workspaceEl.ownerDocument.activeElement as HTMLElement | null;
		const typing = !!focused && (focused.isContentEditable || focused.tagName === "TEXTAREA" || focused.tagName === "INPUT");
		const overPage = !!target && this.workspaceEl.contains(target)
			&& (target === this.workspaceEl || target === this.renderer.canvas || target === this.stageEl || this.stageEl.contains(target))
			&& !target.closest("button, input, textarea, select, [contenteditable='true']");

		if (e.pointerType === "mouse" && this.currentTool === "text" && !this.activeTextEditor && !typing && overPage && !this.isPanning) {
			this.hideEraserCursor();
			this.hideInkCursor();
			this.updateTextPlacementHint(e);
			return;
		}
		// While the rubber is actually on the paper it stays drawn, even if the
		// pointer passes over a dock button on its way.
		if ((this.currentTool === "eraser" || this.isErasing) && (overPage || this.isErasing) && !typing && !this.isPanning) {
			this.hideTextPlacementHint();
			this.hideInkCursor();
			this.updateEraserCursor(e);
			return;
		}
		// A stylus that is only near the glass gets no CSS cursor from the
		// browser, so the tool it would write with is drawn here instead. On a
		// touch screen the drawn cursors are traded for a bare crosshair too,
		// so anything that is not a finger gets the nib there as well.
		const wantsDrawnNib = e.pointerType === "pen" || (e.pointerType !== "touch" && this.coarsePointer());
		if ((this.currentTool === "pen" || this.currentTool === "highlighter") && wantsDrawnNib && overPage && !typing && !this.isPanning) {
			this.hideTextPlacementHint();
			this.hideEraserCursor();
			this.updateInkCursor(e);
			return;
		}
		this.hideTextPlacementHint();
		this.hideEraserCursor();
		this.hideInkCursor();
	}

	private updateTextPlacementHint(e: PointerEvent): void {
		if (!this.textPlacementHintEl) {
			this.textPlacementHintEl = this.workspaceEl.createDiv({ cls: "notelens-text-placement-hint" });
			this.textPlacementHintEl.setAttr("aria-hidden", "true");
			this.textPlacementHintEl.createDiv({ cls: "notelens-text-placement-caret" });
			const tool = this.textPlacementHintEl.createDiv({ cls: "notelens-text-placement-tool" });
			setIcon(tool, "type");
		}
		const rect = this.workspaceEl.getBoundingClientRect();
		this.textPlacementHintEl.style.left = `${e.clientX - rect.left}px`;
		this.textPlacementHintEl.style.top = `${e.clientY - rect.top}px`;
	}

	private hideTextPlacementHint(): void {
		this.textPlacementHintEl?.remove();
		this.textPlacementHintEl = null;
	}

	private updateEraserCursor(e: PointerEvent): void {
		if (!this.eraserCursorEl) {
			this.eraserCursorEl = this.workspaceEl.createDiv({ cls: "notelens-eraser-pointer" });
			this.eraserCursorEl.setAttr("aria-hidden", "true");
			this.eraserCursorEl.createDiv({ cls: "notelens-eraser-pointer-area" });
		}
		this.syncEraserCursorSize();
		this.eraserCursorEl.toggleClass("is-active", this.isErasing);
		const rect = this.workspaceEl.getBoundingClientRect();
		this.eraserCursorEl.style.left = `${e.clientX - rect.left}px`;
		this.eraserCursorEl.style.top = `${e.clientY - rect.top}px`;
		if (!this.isErasing) this.showEraseGhost(this.getSceneCoords(e.clientX, e.clientY));
	}

	/**
	 * Paints the nib under a hovering stylus: the footprint it would leave, in
	 * the colour and size it would leave it, with the tool's own badge beside
	 * it so pen and highlighter are told apart before anything is written.
	 */
	private updateInkCursor(e: PointerEvent): void {
		const highlighter = this.currentTool === "highlighter";
		if (!this.inkCursorEl) {
			this.inkCursorEl = this.workspaceEl.createDiv({ cls: "notelens-ink-pointer" });
			this.inkCursorEl.setAttr("aria-hidden", "true");
			this.inkCursorEl.createDiv({ cls: "notelens-ink-pointer-nib" });
			this.inkCursorEl.createDiv({ cls: "notelens-ink-pointer-tool" });
		}
		const badge = this.inkCursorEl.querySelector<HTMLElement>(".notelens-ink-pointer-tool");
		if (badge && badge.getAttribute("data-tool") !== this.currentTool) {
			badge.setAttr("data-tool", this.currentTool);
			badge.empty();
			setIcon(badge, highlighter ? "highlighter" : "pen");
		}
		this.inkCursorEl.setAttr("data-tool", this.currentTool);
		// The nib is shown at the size it prints on this page, so zooming in
		// shows a fatter tip exactly as the ink will come out.
		const scale = this.data.viewTransform.scale;
		const width = clamp((highlighter ? this.highlighterWidth : this.strokeWidth) * scale, 4, 90);
		this.inkCursorEl.style.setProperty("--ink-width", `${width}px`);
		this.inkCursorEl.style.setProperty("--ink-color", this.derivedColorFor(highlighter ? "highlighter" : "pen"));
		this.inkCursorEl.style.setProperty("--ink-nib-angle", `${HIGHLIGHTER_NIB * 180 / Math.PI}deg`);
		this.inkCursorEl.toggleClass("is-active", this.isDrawing);
		const rect = this.workspaceEl.getBoundingClientRect();
		this.inkCursorEl.style.left = `${e.clientX - rect.left}px`;
		this.inkCursorEl.style.top = `${e.clientY - rect.top}px`;
	}

	/** True where the browser gives the board a bare crosshair instead of a drawn cursor. */
	private coarsePointer(): boolean {
		if (this.coarsePointerCache === null) {
			this.coarsePointerCache = typeof windowOf(this.workspaceEl).matchMedia === "function" && windowOf(this.workspaceEl).matchMedia("(any-pointer: coarse)").matches;
		}
		return this.coarsePointerCache;
	}

	private hideInkCursor(): void {
		this.inkCursorEl?.remove();
		this.inkCursorEl = null;
	}

	private syncEraserCursorSize(): void {
		if (!this.eraserCursorEl) return;
		this.eraserCursorEl.style.setProperty("--eraser-diameter", `${clamp(this.eraserSize * 2, 8, 120)}px`);
		this.eraserCursorEl.setAttr("data-mode", this.eraserMode);
	}

	private hideEraserCursor(): void {
		this.eraserCursorEl?.remove();
		this.eraserCursorEl = null;
		this.showEraseGhost(null);
	}

	private applyTextStyles(el: HTMLElement, tb: TextBox): void {
		el.style.fontSize = `${tb.fontSize}px`;
		el.style.color = tb.color;
		el.style.fontWeight = tb.bold ? "700" : "400";
		el.style.fontStyle = tb.italic ? "italic" : "normal";
		el.style.textDecoration = [tb.underline ? "underline" : "", tb.strike ? "line-through" : ""].filter(Boolean).join(" ") || "none";
		el.style.setProperty("--notelens-mark", tb.highlight || DEFAULT_TEXT_HIGHLIGHT);
		// Highlight tints are pale, so near-white ink written on a dark board
		// would disappear inside them: those runs get dark ink instead.
		el.style.setProperty("--notelens-mark-ink", isLightColor(tb.color) ? "#1f2937" : "");
		el.style.textAlign = tb.align ?? "left";
		el.style.backgroundColor = tb.stickyColor ?? "";
		if (tb.stickyColor) {
			// The fold and the shadow are tinted from the paper colour, and every
			// note leans a little so a wall of them looks hand-placed.
			el.style.setProperty("--sticky-color", tb.stickyColor);
			el.style.setProperty("--sticky-shade", shadeColor(tb.stickyColor, -0.16));
			el.style.setProperty("--sticky-deep", shadeColor(tb.stickyColor, -0.32));
			el.style.setProperty("--sticky-tilt", `${stickyTilt(tb.id)}deg`);
		}
		el.style.fontFamily = fontStack(tb.fontFamily ?? (tb.variant === "code" ? "mono" : "sans"));
		// A formula grows with what it shows unless the user resized it by hand.
		const fitsContent = tb.variant === "math" && tb.autoWidth !== false;
		el.style.width = fitsContent ? "max-content" : tb.w ? `${tb.w}px` : "";
		el.style.minHeight = tb.h && !fitsContent ? `${tb.h}px` : "";
	}

	/** Records the size a content-fitted box took, so selection and export see its real bounds. */
	private syncFittedSize(el: HTMLElement, tb: TextBox): void {
		if (tb.variant !== "math" || tb.autoWidth === false) return;
		if (el.offsetWidth > 0) tb.w = el.offsetWidth;
		if (el.offsetHeight > 0) tb.h = el.offsetHeight;
	}

	// ------------------------------------------------------------------
	// Floating text format bar
	// ------------------------------------------------------------------

	private formatBarEl: HTMLElement | null = null;
	private formatBarWatch: (() => void) | null = null;
	private formatBarDoc: Document | null = null;
	private editSessionPushed = false;

	private pushEditSession(): void {
		if (!this.editSessionPushed) {
			this.history.push();
			this.editSessionPushed = true;
		}
	}

	/**
	 * Runs one formatting command on the selection of a rich box and stores the
	 * result. With nothing selected the command arms the style for what gets
	 * typed next, the way it works in any editor.
	 */
	private formatRich(tb: TextBox, editor: HTMLElement, command: string, value?: string): void {
		this.pushEditSession();
		editor.focus();
		const runs = readRuns(editor, this.baseStyle(editor, tb));
		const { from, to } = selectionOffsets(editor);
		const change = richChange(command, value, styleAcross(runs, from, to));
		if (!change) return;
		if (from === to) {
			// Nothing selected: the command arms the style for what gets typed
			// next, the way it works in any editor.
			this.richPending = { from, change };
			return;
		}
		this.rememberRich(tb, editor, true);
		this.paintRich(tb, editor, styleRange(runs, from, to, change), from, to);
	}

	/** The highlight tint under the caret, or none when the text is not highlighted. */
	private markUnderCaret(): string {
		const editor = this.activeTextEditor;
		const tb = this.activeRichBox;
		if (!editor || !tb || editor.instanceOf(HTMLTextAreaElement)) return "";
		const { from, to } = selectionOffsets(editor);
		return styleAcross(readRuns(editor, this.baseStyle(editor, tb)), from, to).mark ?? "";
	}

	private showFormatBar(tb: TextBox, el: HTMLElement): void {
		this.hideFormatBar();

		const bar = this.workspaceEl.createDiv({ cls: "notelens-format-bar" });
		// Keep the textbox focused while interacting with the bar.
		bar.addEventListener("pointerdown", (e) => {
			// Never reaches the canvas: with the text tool active that click
			// would otherwise end the edit (or open a new box) instead of formatting.
			e.stopPropagation();
			if ((e.target as HTMLElement | null)?.tagName !== "SELECT") e.preventDefault();
		});
		// After picking a font or a language the caret goes back where it was.
		bar.addEventListener("change", () => el.focus());

		const apply = (mutate: () => void) => {
			this.pushEditSession();
			mutate();
			this.applyTextStyles(el, tb);
			refreshStates();
			this.save();
		};

		const toggleButtons = new Map<string, HTMLElement>();
		const mkToggle = (key: string, icon: string, title: string, toggle: () => void) => {
			const b = bar.createEl("button", { cls: "onenote-dock-btn notelens-format-btn" });
			setIcon(b, icon);
			b.title = tr(title);
			b.onclick = () => apply(toggle);
			toggleButtons.set(key, b);
		};

		// Code and math boxes have no use for weight, style or typeface controls.
		const plainText = tb.variant !== "code" && tb.variant !== "math";
		// Prose is edited in a rich element; only there can a single word carry its
		// own weight, underline, colour or tint.
		const rich = plainText && !el.instanceOf(HTMLTextAreaElement) ? el : null;
		const command = (key: string, icon: string, title: string, run: () => void) => {
			const b = bar.createEl("button", { cls: "onenote-dock-btn notelens-format-btn" });
			setIcon(b, icon);
			b.title = tr(title);
			b.onclick = () => { run(); refreshStates(); };
			toggleButtons.set(key, b);
		};

		if (rich) {
			command("bold", "bold", "Negrita (Ctrl+B)", () => this.formatRich(tb, rich, "bold"));
			command("italic", "italic", "Cursiva (Ctrl+I)", () => this.formatRich(tb, rich, "italic"));
			command("underline", "underline", "Subrayado (Ctrl+U)", () => this.formatRich(tb, rich, "underline"));
			command("strike", "strikethrough", "Tachado", () => this.formatRich(tb, rich, "strikeThrough"));
			command("mark", "highlighter", "Resaltar lo seleccionado", () => {
				rich.focus();
				const tint = this.markUnderCaret() ? "transparent" : (tb.highlight || DEFAULT_TEXT_HIGHLIGHT);
				this.formatRich(tb, rich, "hiliteColor", tint);
			});
			command("code", "code", "Código en línea", () => {
				this.pushEditSession();
				rich.focus();
				if (!unwrapCode(rich)) surroundSelection(rich, "code");
				this.syncRichText(tb, rich);
				this.resizeRichEditor(tb, rich);
				this.save();
			});
			command("clear", "remove-formatting", "Quitar el formato de lo seleccionado", () => {
				unwrapCode(rich);
				this.formatRich(tb, rich, "removeFormat");
			});
			bar.createDiv({ cls: "onenote-divider" });
		}
		if (plainText) {
			mkToggle("align-left", "align-left", "Alinear a la izquierda", () => { tb.align = "left"; });
			mkToggle("align-center", "align-center", "Centrar", () => { tb.align = "center"; });
			mkToggle("align-right", "align-right", "Alinear a la derecha", () => { tb.align = "right"; });
			bar.createDiv({ cls: "onenote-divider" });
			if (rich) {
				const lists = bar.createDiv({ cls: "notelens-format-lists" });
				const listButton = (icon: string, title: string, kind: ListKind) => {
					const b = lists.createEl("button", { cls: "onenote-dock-btn notelens-format-btn" });
					setIcon(b, icon);
					b.title = tr(title);
					b.onclick = () => this.toggleRichList(tb, rich, kind);
				};
				listButton("list", "Lista con viñetas (•)", "bullet");
				listButton("list-ordered", "Lista numerada (1. 2. 3.)", "number");
				listButton("arrow-right", "Lista con flechas (→)", "arrow");
				listButton("minus", "Lista con guiones (-)", "dash");
				bar.createDiv({ cls: "onenote-divider" });
			}
		}
		const fontSelect = bar.createEl("select", { cls: "notelens-format-font" });
		for (const font of CANVAS_FONTS) {
			const option = fontSelect.createEl("option", { value: font.id, text: tr(font.label) });
			option.style.fontFamily = font.css;
		}
		fontSelect.value = tb.fontFamily ?? "sans";
		fontSelect.onchange = () => apply(() => { tb.fontFamily = fontSelect.value as CanvasFont; });
		if (!plainText) fontSelect.hide();

		const stepper = bar.createDiv({ cls: "notelens-format-stepper" });
		const minusBtn = stepper.createEl("button", { cls: "onenote-dock-btn notelens-format-btn" });
		setIcon(minusBtn, "minus");
		minusBtn.title = tr("Reducir tamaño");
		minusBtn.onclick = () => apply(() => { tb.fontSize = Math.max(10, tb.fontSize - 2); });

		const sizeLabel = stepper.createSpan({ cls: "notelens-format-size" });

		const plusBtn = stepper.createEl("button", { cls: "onenote-dock-btn notelens-format-btn" });
		setIcon(plusBtn, "plus");
		plusBtn.title = tr("Aumentar tamaño");
		plusBtn.onclick = () => apply(() => { tb.fontSize = Math.min(96, tb.fontSize + 2); });

		if (plainText) {
			const translateBtn = bar.createEl("button", { cls: "onenote-dock-btn notelens-format-btn" });
			setIcon(translateBtn, "languages");
			translateBtn.title = tr("Traducir este cuadro");
			translateBtn.onclick = () => this.translateText();
		}

		if (tb.variant !== "code") {
			bar.createDiv({ cls: "onenote-divider" });
			// First in the row, the way back: paints the selection in the colour of the
			// box again, which is what "no colour" means for a fragment.
			if (rich) {
				addPlainSwatch(bar, "Color normal del cuadro", () => this.formatRich(tb, rich, "foreColor", getComputedStyle(rich).color));
			}
			for (const c of TEXT_COLORS) {
				const dot = bar.createDiv({ cls: "onenote-color-dot notelens-format-color" });
				dot.style.backgroundColor = c;
				// In a rich box the colour paints what is selected; the box keeps its own
				// colour for whatever is typed outside that.
				dot.title = rich ? tr("Color del texto seleccionado") : c;
				dot.onclick = () => {
					if (rich) this.formatRich(tb, rich, "foreColor", c);
					else apply(() => { tb.color = c; });
				};
			}
		}

		if (plainText) {
			bar.createDiv({ cls: "onenote-divider" });
			if (rich) {
				addPlainSwatch(bar, "Sin resaltado", () => this.formatRich(tb, rich, "hiliteColor", "transparent"), true);
			}
			for (const c of TEXT_HIGHLIGHTS) {
				const dot = bar.createDiv({ cls: "onenote-color-dot notelens-format-color notelens-format-mark-color" });
				dot.style.backgroundColor = c;
				dot.title = tr("Color del resaltado");
				dot.onclick = () => {
					tb.highlight = c;
					if (rich) this.formatRich(tb, rich, "hiliteColor", c);
					else apply(() => { tb.highlight = c; });
				};
			}
		}

		if (tb.stickyColor) {
			bar.createDiv({ cls: "onenote-divider" });
			for (const c of STICKY_COLORS) {
				const dot = bar.createDiv({ cls: "onenote-color-dot notelens-format-color" });
				dot.style.backgroundColor = c;
				dot.title = tr("Color de la nota");
				dot.onclick = () => apply(() => { tb.stickyColor = c; });
			}
		}

		if (tb.variant === "code") {
			bar.createDiv({ cls: "onenote-divider" });
			const languageSelect = bar.createEl("select", { cls: "notelens-format-language" });
			for (const [id, label] of CODE_LANGUAGES) languageSelect.createEl("option", { value: id, text: label });
			languageSelect.value = normalizeLanguage(tb.language);
			if (!CODE_LANGUAGES.some(([id]) => id === languageSelect.value)) languageSelect.createEl("option", { value: languageSelect.value, text: languageSelect.value });
			languageSelect.value = normalizeLanguage(tb.language);
			languageSelect.onchange = () => apply(() => {
				tb.language = languageSelect.value;
				// Chosen by hand: the guess never overrules it again, not even
				// when the code is rewritten into something else entirely.
				tb.languagePinned = true;
				el.setAttr("data-language", tb.language);
			});
		}

		const refreshStates = () => {
			// In a rich box the buttons show the style of the selection, not of the box.
			const style = rich ? styleAcross(readRuns(rich, this.baseStyle(rich, tb)), ...(({ from, to }) => [from, to] as const)(selectionOffsets(rich))) : {};
			toggleButtons.get("bold")?.toggleClass("active", rich ? !!style.bold : !!tb.bold);
			toggleButtons.get("italic")?.toggleClass("active", rich ? !!style.italic : !!tb.italic);
			toggleButtons.get("underline")?.toggleClass("active", rich ? !!style.underline : !!tb.underline);
			toggleButtons.get("strike")?.toggleClass("active", rich ? !!style.strike : !!tb.strike);
			toggleButtons.get("mark")?.toggleClass("active", !!rich && !!this.markUnderCaret());
			toggleButtons.get("align-left")?.toggleClass("active", (tb.align ?? "left") === "left");
			toggleButtons.get("align-center")?.toggleClass("active", tb.align === "center");
			toggleButtons.get("align-right")?.toggleClass("active", tb.align === "right");
			sizeLabel.setText(`${tb.fontSize}`);
		};
		refreshStates();

		if (tb.variant === "math" && el.instanceOf(HTMLTextAreaElement)) {
			bar.addClass("is-math");
			const palette = bar.createDiv({ cls: "notelens-math-palette" });
			// Grouped so a long list stays findable: the tabs swap the keys below.
			const keys = bar.createDiv({ cls: "notelens-math-keys" });
			const tabs = palette.createDiv({ cls: "notelens-math-groups" });
			const insertSnippet = (snippet: string) => {
				insertMathSnippet(el, snippet);
				el.dispatchEvent(new Event("input"));
			};
			const showGroup = (name: string) => {
				keys.empty();
				for (const item of MATH_GROUPS.find(group => group.name === name)?.keys ?? []) {
					const key = keys.createEl("button", { cls: "notelens-math-key", text: item.glyph });
					key.title = tr(item.name);
					key.onclick = () => insertSnippet(item.snippet);
				}
				for (const tab of Array.from(tabs.children)) tab.toggleClass("active", tab.getAttribute("data-group") === name);
			};
			for (const group of MATH_GROUPS) {
				const tab = tabs.createEl("button", { cls: "notelens-math-group", text: tr(group.name) });
				tab.setAttr("data-group", group.name);
				tab.onclick = () => showGroup(group.name);
			}
			showGroup(MATH_GROUPS[0].name);
			palette.appendChild(keys);
		}

		// A glyph, not an icon lookup: on some Obsidian builds the icon came out
		// as an empty square and the bar looked like it had no way to close.
		const closeBar = bar.createEl("button", { cls: "notelens-embed-close notelens-format-close is-glyph", text: "✕" });
		closeBar.title = tr("Terminar de editar (Esc)");
		closeBar.onclick = () => this.commitTextEditor();

		// On a phone the bar wrapped into six rows over a board a keyboard had
		// already cut in half: it buried the very words being edited. There it
		// docks to the bottom edge instead, and the rails step aside for it.
		if (Platform.isPhone) {
			bar.addClass("is-docked");
			this.workspaceEl.addClass("is-editing-text");
		} else {
			// Above the textbox (below it when there is no room), using the bar's
			// real size so it never overlaps the text being edited.
			const r = el.getBoundingClientRect();
			const wr = this.workspaceEl.getBoundingClientRect();
			const barW = bar.offsetWidth || 420;
			const barH = bar.offsetHeight || 40;
			bar.style.left = `${clamp(r.left - wr.left, 8, Math.max(8, wr.width - barW - 8))}px`;
			const above = r.top - wr.top - barH - 10;
			bar.style.top = `${above >= 8 ? above : Math.min(wr.height - barH - 8, r.bottom - wr.top + 10)}px`;
		}

		this.formatBarEl = bar;
		if (rich) {
			// The buttons light up for wherever the caret is now.
			this.formatBarWatch = () => { if (this.formatBarEl === bar) refreshStates(); };
			this.formatBarDoc = el.ownerDocument;
			this.formatBarDoc.addEventListener("selectionchange", this.formatBarWatch);
		}
	}

	private hideFormatBar(): void {
		if (this.formatBarWatch) {
			this.formatBarDoc?.removeEventListener("selectionchange", this.formatBarWatch);
			this.formatBarDoc = null;
			this.formatBarWatch = null;
		}
		this.formatBarEl?.remove();
		this.formatBarEl = null;
		this.workspaceEl?.removeClass("is-editing-text");
	}

	// ------------------------------------------------------------------
	// Element dragging routes through the selection system
	// ------------------------------------------------------------------

	private routeElementDrag(e: PointerEvent, kind: "badge" | "text" | "table", id: string): void {
		const set = kind === "badge" ? this.selBadges : kind === "table" ? this.selTables : this.selTexts;
		if (!set.has(id)) {
			this.clearSelection(false);
			set.add(id);
		}
		this.renderSelectionBox();
		this.startSelectionDrag(e);
	}

	/** EmbedHost: frames/stacks delegate dragging here. Returns true if handled. */
	startEmbedDrag(e: PointerEvent, _el: HTMLElement, embed: Embed, force = false): boolean {
		if (e.button !== 0) return false;
		if (this.currentTool !== "select") {
			if (!force) return false; // let it bubble → draw/pan
			e.stopPropagation();
			e.preventDefault();
			this.startSingleEmbedDrag(e, embed);
			return true;
		}
		e.stopPropagation();
		e.preventDefault();
		if (!this.selEmbeds.has(embed.id)) {
			this.clearSelection(false);
			this.selEmbeds.add(embed.id);
		}
		this.renderSelectionBox();
		this.startSelectionDrag(e);
		return true;
	}

	/** Direct drag of one embed (frame headers work with any tool active). */
	private startSingleEmbedDrag(e: PointerEvent, embed: Embed): void {
		this.history.push();
		const el = this.pageElement(embed.id);
		const startX = e.clientX;
		const startY = e.clientY;
		const origX = embed.x;
		const origY = embed.y;
		const scale = this.data.viewTransform.scale;

		const win = windowOf(this.workspaceEl);
		const onMove = (ev: PointerEvent) => {
			embed.x = origX + (ev.clientX - startX) / scale;
			embed.y = origY + (ev.clientY - startY) / scale;
			if (el) {
				el.style.left = `${embed.x}px`;
				el.style.top = `${embed.y}px`;
			}
			this.save();
		};
		const onUp = () => {
			win.removeEventListener("pointermove", onMove);
			win.removeEventListener("pointerup", onUp);
			win.removeEventListener("pointercancel", onUp);
			this.save();
		};
		win.addEventListener("pointermove", onMove);
		win.addEventListener("pointerup", onUp);
		win.addEventListener("pointercancel", onUp);
	}

	// ------------------------------------------------------------------
	// Other devices

	/**
	 * A board is a file in the vault, so Obsidian Sync, Syncthing, iCloud or a
	 * git pull can rewrite it while it is open here. The view listens for that
	 * and takes the new version in, merging whatever this device has not saved
	 * yet, instead of overwriting it with the next debounced save.
	 */
	private watchVault(): void {
		this.registerEvent(this.app.vault.on("modify", file => {
			if (!(file instanceof TFile) || !this.file || file.path !== this.file.path) return;
			// It could not be read when it was opened, often because a sync tool was
			// halfway through it. Now that it has changed, try again.
			if (this.loadFailed) {
				window.clearTimeout(this.reloadTimer);
				this.reloadTimer = window.setTimeout(() => { if (this.loadFailed && this.file === file) void this.readBoardFile(file, true); }, 400);
				return;
			}
			void this.app.vault.read(file).then(content => this.handleExternalContent(content)).catch(() => { /* the next write will tell */ });
		}));
		const conflictWatch = (file: TAbstractFile) => {
			if (!(file instanceof TFile) || !this.file) return;
			if (conflictOriginal(file.path) === this.file.path || file.path === this.file.path) this.refreshConflictBanner();
		};
		this.registerEvent(this.app.vault.on("create", conflictWatch));
		this.registerEvent(this.app.vault.on("delete", conflictWatch));
		this.registerEvent(this.app.vault.on("rename", conflictWatch));
		this.registerDomEvent(this.workspaceEl, "pointerdown", () => { this.pointerHeld = true; }, { capture: true });
		this.register(() => window.clearTimeout(this.reloadTimer));
		this.register(() => { if (this.externalRetry !== null) window.clearTimeout(this.externalRetry); });
	}

	/** Takes in a version of the open file this device did not write. */
	handleExternalContent(content: string): void {
		if (!this.file || this.loadFailed || !this.saver) return;
		const base = this.saver.lastWritten();
		if (content === base) return;
		if (this.externalRetry !== null) window.clearTimeout(this.externalRetry);
		this.externalRetry = null;
		// Swapping the document under a stroke in progress or an open text box
		// would lose what the hand is doing; wait for it to finish.
		const writing = !!this.workspaceEl.ownerDocument.activeElement?.closest(".notelens-office-app");
		if (this.pointerHeld || this.isDrawing || this.activeTextEditor || (writing && this.workspaceEl.contains(this.workspaceEl.ownerDocument.activeElement))) {
			this.externalRetry = window.setTimeout(() => {
				this.externalRetry = null;
				if (!this.file) return;
				void this.app.vault.read(this.file).then(latest => this.handleExternalContent(latest)).catch(() => { /* retried on the next change */ });
			}, 800);
			return;
		}

		let remote: OneNoteDocument | null = null;
		try {
			const parsed: unknown = content.trim() ? JSON.parse(content) : null;
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) remote = migrateDocument(parsed);
		} catch { remote = null; }
		// An empty or half-written file (a sync tool mid-transfer) is not a
		// version to adopt: this device's copy stays and the next save restores it.
		this.saver.prime(content);
		if (!remote) {
			this.save();
			return;
		}

		if (!this.saver.hasPendingChanges()) {
			if (JSON.stringify(remote) === JSON.stringify(this.data)) return;
			this.history?.push();
			this.adoptDocument(remote);
			new Notice(tr("Pizarra actualizada desde otro dispositivo."), 4000);
			return;
		}

		let ancestor: OneNoteDocument | null = null;
		try {
			const parsedBase: unknown = base ? JSON.parse(base) : null;
			if (parsedBase && typeof parsedBase === "object" && !Array.isArray(parsedBase)) ancestor = migrateDocument(parsedBase);
		} catch { ancestor = null; }
		this.history?.push();
		this.adoptDocument(mergeDocuments(ancestor, this.data, remote));
		this.save();
		new Notice(tr("Pizarra fusionada con los cambios de otro dispositivo."), 4000);
	}

	/** Replaces the document on screen, keeping the camera where the user left it. */
	private adoptDocument(doc: OneNoteDocument): void {
		const camera = { ...this.data.viewTransform };
		const activeId = this.data.activePageId;
		this.data = doc;
		const page = doc.pages.find(item => item.id === activeId) ?? doc.pages[0];
		if (page.id === activeId) page.viewTransform = camera;
		this.applyPageMeta(page);
		this.clearSelection(false);
		this.renderAll();
		this.updateBackground();
		panelHooks(this.workspaceEl).__refreshTitle?.();
		panelHooks(this.workspaceEl).__refreshPages?.();
		panelHooks(this.workspaceEl).__refreshBookmarks?.();
		this.refreshTagSummary();
		this.renderMiniMap();
	}

	/** Conflict copies of the open board that a sync tool left next to it. */
	private conflictCopies(): TFile[] {
		if (!this.file) return [];
		const path = this.file.path;
		return this.app.vault.getFiles().filter(file => conflictOriginal(file.path) === path && !this.ignoredConflicts.has(file.path));
	}

	private refreshConflictBanner(): void {
		this.syncBannerEl?.remove();
		this.syncBannerEl = null;
		if (!this.workspaceEl || !this.file || this.loadFailed) return;

		const originalPath = conflictOriginal(this.file.path);
		const original = originalPath ? this.app.vault.getAbstractFileByPath(originalPath) : null;
		if (original instanceof TFile) {
			const banner = this.buildSyncBanner(tr("Esta pizarra es una copia en conflicto de «{name}».", { name: original.basename }));
			const merge = banner.createEl("button", { cls: "notelens-sync-action mod-cta", text: tr("Fusionar en la original") });
			merge.onclick = () => void this.mergeIntoOriginal(original);
			return;
		}

		const copies = this.conflictCopies();
		if (copies.length === 0) return;
		const banner = this.buildSyncBanner(copies.length === 1
			? tr("Otro dispositivo dejó una copia en conflicto de esta pizarra.")
			: tr("Otros dispositivos dejaron {n} copias en conflicto de esta pizarra.", { n: copies.length }));
		const merge = banner.createEl("button", { cls: "notelens-sync-action mod-cta", text: tr("Fusionar aquí") });
		merge.onclick = () => void this.mergeConflictCopies(copies);
		const ignore = banner.createEl("button", { cls: "notelens-sync-action", text: tr("Ignorar") });
		ignore.onclick = () => {
			for (const copy of copies) this.ignoredConflicts.add(copy.path);
			this.refreshConflictBanner();
		};
	}

	private buildSyncBanner(message: string): HTMLElement {
		const banner = this.workspaceEl.createDiv({ cls: "notelens-sync-banner" });
		banner.createSpan({ cls: "notelens-sync-message", text: message });
		banner.addEventListener("pointerdown", event => event.stopPropagation());
		this.syncBannerEl = banner;
		return banner;
	}

	private async readBoard(file: TFile): Promise<OneNoteDocument | null> {
		try {
			const parsed: unknown = JSON.parse(await this.app.vault.read(file));
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
			return migrateDocument(parsed);
		} catch {
			return null;
		}
	}

	private async trashCopy(file: TFile): Promise<void> {
		await this.app.fileManager.trashFile(file);
	}

	/** Brings the elements of the conflict copies into the open board; this board wins on a shared id. */
	private async mergeConflictCopies(copies: TFile[]): Promise<void> {
		this.commitTextEditor();
		let merged = this.data;
		const taken: TFile[] = [];
		for (const copy of copies) {
			const doc = await this.readBoard(copy);
			if (!doc) {
				new Notice(tr("No se ha podido leer «{name}»; se deja donde está.", { name: copy.basename }), 6000);
				continue;
			}
			merged = mergeDocuments(null, merged, doc);
			taken.push(copy);
		}
		if (taken.length === 0) return;
		this.history?.push();
		this.adoptDocument(merged);
		this.save();
		if (!await this.saver.flush(this.data)) return;
		for (const copy of taken) {
			this.ignoredConflicts.add(copy.path);
			await this.trashCopy(copy).catch(() => { /* already folded in; the file just stays */ });
		}
		new Notice(tr("Copia en conflicto fusionada."), 4000);
		this.refreshConflictBanner();
	}

	/** Puts this copy's elements into the original board and opens that one instead. */
	private async mergeIntoOriginal(original: TFile): Promise<void> {
		if (!this.file) return;
		this.commitTextEditor();
		if (!await this.saver.flush(this.data)) return;
		const target = await this.readBoard(original);
		if (!target) {
			new Notice(tr("No se ha podido leer «{name}»; se deja donde está.", { name: original.basename }), 6000);
			return;
		}
		const merged = mergeDocuments(null, target, this.data);
		const copy = this.file;
		await this.app.vault.process(original, () => JSON.stringify(merged));
		await this.leaf.openFile(original);
		await this.trashCopy(copy).catch(() => { /* the copy stays; the original now holds everything */ });
		new Notice(tr("Copia en conflicto fusionada."), 4000);
	}

	// ------------------------------------------------------------------

	save(): void {
		if (this.loadFailed) return;
		// Anything added to a blank page, by any path, sends the welcome away.
		if (this.emptyHintEl) this.updateEmptyHint();
		this.syncActivePageMeta();
		this.saver?.scheduleSave(this.data);
	}
}

/** Classic sticky-note paper colours, warmest first. */
/** The crossed-out dot that takes a colour or a highlight back off a fragment. */
function addPlainSwatch(bar: HTMLElement, title: string, clear: () => void, square = false): void {
	const dot = bar.createDiv({ cls: "onenote-color-dot notelens-format-color notelens-format-none" });
	if (square) dot.addClass("notelens-format-mark-color");
	dot.title = tr(title);
	dot.onclick = clear;
}

const STICKY_COLORS = ["#fff2a8", "#ffd9a0", "#ffd7e5", "#d8f5c9", "#cde8ff", "#eadbff", "#f4f1e8"];

/** Same colour, lighter (amount > 0) or darker (amount < 0). */
function shadeColor(hex: string, amount: number): string {
	const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	if (!match) return hex;
	const value = parseInt(match[1], 16);
	const mix = (channel: number) => {
		const target = amount < 0 ? 0 : 255;
		return Math.round(channel + (target - channel) * Math.abs(amount));
	};
	const r = mix((value >> 16) & 255), g = mix((value >> 8) & 255), b = mix(value & 255);
	return `rgb(${r}, ${g}, ${b})`;
}

/** A stable lean between -2.2 and 2.2 degrees, derived from the note's id. */
function stickyTilt(id: string): string {
	let hash = 0;
	for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) & 0xffff;
	return ((hash % 45) / 10 - 2.2).toFixed(1);
}
