import { App, Modal, Notice, setIcon } from "obsidian";
import { BadgeChecklistItem, BadgeImage, genId } from "./types";
import { TAG_BOARD, adaptDrawing, inkHexOnPaper } from "./tag-ink";
import { tr } from "./i18n";

const HOVER_NOTE_BOARD_WIDTH = TAG_BOARD.w;
const HOVER_NOTE_BOARD_HEIGHT = TAG_BOARD.h;
/**
 * The pad is drawn on at more pixels than the coordinates it stores, so it can
 * be shown as big as the window allows — and read back just as sharp on the
 * note card — while a drawing made before this still lines up with its images.
 */
const BOARD_PIXEL_SCALE = 2;

/** Everything saved by an Important, Question, Idea, Task or Floating Note badge. */
export interface HoverNoteContent {
	title: string;
	text: string;
	sketch?: string;
	images?: BadgeImage[];
	checklist?: BadgeChecklistItem[];
}

/** How the editor presents itself: which tag it is, and the paper of the board it belongs to. */
export interface HoverNoteLook {
	/** What a tag of this kind is called when it has no title of its own. */
	name: string;
	icon: string;
	color: string;
	paper: { color: string; light: boolean };
	placeholder?: string;
	taskMode?: boolean;
}

interface SketchStroke {
	/** The rubber is a stroke too, so it can be undone like any other. */
	erase?: boolean;
	color: string;
	width: number;
	points: { x: number; y: number }[];
}

type BoardAction =
	| { kind: "draw"; stroke: SketchStroke }
	| { kind: "move"; image: BadgeImage; px: number; py: number; x: number; y: number }
	| { kind: "resize"; image: BadgeImage; px: number; py: number; w: number; h: number };

const SKETCH_COLORS = ["#f8fafc", "#38bdf8", "#f472b6", "#facc15", "#4ade80", "#a78bfa"];
const MAX_IMAGE_SOURCE_EDGE = 1600;
const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGES = 12;

const bounded = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/** Editor shared by all quick tags: title, text, drawing and pinned images. */
export class HoverNoteModal extends Modal {
	private noteTitle: string;
	private text: string;
	private sketch: string | undefined;
	private images: BadgeImage[];
	private checklist: BadgeChecklistItem[];
	private strokes: SketchStroke[] = [];
	private baseImage: HTMLImageElement | null = null;
	private taskMode: boolean;
	private loadedImages = new Map<string, HTMLImageElement>();
	private selectedImageId: string | null = null;
	private color = SKETCH_COLORS[0];
	private width = 4;
	private mode: "text" | "sketch";
	private boardTool: "draw" | "erase" | "select" = "draw";

	constructor(
		app: App,
		private look: HoverNoteLook,
		initial: HoverNoteContent,
		private onSubmit: (content: HoverNoteContent | null) => void
	) {
		super(app);
		this.taskMode = !!look.taskMode;
		this.noteTitle = initial.title?.trim() || look.name;
		this.text = initial.text ?? "";
		this.sketch = initial.sketch;
		this.images = (initial.images ?? []).map(image => ({ ...image }));
		this.checklist = (initial.checklist ?? []).map(item => ({ ...item }));
		this.mode = (this.sketch || this.images.length) && !this.text.trim() && !this.checklist.length ? "sketch" : "text";
	}

	override onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("notelens-hover-note-modal");
		this.keepOpenOnOutsideTouch();
		contentEl.empty();
		contentEl.addClass("notelens-hover-note");
		contentEl.style.setProperty("--tag-color", this.look.color);

		// The tag and its name are the heading; there is nothing else to say up here.
		const heading = contentEl.createDiv({ cls: "notelens-hover-note-heading" });
		setIcon(heading.createSpan({ cls: "notelens-hover-note-kind" }), this.look.icon);
		const titleInput = heading.createEl("input", { cls: "notelens-hover-note-title-input", type: "text" });
		titleInput.value = this.noteTitle;
		titleInput.maxLength = 120;
		titleInput.placeholder = this.look.name;
		titleInput.setAttr("aria-label", tr("Título de la etiqueta"));
		titleInput.addEventListener("input", () => { this.noteTitle = titleInput.value; });

		const tabs = contentEl.createDiv({ cls: "notelens-hover-note-tabs" });
		const tabText = tabs.createEl("button", { cls: "notelens-hover-note-tab", type: "button" });
		setIcon(tabText.createSpan(), this.taskMode ? "list-checks" : "type");
		tabText.createSpan({ text: this.taskMode ? tr("Lista") : tr("Nota") });
		const tabSketch = tabs.createEl("button", { cls: "notelens-hover-note-tab", type: "button" });
		setIcon(tabSketch.createSpan(), "pen-line");
		tabSketch.createSpan({ text: tr("Dibujo") });

		const textPane = contentEl.createDiv({ cls: `notelens-hover-note-pane ${this.taskMode ? "is-task" : ""}` });
		let checklistList: HTMLElement | null = null;
		let checklistProgress: HTMLElement | null = null;
		const updateChecklistProgress = () => {
			if (!checklistProgress) return;
			const items = this.checklist.filter(item => item.text.trim() || item.sketch);
			const completed = items.filter(item => item.done).length;
			checklistProgress.setText(items.length ? tr("{p0}/{p1} completados", { p0: completed, p1: items.length }) : tr("Sin pasos todavía"));
		};
		let renderChecklist: (focusId?: string) => void = () => {};
		const addChecklistItem = (afterIndex = this.checklist.length - 1) => {
			const item: BadgeChecklistItem = { id: genId("task_item"), text: "", done: false };
			this.checklist.splice(Math.max(0, afterIndex + 1), 0, item);
			renderChecklist(item.id);
		};
		renderChecklist = (focusId?: string) => {
			if (!checklistList) return;
			checklistList.empty();
			for (const [index, item] of this.checklist.entries()) {
				const row = checklistList.createDiv({ cls: "notelens-task-checklist-row" });
				row.toggleClass("is-done", item.done);
				const checkbox = row.createEl("input", { cls: "notelens-task-checklist-box", type: "checkbox" });
				checkbox.checked = item.done;
				checkbox.setAttr("aria-label", tr("Marcar paso {p0}", { p0: index + 1 }));
				const input = row.createEl("input", { cls: "notelens-task-checklist-input", type: "text" });
				input.value = item.text;
				input.maxLength = 500;
				input.placeholder = tr("Paso {p0}", { p0: index + 1 });
				// Pen-only users write the step by hand instead of typing it.
				const pad = row.createDiv({ cls: "notelens-task-checklist-pad" });
				pad.style.backgroundColor = this.look.paper.color;
				pad.toggleClass("is-light", this.look.paper.light);
				const padCanvas = pad.createEl("canvas");
				const padHint = pad.createDiv({ cls: "notelens-task-checklist-pad-hint", text: tr("Escribe el paso {p0} a mano", { p0: index + 1 }) });
				const padClear = pad.createEl("button", { cls: "notelens-task-checklist-pad-clear", type: "button" });
				setIcon(padClear, "eraser");
				padClear.title = tr("Borrar lo escrito a mano");
				const handwriting = new StepPad(padCanvas, item.sketch, this.look.paper.light, (data) => {
					item.sketch = data;
					padHint.toggleClass("hidden-hint", !!data);
					updateChecklistProgress();
				});
				padClear.onclick = () => handwriting.clear();
				const modeBtn = row.createEl("button", { cls: "notelens-task-checklist-mode", type: "button" });
				const applyStepMode = (drawn: boolean) => {
					row.toggleClass("is-drawn", drawn);
					input.style.display = drawn ? "none" : "";
					pad.style.display = drawn ? "" : "none";
					modeBtn.empty();
					setIcon(modeBtn, drawn ? "type" : "pen-line");
					modeBtn.title = drawn ? tr("Escribir este paso con el teclado") : tr("Escribir este paso a mano");
					if (drawn) handwriting.redraw();
				};
				modeBtn.onclick = () => {
					const drawn = !row.hasClass("is-drawn");
					if (!drawn) { handwriting.clear(); item.sketch = undefined; }
					applyStepMode(drawn);
					if (!drawn) window.requestAnimationFrame(() => input.focus());
					updateChecklistProgress();
				};
				applyStepMode(!!item.sketch);
				const remove = row.createEl("button", { cls: "notelens-task-checklist-remove", type: "button" });
				setIcon(remove, "x");
				remove.title = tr("Eliminar paso");
				checkbox.onchange = () => {
					item.done = checkbox.checked;
					row.toggleClass("is-done", item.done);
					updateChecklistProgress();
				};
				input.addEventListener("input", () => { item.text = input.value; updateChecklistProgress(); });
				input.addEventListener("keydown", (event) => {
					if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); submit(); return; }
					if (event.key === "Enter") { event.preventDefault(); addChecklistItem(index); }
					else if (event.key === "Backspace" && !input.value && this.checklist.length > 1) {
						event.preventDefault();
						const next = this.checklist[index - 1]?.id ?? this.checklist[index + 1]?.id;
						this.checklist.splice(index, 1);
						renderChecklist(next);
					}
				});
				remove.onclick = () => {
					const next = this.checklist[index + 1]?.id ?? this.checklist[index - 1]?.id;
					this.checklist.splice(index, 1);
					if (!this.checklist.length) this.checklist.push({ id: genId("task_item"), text: "", done: false });
					renderChecklist(next ?? this.checklist[0].id);
				};
				if (item.id === focusId) window.requestAnimationFrame(() => input.focus());
			}
			updateChecklistProgress();
		};

		if (this.taskMode) {
			const checklistHeader = textPane.createDiv({ cls: "notelens-task-checklist-header" });
			const checklistHeading = checklistHeader.createDiv({ cls: "notelens-task-checklist-heading" });
			checklistHeading.createSpan({ text: tr("Pasos de la tarea") });
			checklistProgress = checklistHeading.createSpan({ cls: "notelens-task-checklist-progress" });
			const addItem = checklistHeader.createEl("button", { cls: "notelens-task-checklist-add", type: "button" });
			setIcon(addItem, "plus");
			addItem.createSpan({ text: tr("Añadir paso") });
			addItem.onclick = () => addChecklistItem();
			checklistList = textPane.createDiv({ cls: "notelens-task-checklist" });
			if (!this.checklist.length) this.checklist.push({ id: genId("task_item"), text: "", done: false });
			renderChecklist();
			textPane.createDiv({ cls: "notelens-task-description-label", text: tr("Notas de la tarea") });
		}

		const area = textPane.createEl("textarea", { cls: `notelens-prompt-textarea ${this.taskMode ? "notelens-task-description" : ""}` });
		area.value = this.text;
		area.placeholder = this.taskMode ? tr("Descripción, fecha, enlaces o detalles opcionales…") : this.look.placeholder ? tr(this.look.placeholder) : tr("Escribe lo que quieras recordar…");
		area.rows = this.taskMode ? 3 : 7;
		area.addEventListener("input", () => { this.text = area.value; });
		area.addEventListener("keydown", (event) => {
			if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); submit(); }
		});

		const sketchPane = contentEl.createDiv({ cls: "notelens-hover-note-pane" });
		const toolbar = sketchPane.createDiv({ cls: "notelens-hover-note-tools" });
		const tool = (icon: string, title: string, parent = toolbar) => {
			const button = parent.createEl("button", { cls: "notelens-hover-note-tool", type: "button" });
			setIcon(button, icon);
			button.title = title;
			button.setAttr("aria-label", title);
			return button;
		};
		const hands = toolbar.createDiv({ cls: "notelens-hover-note-group" });
		const drawBtn = tool("pen-line", tr("Dibujar"), hands);
		const eraseBtn = tool("eraser", tr("Goma"), hands);
		const selectBtn = tool("mouse-pointer-2", tr("Mover o redimensionar imágenes"), hands);

		const { light } = this.look.paper;
		const inks = toolbar.createDiv({ cls: "notelens-hover-note-group is-inks" });
		const swatches: HTMLElement[] = [];
		for (const color of SKETCH_COLORS) {
			const swatch = inks.createEl("button", { cls: "notelens-hover-note-swatch", type: "button" });
			swatch.style.setProperty("--swatch", inkHexOnPaper(color, light));
			swatch.title = tr("Tinta");
			swatch.setAttr("aria-label", tr("Tinta {p0}", { p0: swatches.length + 1 }));
			swatch.onclick = () => { this.color = color; selectTool("draw"); };
			swatches.push(swatch);
		}
		const sizes = toolbar.createDiv({ cls: "notelens-hover-note-group" });
		const widths: [HTMLElement, number][] = [];
		for (const width of [2, 4, 8]) {
			const button = sizes.createEl("button", { cls: "notelens-hover-note-width", type: "button" });
			const dot = button.createDiv();
			dot.setCssStyles({ width: `${3 + width * 1.5}px`, height: `${3 + width * 1.5}px` });
			button.title = `${width} px`;
			button.setAttr("aria-label", tr("Grosor {p0}", { p0: width }));
			button.onclick = () => { this.width = width; if (this.boardTool === "select") selectTool("draw"); else refreshTools(); };
			widths.push([button, width]);
		}
		const extras = toolbar.createDiv({ cls: "notelens-hover-note-group is-end" });
		const uploadBtn = tool("image-plus", tr("Subir imágenes desde el dispositivo"), extras);
		const pasteBtn = tool("clipboard-paste", tr("Pegar imagen del portapapeles"), extras);
		const undoBtn = tool("undo-2", tr("Deshacer"), extras);
		const redoBtn = tool("redo-2", tr("Rehacer"), extras);
		const clearBtn = tool("trash-2", tr("Vaciar el dibujo"), extras);
		const imageInput = sketchPane.createEl("input", { cls: "notelens-hover-note-file", type: "file" });
		imageInput.accept = "image/*";
		imageInput.multiple = true;

		const board = sketchPane.createDiv({ cls: "notelens-hover-note-board" });
		board.style.backgroundColor = this.look.paper.color;
		board.toggleClass("is-light", light);
		const canvas = board.createEl("canvas");
		canvas.tabIndex = 0;
		// No width in pixels here: the stylesheet grows the pad to fill the dialog,
		// and the canvas keeps its shape from the size of its own bitmap.
		const dpr = (window.devicePixelRatio || 1) * BOARD_PIXEL_SCALE;
		canvas.width = HOVER_NOTE_BOARD_WIDTH * dpr;
		canvas.height = HOVER_NOTE_BOARD_HEIGHT * dpr;
		const ctx = canvas.getContext("2d");
		const hint = board.createDiv({ cls: "notelens-hover-note-hint", text: tr("Dibuja aquí, o pega y suelta una imagen") });
		const imageTray = sketchPane.createDiv({ cls: "notelens-hover-note-images" });

		const drawStroke = (context: CanvasRenderingContext2D, stroke: SketchStroke, onLight: boolean) => {
			const points = stroke.points;
			if (!points.length) return;
			const ink = inkHexOnPaper(stroke.color, onLight);
			context.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
			context.strokeStyle = ink;
			context.lineWidth = stroke.width;
			context.lineCap = "round";
			context.lineJoin = "round";
			context.beginPath();
			if (points.length === 1) {
				context.arc(points[0].x, points[0].y, stroke.width / 2, 0, Math.PI * 2);
				context.fillStyle = ink;
				context.fill();
				return;
			}
			context.moveTo(points[0].x, points[0].y);
			for (let index = 1; index < points.length - 1; index++) {
				context.quadraticCurveTo(points[index].x, points[index].y, (points[index].x + points[index + 1].x) / 2, (points[index].y + points[index + 1].y) / 2);
			}
			context.lineTo(points[points.length - 1].x, points[points.length - 1].y);
			context.stroke();
		};

		const requestImage = (image: BadgeImage): HTMLImageElement | null => {
			const cached = this.loadedImages.get(image.id);
			if (cached) return cached;
			const node = new Image();
			node.onload = () => redraw();
			node.src = image.src;
			this.loadedImages.set(image.id, node);
			return node.complete ? node : null;
		};

		// The ink lives on sheets of its own, so the rubber never touches an image under it.
		const sheet = () => { const c = createEl("canvas"); c.width = canvas.width; c.height = canvas.height; return c; };
		const settled = sheet(), live = sheet();
		let settledFor = -1;
		let version = 0;
		let current: SketchStroke | null = null;
		let shownBase: CanvasImageSource | null = null;
		const inkTo = (target: HTMLCanvasElement, onLight: boolean, upTo?: SketchStroke | null) => {
			const context = target.getContext("2d");
			if (!context) return;
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.globalCompositeOperation = "source-over";
			context.clearRect(0, 0, target.width, target.height);
			context.setTransform(dpr, 0, 0, dpr, 0, 0);
			const base = onLight ? shownBase : this.baseImage;
			if (this.baseImage && base) context.drawImage(base, 0, 0, HOVER_NOTE_BOARD_WIDTH, HOVER_NOTE_BOARD_HEIGHT);
			for (const stroke of this.strokes) if (stroke !== upTo) drawStroke(context, stroke, onLight);
			context.globalCompositeOperation = "source-over";
		};

		const paint = (target: HTMLCanvasElement, context: CanvasRenderingContext2D, includeSelection: boolean) => {
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.clearRect(0, 0, target.width, target.height);
			context.setTransform(dpr, 0, 0, dpr, 0, 0);
			for (const image of this.images) {
				const node = requestImage(image);
				if (node?.complete && node.naturalWidth) context.drawImage(node, image.x, image.y, image.w, image.h);
			}
			// While a line is being drawn only that line is new: the rest is already on its sheet.
			if (settledFor !== version) { inkTo(settled, light, current); settledFor = version; }
			let ink = settled;
			const pen = current && live.getContext("2d");
			if (current && pen) {
				pen.setTransform(1, 0, 0, 1, 0, 0);
				pen.globalCompositeOperation = "source-over";
				pen.clearRect(0, 0, live.width, live.height);
				pen.drawImage(settled, 0, 0);
				pen.setTransform(dpr, 0, 0, dpr, 0, 0);
				drawStroke(pen, current, light);
				ink = live;
			}
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.drawImage(ink, 0, 0);
			context.setTransform(dpr, 0, 0, dpr, 0, 0);
			if (includeSelection && this.selectedImageId) {
				const selected = this.images.find(image => image.id === this.selectedImageId);
				if (selected) {
					context.save();
					context.strokeStyle = "#38bdf8";
					context.lineWidth = 2;
					context.setLineDash([6, 4]);
					context.strokeRect(selected.x - 1, selected.y - 1, selected.w + 2, selected.h + 2);
					context.setLineDash([]);
					context.fillStyle = "#f8fafc";
					context.strokeStyle = "#0f6cbd";
					context.lineWidth = 2;
					context.fillRect(selected.x + selected.w - 6, selected.y + selected.h - 6, 12, 12);
					context.strokeRect(selected.x + selected.w - 6, selected.y + selected.h - 6, 12, 12);
					context.restore();
				}
			}
		};

		let queued = 0;
		const redrawNow = () => {
			queued = 0;
			if (!ctx) return;
			paint(canvas, ctx, this.boardTool === "select");
			board.setAttr("data-board-tool", this.boardTool);
			board.toggleClass("has-image-selection", !!this.selectedImageId && this.boardTool === "select");
			hint.toggleClass("hidden-hint", !!this.baseImage || this.strokes.length > 0 || this.images.length > 0);
		};
		const redraw = () => { if (!queued) queued = window.requestAnimationFrame(redrawNow); };

		// Undo goes back through whole states of the ink: a stroke, a rubbing or an emptied board.
		interface InkState { strokes: SketchStroke[]; base: HTMLImageElement | null; shown: CanvasImageSource | null }
		const past: InkState[] = [], future: InkState[] = [];
		const state = (): InkState => ({ strokes: [...this.strokes], base: this.baseImage, shown: shownBase });
		const remember = () => { past.push(state()); future.length = 0; };
		const inkChanged = () => { version++; refreshTools(); redraw(); };
		const travel = (from: InkState[], to: InkState[]) => {
			const next = from.pop();
			if (!next) return;
			to.push(state());
			this.strokes = next.strokes; this.baseImage = next.base; shownBase = next.shown;
			inkChanged();
		};

		const removeImageById = (id: string) => {
			this.images = this.images.filter(image => image.id !== id);
			this.loadedImages.delete(id);
			if (this.selectedImageId === id) this.selectedImageId = null;
			refreshTools();
			renderImageTray();
			redraw();
		};

		const renderImageTray = () => {
			imageTray.empty();
			imageTray.toggleClass("hidden", this.images.length === 0);
			if (!this.images.length) return;
			const heading = imageTray.createDiv({ cls: "notelens-hover-note-images-heading" });
			heading.createSpan({ text: tr("Imágenes ({p0})", { p0: this.images.length }) });
			heading.createSpan({ text: tr("Selecciona una para moverla o cambiar su tamaño") });
			const list = imageTray.createDiv({ cls: "notelens-hover-note-images-list" });
			for (const image of this.images) {
				const item = list.createDiv({ cls: "notelens-hover-note-image-chip" });
				item.toggleClass("active", image.id === this.selectedImageId);
				const pick = item.createEl("button", { cls: "notelens-hover-note-image-pick", type: "button" });
				const preview = pick.createEl("img");
				preview.src = image.src;
				preview.alt = "";
				pick.createSpan({ text: image.name });
				pick.onclick = () => {
					this.selectedImageId = image.id;
					this.boardTool = "select";
					refreshTools();
					renderImageTray();
					redraw();
				};
				const remove = item.createEl("button", { cls: "notelens-hover-note-image-remove", type: "button" });
				setIcon(remove, "x");
				remove.title = tr("Quitar {p0}", { p0: image.name });
				remove.onclick = (event) => { event.stopPropagation(); removeImageById(image.id); };
			}
		};

		const refreshTools = () => {
			drawBtn.toggleClass("active", this.boardTool === "draw");
			eraseBtn.toggleClass("active", this.boardTool === "erase");
			// There is nothing to move until there is an image.
			selectBtn.toggleClass("hidden", !this.images.length);
			undoBtn.disabled = !past.length;
			redoBtn.disabled = !future.length;
			clearBtn.disabled = !this.strokes.length && !this.baseImage;
			selectBtn.toggleClass("active", this.boardTool === "select");
			swatches.forEach((swatch, index) => swatch.toggleClass("active", this.boardTool === "draw" && SKETCH_COLORS[index] === this.color));
			for (const [button, width] of widths) button.toggleClass("active", width === this.width);
		};

		const selectTool = (tool: "draw" | "erase" | "select") => {
			this.boardTool = tool;
			if (tool !== "select") this.selectedImageId = null;
			refreshTools();
			renderImageTray();
			redraw();
		};
		drawBtn.onclick = () => selectTool("draw");
		eraseBtn.onclick = () => selectTool("erase");
		selectBtn.onclick = () => selectTool("select");

		if (this.sketch) {
			const image = new Image();
			image.onload = () => { this.baseImage = image; shownBase = light ? adaptDrawing(image, true) : image; inkChanged(); };
			image.src = this.sketch;
		}

		let action: BoardAction | null = null;
		const pointAt = (event: { clientX: number; clientY: number }) => {
			const rect = canvas.getBoundingClientRect();
			return {
				x: (event.clientX - rect.left) * (HOVER_NOTE_BOARD_WIDTH / rect.width),
				y: (event.clientY - rect.top) * (HOVER_NOTE_BOARD_HEIGHT / rect.height)
			};
		};
		let lastBoardPoint = { x: HOVER_NOTE_BOARD_WIDTH / 2, y: HOVER_NOTE_BOARD_HEIGHT / 2 };
		const imageAt = (x: number, y: number): BadgeImage | undefined => [...this.images].reverse().find(image => x >= image.x && x <= image.x + image.w && y >= image.y && y <= image.y + image.h);
		canvas.addEventListener("pointerdown", (event) => {
			if (event.button !== 0 && event.button !== 5) return;
			event.preventDefault();
			canvas.focus({ preventScroll: true });
			canvas.setPointerCapture(event.pointerId);
			const point = pointAt(event);
			lastBoardPoint = point;
			if (this.boardTool === "select") {
				const selected = this.images.find(image => image.id === this.selectedImageId);
				if (selected && Math.hypot(point.x - (selected.x + selected.w), point.y - (selected.y + selected.h)) <= 18) {
					action = { kind: "resize", image: selected, px: point.x, py: point.y, w: selected.w, h: selected.h };
				} else {
					const image = imageAt(point.x, point.y);
					this.selectedImageId = image?.id ?? null;
					if (image) action = { kind: "move", image, px: point.x, py: point.y, x: image.x, y: image.y };
				}
				renderImageTray();
				refreshTools();
				redraw();
				return;
			}
			const erase = this.boardTool === "erase" || event.button === 5;
			const stroke: SketchStroke = { color: this.color, width: erase ? 10 + this.width * 3 : this.width, points: [point], ...(erase ? { erase } : {}) };
			remember();
			current = stroke;
			this.strokes.push(stroke);
			version++;
			action = { kind: "draw", stroke };
			redraw();
		});
		canvas.addEventListener("pointermove", (event) => {
			const point = pointAt(event);
			lastBoardPoint = point;
			if (!action) return;
			if (action.kind === "draw") {
				// The stylus reports more often than the screen paints: every point counts for a round line.
				const all = event.getCoalescedEvents?.() ?? [];
				for (const step of all.length ? all : [event]) action.stroke.points.push(pointAt(step));
			} else if (action.kind === "move") {
				action.image.x = bounded(action.x + point.x - action.px, 0, HOVER_NOTE_BOARD_WIDTH - action.image.w);
				action.image.y = bounded(action.y + point.y - action.py, 0, HOVER_NOTE_BOARD_HEIGHT - action.image.h);
			} else {
				const ratio = action.w / action.h;
				let width = bounded(action.w + point.x - action.px, 48, HOVER_NOTE_BOARD_WIDTH - action.image.x);
				let height = width / ratio;
				if (height > HOVER_NOTE_BOARD_HEIGHT - action.image.y) {
					height = HOVER_NOTE_BOARD_HEIGHT - action.image.y;
					width = height * ratio;
				}
				action.image.w = width;
				action.image.h = height;
			}
			redraw();
		});
		const finishAction = () => {
			if (!action) return;
			action = null;
			if (!current) return;
			current = null;
			inkChanged();
		};
		canvas.addEventListener("pointerup", finishAction);
		canvas.addEventListener("pointercancel", finishAction);

		const removeSelectedImage = () => {
			if (!this.selectedImageId) return;
			removeImageById(this.selectedImageId);
		};
		canvas.addEventListener("keydown", (event) => {
			if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
				event.preventDefault();
				if (event.key.toLowerCase() === "y" || event.shiftKey) travel(future, past); else travel(past, future);
				return;
			}
			if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); submit(); return; }
			if ((event.key === "Delete" || event.key === "Backspace") && this.selectedImageId) {
				event.preventDefault();
				removeSelectedImage();
			}
		});

		const addFiles = async (files: File[], anchor = lastBoardPoint) => {
			const available = MAX_IMAGES - this.images.length;
			if (available <= 0) { new Notice(tr("Cada etiqueta admite hasta {p0} imágenes.", { p0: MAX_IMAGES })); return; }
			const accepted = files.filter(file => file.type.startsWith("image/")).slice(0, available);
			if (!accepted.length) { new Notice(tr("Selecciona un archivo de imagen válido.")); return; }
			const placement = { ...anchor };
			for (const file of accepted) {
				try {
					const image = await this.prepareImage(file, this.images.length, placement);
					this.images.push(image);
					this.selectedImageId = image.id;
				} catch (error) {
					new Notice(error instanceof Error ? error.message : tr("No se pudo añadir {p0}.", { p0: file.name }));
				}
			}
			this.boardTool = "select";
			refreshTools();
			renderImageTray();
			redraw();
		};
		const clipboardImageFiles = (transfer: DataTransfer | null): File[] => {
			if (!transfer) return [];
			const files: File[] = [];
			const seen = new Set<string>();
			const collect = (file: File | null) => {
				if (!file || !file.type.startsWith("image/")) return;
				const key = `${file.name}:${file.type}:${file.size}:${file.lastModified}`;
				if (seen.has(key)) return;
				seen.add(key);
				files.push(file);
			};
			Array.from(transfer.files ?? []).forEach(collect);
			for (const item of Array.from(transfer.items ?? [])) {
				if (item.kind === "file" && item.type.startsWith("image/")) collect(item.getAsFile());
			}
			return files;
		};
		const fileFromDataUrl = async (src: string): Promise<File | null> => {
			if (!src.startsWith("data:image/")) return null;
			// Decoded here rather than fetched: a data: URL carries its own bytes, and
			// asking the network layer for them is both slower and a request Obsidian
			// would rather we did not make.
			const comma = src.indexOf(",");
			if (comma < 0) return null;
			const header = src.slice(5, comma);
			const type = header.split(";")[0] || "image/png";
			const payload = src.slice(comma + 1);
			let bytes: Uint8Array<ArrayBuffer>;
			try {
				const binary = header.includes("base64") ? atob(payload) : decodeURIComponent(payload);
				bytes = new Uint8Array(new ArrayBuffer(binary.length));
				for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
			} catch {
				return null;
			}
			const extension = (type.split("/")[1] || "png").replace("jpeg", "jpg").replace(/[^a-z0-9]/gi, "") || "png";
			return new File([new Blob([bytes], { type })], `portapapeles-${Date.now()}.${extension}`, { type });
		};
		const readClipboardImages = async () => {
			try {
				const clipboard = navigator.clipboard as Clipboard & { read?: () => Promise<ClipboardItem[]> };
				if (!clipboard || typeof clipboard.read !== "function") throw new Error(tr("Lectura del portapapeles no disponible"));
				const files: File[] = [];
				for (const entry of await clipboard.read()) {
					for (const type of entry.types.filter(type => type.startsWith("image/"))) {
						const blob = await entry.getType(type);
						const extension = (type.split("/")[1] || "png").replace("jpeg", "jpg").replace(/[^a-z0-9]/gi, "") || "png";
						files.push(new File([blob], `portapapeles-${Date.now()}.${extension}`, { type }));
					}
				}
				if (!files.length) { new Notice(tr("El portapapeles no contiene ninguna imagen.")); return; }
				await addFiles(files, lastBoardPoint);
			} catch {
				new Notice(tr("No pude leer la imagen del portapapeles. Prueba Ctrl+V sobre la pizarra o usa Subir imagen."));
			}
		};
		uploadBtn.onclick = () => imageInput.click();
		pasteBtn.onclick = () => void readClipboardImages();
		imageInput.onchange = () => {
			void addFiles(Array.from(imageInput.files ?? []));
			imageInput.value = "";
		};
		for (const type of ["dragenter", "dragover"]) {
			board.addEventListener(type, (event) => { event.preventDefault(); board.addClass("is-dragover"); });
		}
		for (const type of ["dragleave", "drop"]) board.addEventListener(type, () => board.removeClass("is-dragover"));
		board.addEventListener("drop", (event) => {
			event.preventDefault();
			event.stopPropagation();
			void addFiles(Array.from(event.dataTransfer?.files ?? []), pointAt(event));
		});
		contentEl.addEventListener("paste", (event) => {
			if (this.mode !== "sketch") return;
			const target = event.target as HTMLElement | null;
			if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
			event.preventDefault();
			event.stopPropagation();
			const files = clipboardImageFiles(event.clipboardData);
			if (files.length) { void addFiles(files, lastBoardPoint); return; }
			const html = event.clipboardData?.getData("text/html") ?? "";
			const plain = event.clipboardData?.getData("text/plain") ?? "";
			const htmlImage = html ? new DOMParser().parseFromString(html, "text/html").querySelector("img")?.src ?? "" : "";
			const dataUrl = htmlImage.startsWith("data:image/") ? htmlImage : plain.trim();
			if (dataUrl.startsWith("data:image/")) {
				void fileFromDataUrl(dataUrl).then(file => file ? addFiles([file], lastBoardPoint) : undefined);
				return;
			}
			void readClipboardImages();
		}, { capture: true });

		undoBtn.onclick = () => travel(past, future);
		redoBtn.onclick = () => travel(future, past);
		clearBtn.onclick = () => { remember(); this.strokes = []; this.baseImage = null; shownBase = null; inkChanged(); };

		const exportSketch = (): string | undefined => {
			if (!this.baseImage && !this.strokes.some(stroke => !stroke.erase)) return undefined;
			const output = sheet();
			inkTo(output, false);
			// All rubbed out is the same as never drawn.
			const pixels = output.getContext("2d")?.getImageData(0, 0, output.width, output.height).data;
			if (pixels) {
				let some = false;
				for (let i = 3; i < pixels.length && !some; i += 4) some = pixels[i] > 8;
				if (!some) return undefined;
			}
			return output.toDataURL("image/png");
		};

		const footer = contentEl.createDiv({ cls: "notelens-hover-note-footer" });
		footer.createSpan({ cls: "notelens-hover-note-help", text: tr("Ctrl+Enter guarda") });
		const cancel = footer.createEl("button", { text: tr("Cancelar"), type: "button" });
		const ok = footer.createEl("button", { cls: "mod-cta", text: tr("Guardar"), type: "button" });
		const submit = () => {
			const content: HoverNoteContent = {
				title: this.noteTitle.trim() || this.look.name,
				text: this.text.trim(),
				sketch: exportSketch(),
				images: this.images.length ? this.images.map(image => ({ ...image })) : undefined,
				checklist: this.taskMode
					? this.checklist.filter(item => item.text.trim() || item.sketch).map(item => ({ ...item, text: item.text.trim() }))
					: undefined
			};
			this.close();
			this.onSubmit(content);
		};
		ok.onclick = submit;
		cancel.onclick = () => this.close();
		titleInput.addEventListener("keydown", (event) => {
			if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); submit(); }
		});

		const showMode = (mode: "text" | "sketch") => {
			this.mode = mode;
			tabText.toggleClass("active", mode === "text");
			tabSketch.toggleClass("active", mode === "sketch");
			textPane.style.display = mode === "text" ? "" : "none";
			sketchPane.style.display = mode === "sketch" ? "" : "none";
			// Drawing gets the whole width of the screen it can have; writing does not need it.
			this.modalEl.toggleClass("is-sketch", mode === "sketch");
			if (mode === "text") {
				const target = this.taskMode ? checklistList?.querySelector<HTMLInputElement>(".notelens-task-checklist-input") : area;
				window.requestAnimationFrame(() => (target ?? area).focus());
			}
			else window.requestAnimationFrame(() => { redraw(); canvas.focus({ preventScroll: true }); });
		};
		tabText.onclick = () => showMode("text");
		tabSketch.onclick = () => showMode("sketch");
		refreshTools();
		renderImageTray();
		redraw();
		showMode(this.mode);
	}

	private async prepareImage(file: File, index: number, anchor: { x: number; y: number }): Promise<BadgeImage> {
		if (file.size > MAX_IMAGE_FILE_BYTES) throw new Error(tr("{p0} supera el límite de 20 MB.", { p0: file.name }));
		const source = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error(tr("No se pudo leer {p0}.", { p0: file.name })));
			reader.onerror = () => reject(new Error(tr("No se pudo leer {p0}.", { p0: file.name })));
			reader.readAsDataURL(file);
		});
		const node = await new Promise<HTMLImageElement>((resolve, reject) => {
			const image = new Image();
			image.onload = () => resolve(image);
			image.onerror = () => reject(new Error(tr("{p0} no contiene una imagen compatible.", { p0: file.name })));
			image.src = source;
		});
		let src = source;
		const encode = (maxEdge: number, quality: number): string => {
			const scale = Math.min(1, maxEdge / Math.max(node.naturalWidth, node.naturalHeight));
			const output = createEl("canvas");
			output.width = Math.max(1, Math.round(node.naturalWidth * scale));
			output.height = Math.max(1, Math.round(node.naturalHeight * scale));
			output.getContext("2d")?.drawImage(node, 0, 0, output.width, output.height);
			return output.toDataURL("image/webp", quality);
		};
		if (Math.max(node.naturalWidth, node.naturalHeight) > MAX_IMAGE_SOURCE_EDGE || source.length > 3_000_000) {
			src = encode(MAX_IMAGE_SOURCE_EDGE, 0.88);
			if (src.length > 5_000_000) src = encode(1100, 0.78);
		}
		if (src.length > 6_000_000) throw new Error(tr("{p0} sigue siendo demasiado grande después de optimizarla.", { p0: file.name }));
		let scale = Math.min(260 / node.naturalWidth, 180 / node.naturalHeight, 1);
		if (Math.max(node.naturalWidth * scale, node.naturalHeight * scale) < 72) {
			scale = 72 / Math.max(node.naturalWidth, node.naturalHeight);
		}
		const w = Math.max(24, node.naturalWidth * scale);
		const h = Math.max(24, node.naturalHeight * scale);
		const offset = (index % 5) * 12;
		return {
			id: genId("badge_image"),
			name: file.name || "Imagen",
			src,
			x: bounded(anchor.x - w / 2 + offset, 0, HOVER_NOTE_BOARD_WIDTH - w),
			y: bounded(anchor.y - h / 2 + offset, 0, HOVER_NOTE_BOARD_HEIGHT - h),
			w,
			h
		};
	}

	/**
	 * A note holds written work, so the dimmed background stops dismissing it:
	 * on a tablet the heel of a hand lands there far too easily. The taps are
	 * swallowed on the way down — before Obsidian's own listener on the
	 * background can see them — leaving Guardar and Cancelar as the ways out.
	 */
	private keepOpenOnOutsideTouch(): void {
		const swallow = (event: Event) => {
			const target = event.target;
			if (target instanceof Node && this.modalEl.contains(target)) return;
			event.stopPropagation();
			event.preventDefault();
		};
		for (const type of ["pointerdown", "mousedown", "touchstart", "click"]) {
			this.containerEl.addEventListener(type, swallow, true);
		}
	}

	override onClose(): void {
		this.loadedImages.clear();
		this.contentEl.empty();
	}
}


/**
 * One-line handwriting surface for a task step. Small on purpose: it holds a
 * short phrase written with a stylus, and reports a trimmed PNG so an empty
 * pad never saves an image.
 */
class StepPad {
	private readonly ctx: CanvasRenderingContext2D | null;
	private readonly dpr = window.devicePixelRatio || 1;
	private strokes: { x: number; y: number }[][] = [];
	private current: { x: number; y: number }[] | null = null;
	private base: HTMLImageElement | null = null;
	private shownBase: CanvasImageSource | null = null;

	static readonly WIDTH = 460;
	static readonly HEIGHT = 68;

	constructor(private canvas: HTMLCanvasElement, initial: string | undefined, private light: boolean, private onChange: (data: string | undefined) => void) {
		canvas.width = StepPad.WIDTH * this.dpr;
		canvas.height = StepPad.HEIGHT * this.dpr;
		canvas.style.width = `${StepPad.WIDTH}px`;
		canvas.style.height = `${StepPad.HEIGHT}px`;
		this.ctx = canvas.getContext("2d");
		if (initial) {
			const img = new Image();
			img.onload = () => { this.base = img; this.shownBase = light ? adaptDrawing(img, true) : img; this.redraw(); };
			img.src = initial;
		}
		const at = (event: PointerEvent) => {
			const r = canvas.getBoundingClientRect();
			return { x: (event.clientX - r.left) * (StepPad.WIDTH / r.width), y: (event.clientY - r.top) * (StepPad.HEIGHT / r.height) };
		};
		canvas.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			canvas.setPointerCapture(event.pointerId);
			this.current = [at(event)];
			this.strokes.push(this.current);
			this.redraw();
		});
		canvas.addEventListener("pointermove", (event) => {
			if (!this.current) return;
			this.current.push(at(event));
			this.redraw();
		});
		const finish = () => {
			if (!this.current) return;
			this.current = null;
			this.onChange(this.export());
		};
		canvas.addEventListener("pointerup", finish);
		canvas.addEventListener("pointercancel", finish);
	}

	redraw(light = this.light): void {
		const ctx = this.ctx;
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		if (this.base) {
			// A saved step is already cropped to its ink: draw it at its own size,
			// anchored left, instead of stretching it across the whole pad.
			const w = Math.min(StepPad.WIDTH, this.base.width / this.dpr);
			const h = Math.min(StepPad.HEIGHT, this.base.height / this.dpr);
			ctx.drawImage(light && this.shownBase ? this.shownBase : this.base, 0, 0, w, h);
		}
		const ink = inkHexOnPaper("#f8fafc", light);
		ctx.strokeStyle = ink;
		ctx.lineWidth = 2.4;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		for (const stroke of this.strokes) {
			if (!stroke.length) continue;
			ctx.beginPath();
			if (stroke.length === 1) {
				ctx.arc(stroke[0].x, stroke[0].y, 1.2, 0, Math.PI * 2);
				ctx.fillStyle = ink;
				ctx.fill();
				continue;
			}
			ctx.moveTo(stroke[0].x, stroke[0].y);
			for (let i = 1; i < stroke.length - 1; i++) {
				ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, (stroke[i].x + stroke[i + 1].x) / 2, (stroke[i].y + stroke[i + 1].y) / 2);
			}
			ctx.lineTo(stroke[stroke.length - 1].x, stroke[stroke.length - 1].y);
			ctx.stroke();
		}
	}

	clear(): void {
		this.strokes = [];
		this.base = null;
		this.redraw();
		this.onChange(undefined);
	}

	/**
	 * Crops the pad to what was actually written. Without this a short word
	 * saved a 460px-wide image and the hover card grew to fit the blank space.
	 */
	private export(): string | undefined {
		// It is kept in blackboard ink whatever paper it was written on.
		this.redraw(false);
		const data = this.cut();
		this.redraw();
		return data;
	}

	private cut(): string | undefined {
		if (!this.base && !this.strokes.length) return undefined;
		const ctx = this.ctx;
		if (!ctx) return undefined;
		const { width, height } = this.canvas;
		let pixels: Uint8ClampedArray;
		try {
			pixels = ctx.getImageData(0, 0, width, height).data;
		} catch {
			return this.canvas.toDataURL("image/png");
		}
		let minX = width, minY = height, maxX = -1, maxY = -1;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				if (pixels[(y * width + x) * 4 + 3] < 12) continue;
				if (x < minX) minX = x;
				if (x > maxX) maxX = x;
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
		}
		if (maxX < 0) return undefined;
		const pad = Math.round(4 * this.dpr);
		const left = Math.max(0, minX - pad);
		const top = Math.max(0, minY - pad);
		const right = Math.min(width, maxX + pad + 1);
		const bottom = Math.min(height, maxY + pad + 1);
		const cropW = Math.max(1, right - left);
		const cropH = Math.max(1, bottom - top);
		const out = createEl("canvas");
		// Saved at CSS size: the image then renders at exactly the size it was
		// written, instead of being scaled by the screen's pixel ratio.
		out.width = Math.max(1, Math.round(cropW / this.dpr));
		out.height = Math.max(1, Math.round(cropH / this.dpr));
		const outCtx = out.getContext("2d");
		if (outCtx) {
			outCtx.imageSmoothingQuality = "high";
			outCtx.drawImage(this.canvas, left, top, cropW, cropH, 0, 0, out.width, out.height);
		}
		return out.toDataURL("image/png");
	}
}
