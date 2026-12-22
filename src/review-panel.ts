import { setIcon } from "obsidian";
import { shieldPanel } from "./panels";
import { StudyState, TextBox } from "./types";
import { daysUntil, isDue } from "./review";
import { tr } from "./i18n";

export interface ReviewHost {
	getStudyCards(): TextBox[];
	showStudyCard(id: string): void;
	revealStudyCard(id: string): void;
	gradeStudyCard(id: string, known: boolean): StudyState | null;
	endStudy(): void;
}

/** Goes through the covered cards one by one, on the page where each was written. */
export function createReviewPanel(host: ReviewHost, container: HTMLElement): { toggle: () => void; isOpen: () => boolean } {
	const panel = container.createDiv({ cls: "notelens-review hidden" });
	shieldPanel(panel);
	const bar = panel.createDiv({ cls: "notelens-review-bar" }).createDiv();
	const text = panel.createDiv({ cls: "notelens-review-text" });
	const actions = panel.createDiv({ cls: "notelens-review-actions" });
	const close = panel.createEl("button", { cls: "notelens-embed-close" });
	setIcon(close, "x");
	close.title = tr("Terminar el repaso");

	let queue: string[] = [], done = 0, total = 0, known = 0, missed = new Set<string>();
	const button = (icon: string, label: string, cls: string, run: () => void) => {
		const el = actions.createEl("button", { cls: `notelens-review-button ${cls}` });
		setIcon(el.createSpan(), icon);
		el.createSpan({ text: label });
		el.onclick = run;
		return el;
	};
	const fill = (share: number) => bar.style.setProperty("--done", `${Math.round(share * 100)}%`);
	const say = (main: string, detail = "") => {
		text.empty();
		text.createDiv({ cls: "notelens-review-main", text: main });
		if (detail) text.createDiv({ cls: "notelens-review-detail", text: detail });
	};
	const advance = () => {
		fill(total ? done / total : 0);
		actions.empty();
		const id = queue[0];
		if (!id) { finish(); return; }
		host.showStudyCard(id);
		say(tr("Tarjeta {p0} de {p1}", { p0: done + 1, p1: total }), missed.has(id) ? tr("Esta se te resistió antes.") : tr("Piensa la respuesta antes de verla."));
		button("eye", tr("Ver respuesta"), "is-main", () => {
			host.revealStudyCard(id);
			actions.empty();
			button("rotate-ccw", tr("Repetir"), "is-again", () => answer(id, false));
			button("check", tr("La sabía"), "is-known", () => answer(id, true)).focus();
		}).focus();
	};
	const answer = (id: string, right: boolean) => {
		queue.shift();
		// Missed once today, it has to be known again before it counts, and it starts from the first step.
		if (right) { host.gradeStudyCard(id, true); done++; if (!missed.has(id)) known++; }
		else { host.gradeStudyCard(id, false); missed.add(id); queue.push(id); }
		advance();
	};
	const start = (ids: string[]) => {
		queue = [...ids]; done = 0; known = 0; total = ids.length; missed = new Set();
		advance();
	};
	const finish = () => {
		host.endStudy();
		fill(1);
		say(tr("Repaso terminado"), missed.size
			? tr("{p0} de {p1} a la primera. Las que fallaste volverán mañana.", { p0: known, p1: total })
			: tr("Las {p0} a la primera.", { p0: total }));
		button("check", tr("Cerrar"), "is-main", () => toggle()).focus();
	};
	const open = () => {
		const cards = host.getStudyCards();
		const due = cards.filter(tb => isDue(tb));
		actions.empty();
		fill(0);
		if (!cards.length) {
			say(tr("Aún no hay tarjetas para repasar"), tr("Selecciona una respuesta o una fórmula y pulsa el ojo de la barra para taparla."));
			return;
		}
		if (!due.length) {
			const next = Math.min(...cards.map(tb => tb.study ? daysUntil(tb.study) : 0));
			say(tr("Hoy no toca ninguna"), next === 1 ? tr("La próxima es mañana.") : tr("La próxima es dentro de {p0} días.", { p0: next }));
			button("repeat", tr("Repasar todas igualmente"), "is-main", () => start(cards.map(tb => tb.id))).focus();
			return;
		}
		start(due.map(tb => tb.id));
	};
	const toggle = () => {
		const opening = panel.hasClass("hidden");
		panel.toggleClass("hidden", !opening);
		container.toggleClass("is-reviewing", opening);
		if (opening) open(); else { queue = []; host.endStudy(); }
	};
	close.onclick = () => toggle();
	panel.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); toggle(); } });
	return { toggle, isOpen: () => !panel.hasClass("hidden") };
}
