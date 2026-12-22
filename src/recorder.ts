import { App, Notice, setIcon } from "obsidian";
import { Mp3Encoder } from "@breezystack/lamejs";
import { makeDraggable } from "./panels";
import { tr } from "./i18n";

/**
 * Audio recorder: microphone → MediaRecorder → MP3 encoded on this device
 * (no service involved) → saved in the vault and dropped on the board.
 */

export interface RecorderHost {
	/** The view owning the panel; its vault decides where the position is remembered. */
	readonly app: App;
	/** Stores the sound in the vault and places it on the board. */
	saveRecording(sound: ArrayBuffer, seconds: number, extension: string): Promise<void>;
	/** Optional speech-to-text, where the platform offers it. */
	startDictation(): void;
}

type State = "idle" | "requesting" | "recording" | "paused" | "encoding" | "saved";

export interface RecorderPanel {
	toggle(): void;
	isOpen(): boolean;
	/** A recording is under way, paused or not. */
	isLive(): boolean;
	/** Ends whatever is being recorded and waits until it is safe in the vault. */
	settle(): Promise<void>;
}

export function formatClock(seconds: number): string {
	const m = Math.floor(seconds / 60);
	const s = Math.floor(seconds % 60);
	return `${m}:${s.toString().padStart(2, "0")}`;
}

function pickMimeType(): string | undefined {
	const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
	return candidates.find(type => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type));
}

/** Decodes whatever the browser recorded and encodes it as a 128 kbps MP3. */
export async function encodeMp3(recording: Blob, onProgress?: (fraction: number) => void): Promise<ArrayBuffer> {
	const context = new AudioContext();
	let decoded: AudioBuffer;
	try {
		decoded = await context.decodeAudioData(await recording.arrayBuffer());
	} finally {
		void context.close();
	}
	const channels = Math.min(2, decoded.numberOfChannels);
	const encoder = new Mp3Encoder(channels, decoded.sampleRate, 128);
	const left = decoded.getChannelData(0);
	const right = channels === 2 ? decoded.getChannelData(1) : null;
	const block = 1152;
	const parts: Uint8Array[] = [];
	const toInt16 = (samples: Float32Array): Int16Array => {
		const out = new Int16Array(samples.length);
		for (let i = 0; i < samples.length; i++) {
			const v = Math.max(-1, Math.min(1, samples[i]));
			out[i] = v < 0 ? v * 32768 : v * 32767;
		}
		return out;
	};
	for (let offset = 0; offset < left.length; offset += block) {
		const l = toInt16(left.subarray(offset, offset + block));
		const r = right ? toInt16(right.subarray(offset, offset + block)) : undefined;
		const chunk = r ? encoder.encodeBuffer(l, r) : encoder.encodeBuffer(l);
		if (chunk.length) parts.push(chunk);
		if (onProgress && (offset / block) % 200 === 0) {
			onProgress(offset / left.length);
			await new Promise(resolve => window.setTimeout(resolve, 0));
		}
	}
	const tail = encoder.flush();
	if (tail.length) parts.push(tail);
	const total = parts.reduce((n, p) => n + p.length, 0);
	const out = new Uint8Array(total);
	let at = 0;
	for (const p of parts) { out.set(p, at); at += p.length; }
	return out.buffer;
}

function explainMediaError(error: unknown): string {
	const name = error instanceof DOMException ? error.name : "";
	if (name === "NotAllowedError" || name === "SecurityError") {
		return "Obsidian no tiene permiso para usar el micrófono. En Windows: Configuración → Privacidad y seguridad → Micrófono, activa «Permitir que las aplicaciones de escritorio accedan al micrófono».";
	}
	if (name === "NotFoundError" || name === "OverconstrainedError") return "No se encontró ningún micrófono.";
	if (name === "NotReadableError") return "Otra aplicación está usando el micrófono.";
	return error instanceof Error ? error.message : "No se pudo iniciar la grabación.";
}

/** Past this, turning the sound into MP3 asks for more memory than a tablet has. */
const LONGEST_MP3 = 40 * 60;

/** The sound as MP3, or as it was recorded when it is too long or cannot be converted: never lost. */
async function packSound(blob: Blob, seconds: number, onProgress: (fraction: number) => void): Promise<{ data: ArrayBuffer; extension: string }> {
	if (seconds <= LONGEST_MP3) {
		try { return { data: await encodeMp3(blob, onProgress), extension: "mp3" }; }
		catch (error) { console.warn("NoteLens: the recording is kept as it came", error); }
	}
	return { data: await blob.arrayBuffer(), extension: /mp4/.test(blob.type) ? "m4a" : /ogg/.test(blob.type) ? "ogg" : "webm" };
}

/** One bar of the wave every this many milliseconds. */
const BAR_EVERY = 90;

/**
 * The recorder has two sizes. At rest it is a small card with one red button;
 * while it records it is a thin strip - time, voice, pause, save - so the page
 * stays free to write on.
 */
export function createRecorderPanel(host: RecorderHost, container: HTMLElement): RecorderPanel {
	const panel = container.createDiv({ cls: "notelens-recorder hidden" });
	for (const type of ["pointerdown", "pointerup", "dblclick"]) panel.addEventListener(type, (e) => e.stopPropagation());
	panel.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
	panel.addEventListener("keydown", (e) => e.stopPropagation());

	const header = panel.createDiv({ cls: "notelens-recorder-header" });
	header.createSpan({ cls: "notelens-calculator-title", text: tr("Grabadora") });
	const closeBtn = header.createEl("button", { cls: "notelens-embed-close", type: "button" });
	setIcon(closeBtn, "x");
	closeBtn.setAttr("aria-label", tr("Cerrar"));

	const button = (cls: string, icon: string, label: string) => {
		const b = body.createEl("button", { cls, type: "button" });
		if (icon) setIcon(b, icon);
		b.title = label;
		b.setAttr("aria-label", label);
		return b;
	};
	const body = panel.createDiv({ cls: "notelens-recorder-body" });
	const recordBtn = button("notelens-recorder-record", "", tr("Grabar"));
	body.createSpan({ cls: "notelens-recorder-lamp" });
	const clock = body.createDiv({ cls: "notelens-recorder-clock", text: "0:00" });
	const wave = body.createEl("canvas", { cls: "notelens-recorder-wave" });
	const pauseBtn = button("notelens-recorder-pause", "pause", tr("Pausar"));
	const stopBtn = button("notelens-recorder-stop", "check", tr("Terminar y guardar"));
	const cancelBtn = button("notelens-recorder-cancel", "trash-2", tr("Descartar"));
	makeDraggable(host.app, panel, header, container, "notelens-recorder-pos");

	const status = panel.createDiv({ cls: "notelens-recorder-status", attr: { role: "status" } });
	const dictation = panel.createEl("button", { cls: "notelens-recorder-dictation", type: "button" });
	setIcon(dictation.createSpan(), "captions");
	dictation.createSpan({ text: tr("Dictar texto en vez de grabar") });
	dictation.onclick = () => host.startDictation();

	const READY = tr("Pulsa para grabar. Al terminar, el audio queda en la pizarra.");
	let state: State = "idle";
	let recorder: MediaRecorder | null = null;
	let stream: MediaStream | null = null;
	let chunks: Blob[] = [];
	/** Time already recorded before the last pause, and when the current stretch began. */
	let kept = 0;
	let since = 0;
	let analyser: AnalyserNode | null = null;
	let audioContext: AudioContext | null = null;
	let frame = 0;
	let bars: number[] = [];
	let loudest = 0;
	let lastBar = 0;
	let discard = false;
	let sureTimer: number | null = null;

	const elapsed = () => (kept + (state === "recording" ? performance.now() - since : 0)) / 1000;
	const live = () => state === "recording" || state === "paused";

	const calmDiscard = () => {
		if (sureTimer !== null) window.clearTimeout(sureTimer);
		sureTimer = null;
		cancelBtn.removeClass("is-sure");
		cancelBtn.empty();
		setIcon(cancelBtn, "trash-2");
		cancelBtn.title = tr("Descartar");
	};

	const setState = (next: State) => {
		state = next;
		panel.setAttr("data-state", next);
		container.toggleClass("is-recording", live());
		recordBtn.disabled = next === "requesting" || next === "encoding";
		pauseBtn.empty();
		setIcon(pauseBtn, next === "paused" ? "mic" : "pause");
		pauseBtn.title = next === "paused" ? tr("Seguir grabando") : tr("Pausar");
		pauseBtn.setAttr("aria-label", pauseBtn.title);
		calmDiscard();
	};

	const drawWave = () => {
		const ratio = Math.min(window.devicePixelRatio || 1, 3);
		const w = wave.clientWidth, h = wave.clientHeight;
		if (!w || !h) return;
		if (wave.width !== Math.round(w * ratio)) { wave.width = Math.round(w * ratio); wave.height = Math.round(h * ratio); }
		const ctx = wave.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = getComputedStyle(wave).color;
		const step = 5, room = Math.floor(w / step);
		const shown = bars.slice(-room);
		for (let i = 0; i < room; i++) {
			const level = shown[i - (room - shown.length)] ?? 0;
			const tall = Math.max(2, level * h);
			ctx.globalAlpha = level ? 1 : 0.3;
			ctx.beginPath();
			ctx.roundRect(w - (room - i) * step, (h - tall) / 2, 3, tall, 1.5);
			ctx.fill();
		}
	};

	const pump = () => {
		if (!live()) return;
		clock.setText(formatClock(elapsed()));
		if (state === "recording" && analyser) {
			const data = new Uint8Array(analyser.fftSize);
			analyser.getByteTimeDomainData(data);
			for (const v of data) loudest = Math.max(loudest, Math.abs(v - 128) / 128);
			const now = performance.now();
			if (now - lastBar >= BAR_EVERY) {
				// The square root lifts a quiet voice, which is most of what a class sounds like.
				bars.push(Math.min(1, Math.sqrt(loudest) * 1.1));
				if (bars.length > 400) bars = bars.slice(-200);
				loudest = 0;
				lastBar = now;
				drawWave();
			}
		}
		frame = window.requestAnimationFrame(pump);
	};

	const cleanupStream = () => {
		window.cancelAnimationFrame(frame);
		stream?.getTracks().forEach(track => track.stop());
		stream = null;
		void audioContext?.close();
		audioContext = null;
		analyser = null;
	};

	const start = async () => {
		if (state !== "idle" && state !== "saved") return;
		if (typeof navigator.mediaDevices?.getUserMedia !== "function" || typeof MediaRecorder === "undefined") {
			status.setText(tr("Este dispositivo no permite grabar audio desde Obsidian."));
			return;
		}
		setState("requesting");
		status.setText(tr("Pidiendo acceso al micrófono…"));
		try {
			stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
		} catch (error) {
			setState("idle");
			status.setText(explainMediaError(error));
			return;
		}
		chunks = [];
		bars = [];
		kept = 0;
		discard = false;
		const mimeType = pickMimeType();
		recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
		recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
		recorder.onstop = () => void finish();
		try {
			audioContext = new AudioContext();
			const source = audioContext.createMediaStreamSource(stream);
			analyser = audioContext.createAnalyser();
			analyser.fftSize = 512;
			source.connect(analyser);
		} catch { /* the wave is optional */ }
		recorder.start(500);
		since = performance.now();
		setState("recording");
		drawWave();
		pump();
	};

	let settled: (() => void)[] = [];
	const finish = async () => {
		await store();
		settled.forEach(done => done());
		settled = [];
	};

	const store = async () => {
		const seconds = elapsed();
		const type = recorder?.mimeType || chunks[0]?.type || "audio/webm";
		recorder = null;
		cleanupStream();
		if (discard || chunks.length === 0) {
			status.setText(discard ? tr("Grabación descartada.") : tr("No se grabó nada."));
			discard = false;
			chunks = [];
			setState("idle");
			return;
		}
		setState("encoding");
		status.setText(tr("Guardando…"));
		try {
			const blob = new Blob(chunks, { type });
			const sound = await packSound(blob, seconds, fraction => status.setText(tr("Guardando… {p0} %", { p0: Math.round(fraction * 100) })));
			await host.saveRecording(sound.data, seconds, sound.extension);
			chunks = [];
			status.setText(tr("Guardada: {p0}. Ya está en la pizarra.", { p0: formatClock(seconds) }));
			setState("saved");
		} catch (error) {
			console.error("NoteLens: recording failed", error);
			status.setText(tr("No se pudo guardar la grabación."));
			new Notice(tr("No se pudo guardar la grabación."));
			setState("idle");
		}
	};

	const stop = () => {
		if (!recorder || recorder.state === "inactive") return;
		if (state === "recording") kept += performance.now() - since;
		state = "paused";
		recorder.stop();
	};

	recordBtn.onclick = () => void start();
	stopBtn.onclick = stop;
	pauseBtn.onclick = () => {
		if (state === "recording") {
			kept += performance.now() - since;
			recorder?.pause();
			setState("paused");
		} else if (state === "paused") {
			recorder?.resume();
			since = performance.now();
			setState("recording");
		}
	};
	// A lesson is not thrown away with one slip: the first press asks, the second does.
	cancelBtn.onclick = () => {
		if (elapsed() < 3 || cancelBtn.hasClass("is-sure")) { discard = true; stop(); return; }
		cancelBtn.addClass("is-sure");
		cancelBtn.setText(tr("¿Descartar?"));
		cancelBtn.title = tr("Pulsa otra vez para descartarla");
		sureTimer = window.setTimeout(calmDiscard, 3000);
	};

	let open = false;
	const toggle = () => {
		if (open && live()) { new Notice(tr("Termina o descarta la grabación antes de cerrarla.")); return; }
		open = !open;
		panel.toggleClass("hidden", !open);
		if (open && state !== "encoding") { status.setText(READY); setState("idle"); }
	};
	closeBtn.onclick = toggle;
	setState("idle");
	return {
		toggle, isOpen: () => open, isLive: live,
		settle: () => {
			if (!live() && state !== "encoding") return Promise.resolve();
			const done = new Promise<void>(resolve => settled.push(resolve));
			if (live()) stop();
			return done;
		}
	};
}
