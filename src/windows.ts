/** A window with its own constructors (ResizeObserver, Node…), as a document hands it over. */
export type HostWindow = NonNullable<Document["defaultView"]>;

/**
 * Obsidian can move a tab to a window of its own, and that window has its own
 * events, frames and focus. Code that listens on the global `window` goes deaf
 * there: the press reaches the board and the moves that follow never do.
 * Everything that follows a pointer asks here which window it is in.
 */
export function windowOf(node: Node | null | undefined): HostWindow {
	return node?.ownerDocument?.defaultView ?? window;
}

/** Listeners bound to one window that are taken off together when the board leaves it. */
export class WindowBinding {
	private offs: (() => void)[] = [];

	onWindow<K extends keyof WindowEventMap>(win: Window, type: K, fn: (event: WindowEventMap[K]) => void, options?: AddEventListenerOptions): void {
		win.addEventListener(type, fn, options);
		this.offs.push(() => win.removeEventListener(type, fn, options));
	}

	onDocument<K extends keyof DocumentEventMap>(doc: Document, type: K, fn: (event: DocumentEventMap[K]) => void): void {
		doc.addEventListener(type, fn);
		this.offs.push(() => doc.removeEventListener(type, fn));
	}

	add(off: () => void): void {
		this.offs.push(off);
	}

	release(): void {
		for (const off of this.offs) off();
		this.offs = [];
	}
}
