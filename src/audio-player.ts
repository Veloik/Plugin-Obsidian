import { App, TFile, setIcon } from "obsidian";
import { formatClock } from "./recorder";
import { windowOf } from "./windows";
import { getLocale, tr } from "./i18n";

const SPEEDS = [1, 1.25, 1.5, 2];
/** A longer file is played all the same, only without its drawing: reading it whole would cost too much memory. */
const LARGEST_DRAWN = 14 * 1024 * 1024;
const BARS = 160;

const drawn = new Map<string, number[]>();

/** How loud each stretch of the sound is, from 0 to 1. */
async function readPeaks(app: App, file: TFile): Promise<number[] | null> {
	const key = `${file.path}@${file.stat?.mtime ?? 0}`;
	const known = drawn.get(key);
	if (known) return known;
	if ((file.stat?.size ?? 0) > LARGEST_DRAWN) return null;
	const context = new AudioContext();
	try {
		const samples = (await context.decodeAudioData(await app.vault.readBinary(file))).getChannelData(0);
		const span = Math.max(1, Math.floor(samples.length / BARS));
		const peaks = Array.from({ length: BARS }, (_, i) => {
			let top = 0;
			for (let at = i * span, end = Math.min(samples.length, at + span); at < end; at += 8) top = Math.max(top, Math.abs(samples[at]));
			return top;
		});
		const loudest = Math.max(...peaks, 0.01);
		const wave = peaks.map(p => Math.sqrt(p / loudest));
		drawn.set(key, wave);
		return wave;
	} finally {
		void context.close();
	}
}

/** A sound on the board: play, its wave to jump about in, and the speed. */
export function mountAudioPlayer(app: App, file: TFile, parent: HTMLElement): () => void {
	const root = parent.createDiv({ cls: "notelens-audio" });
	const audio = root.createEl("audio", { cls: "notelens-audio-player" });
	audio.src = app.vault.getResourcePath(file);
	audio.preload = "metadata";

	const play = root.createEl("button", { cls: "notelens-audio-play", type: "button" });
	const back = root.createEl("button", { cls: "notelens-audio-small", type: "button" });
	setIcon(back, "rotate-ccw");
	back.title = tr("Volver 10 segundos");
	back.setAttr("aria-label", back.title);
	const track = root.createDiv({ cls: "notelens-audio-track", attr: { role: "slider", tabindex: "0", "aria-label": tr("Posición del audio") } });
	const canvas = track.createEl("canvas");
	const time = root.createDiv({ cls: "notelens-audio-time", text: "0:00" });
	const speed = root.createEl("button", { cls: "notelens-audio-small notelens-audio-speed", type: "button", text: "1×" });
	speed.title = tr("Velocidad");

	const win = windowOf(parent);
	let peaks: number[] | null = null;
	let frame = 0;
	const length = () => Number.isFinite(audio.duration) ? audio.duration : 0;

	const draw = () => {
		const w = canvas.clientWidth, h = canvas.clientHeight;
		if (!w || !h) return;
		// The board zooms the player, so the wave is drawn with room to spare.
		const ratio = Math.min((win.devicePixelRatio || 1) * 1.5, 3);
		if (canvas.width !== Math.round(w * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, w, h);
		const style = win.getComputedStyle(track);
		const done = length() ? audio.currentTime / length() : 0;
		const count = Math.max(8, Math.floor(w / 4));
		for (let i = 0; i < count; i++) {
			const level = peaks ? peaks[Math.floor(i / count * peaks.length)] : 0;
			const tall = Math.max(2.5, level * h);
			const past = (i + 0.5) / count <= done;
			ctx.fillStyle = past ? style.accentColor : style.color;
			ctx.beginPath();
			ctx.roundRect(i * 4, (h - tall) / 2, 2.5, tall, 1.25);
			ctx.fill();
		}
	};
	const refresh = () => {
		const total = length();
		time.setText(audio.currentTime > 0 || !total ? `${formatClock(audio.currentTime)}${total ? ` / ${formatClock(total)}` : ""}` : formatClock(total));
		track.setAttr("aria-valuemax", String(Math.round(total)));
		track.setAttr("aria-valuenow", String(Math.round(audio.currentTime)));
		track.setAttr("aria-valuetext", formatClock(audio.currentTime));
		draw();
	};
	const follow = () => { refresh(); if (!audio.paused) frame = win.requestAnimationFrame(follow); };
	const showState = () => {
		play.empty();
		setIcon(play, audio.paused ? "play" : "pause");
		play.title = audio.paused ? tr("Reproducir") : tr("Pausar");
		play.setAttr("aria-label", play.title);
		win.cancelAnimationFrame(frame);
		follow();
	};
	for (const type of ["play", "pause", "ended"]) audio.addEventListener(type, showState);
	for (const type of ["loadedmetadata", "durationchange", "seeked"]) audio.addEventListener(type, refresh);
	audio.addEventListener("error", () => { time.setText(tr("No se puede reproducir")); play.disabled = true; });

	const jump = (to: number) => { if (length()) audio.currentTime = Math.max(0, Math.min(length() - 0.05, to)); refresh(); };
	play.onclick = () => { if (audio.paused) void audio.play().catch(() => showState()); else audio.pause(); };
	back.onclick = () => jump(audio.currentTime - 10);
	speed.onclick = () => {
		audio.playbackRate = SPEEDS[(SPEEDS.indexOf(audio.playbackRate) + 1) % SPEEDS.length];
		speed.setText(`${String(audio.playbackRate).replace(".", getLocale() === "es" ? "," : ".")}×`);
	};
	for (const el of [play, back, speed, track]) el.addEventListener("pointerdown", (e) => e.stopPropagation());
	const seekTo = (e: PointerEvent) => {
		const box = track.getBoundingClientRect();
		jump((e.clientX - box.left) / box.width * length());
	};
	track.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return;
		seekTo(e);
		track.setPointerCapture(e.pointerId);
	});
	track.addEventListener("pointermove", (e) => { if (track.hasPointerCapture(e.pointerId)) { e.stopPropagation(); seekTo(e); } });
	track.addEventListener("keydown", (e) => {
		const step = e.key === "ArrowRight" ? 5 : e.key === "ArrowLeft" ? -5 : 0;
		if (!step) return;
		e.preventDefault();
		e.stopPropagation();
		jump(audio.currentTime + step);
	});

	const observer = new win.ResizeObserver(() => draw());
	observer.observe(track);
	showState();
	void readPeaks(app, file).then(found => { peaks = found; draw(); }).catch(() => { /* plays without its drawing */ });

	return () => {
		observer.disconnect();
		win.cancelAnimationFrame(frame);
		audio.pause();
		audio.removeAttribute("src");
		audio.load();
	};
}
