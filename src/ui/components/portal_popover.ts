import { Platform } from "obsidian";
import { mount, unmount } from "svelte";
import { mobileVisibleBottom } from "../mobile_visible_area";

const VIEWPORT_MARGIN_PX = 8;
/** Clears Obsidian's mobile bottom navigation bar, as the mobile toolbar panels do. */
export const MOBILE_NAV_BAR_PX = 72;

export type PortalAnchorOptions = {
	anchor: HTMLElement;
	returnFocus?: HTMLElement;
	getVisibleBottom?: () => number;
};

type OpenPortal = {
	anchor: HTMLElement;
	component: ReturnType<typeof mount>;
	close: (restoreFocus: boolean) => void;
};

export interface SingletonPortalController<TOptions extends PortalAnchorOptions> {
	open: (options: TOptions) => void;
	close: (restoreFocus?: boolean) => void;
	closeFor: (anchor: HTMLElement) => void;
	isOpen: () => boolean;
}

/**
 * Manages a single document-body portal popover: opening closes any prior
 * instance, and closing unmounts, removes the portal node, and optionally
 * restores focus to `returnFocus ?? anchor`.
 */
export function createSingletonPortalPopover<TOptions extends PortalAnchorOptions>(
	portalClass: string,
	mountPopover: (
		target: HTMLElement,
		options: TOptions,
		close: (restoreFocus: boolean) => void,
	) => ReturnType<typeof mount>,
): SingletonPortalController<TOptions> {
	let active: OpenPortal | undefined;

	const close = (restoreFocus = true) => {
		active?.close(restoreFocus);
	};

	const open = (options: TOptions) => {
		close(false);
		const target = options.anchor.ownerDocument.body.createDiv({ cls: portalClass });
		let closed = false;
		const entry: OpenPortal = {
			anchor: options.anchor,
			component: undefined as unknown as ReturnType<typeof mount>,
			close: (restoreFocus) => {
				if (closed) return;
				closed = true;
				if (active === entry) active = undefined;
				void unmount(entry.component);
				target.remove();
				const focusTarget = options.returnFocus ?? options.anchor;
				if (restoreFocus && focusTarget.isConnected) focusTarget.focus();
			},
		};
		active = entry;
		entry.component = mountPopover(target, options, entry.close);
	};

	const closeFor = (anchor: HTMLElement) => {
		if (active?.anchor === anchor) active.close(false);
	};

	return {
		open,
		close,
		closeFor,
		isOpen: () => active !== undefined,
	};
}

/**
 * Places a popover below its anchor, or above when it fits better there,
 * clamped horizontally inside the viewport with a scrollable `maxHeight`.
 */
export function placeAnchoredPopover(
	anchor: { top: number; bottom: number; left: number },
	popover: { width: number; height: number },
	viewport: { width: number; top: number; bottom: number },
): { left: number; top: number; maxHeight: number } {
	const below = viewport.bottom - VIEWPORT_MARGIN_PX - anchor.bottom;
	const above = anchor.top - viewport.top - VIEWPORT_MARGIN_PX;
	const flip = popover.height > below && above > below;
	const maxHeight = Math.max(0, flip ? above : below);
	const height = Math.min(popover.height, maxHeight);
	const maxLeft = viewport.width - VIEWPORT_MARGIN_PX - popover.width;
	return {
		left: Math.max(VIEWPORT_MARGIN_PX, Math.min(anchor.left, maxLeft)),
		top: flip ? anchor.top - height : anchor.bottom,
		maxHeight,
	};
}

export function resolvePopoverVisibleBottom(
	anchor: HTMLElement,
	getVisibleBottom?: () => number,
): (() => number) | undefined {
	if (getVisibleBottom) return getVisibleBottom;
	if (!Platform.isMobile) return undefined;
	const ownerWindow = anchor.ownerDocument.defaultView ?? window;
	return () => Math.min(mobileVisibleBottom(anchor, ownerWindow), ownerWindow.innerHeight - MOBILE_NAV_BAR_PX);
}

export function computeAnchoredPopoverStyle(
	anchor: HTMLElement,
	dialogEl: HTMLElement,
	getVisibleBottom?: () => number,
): string {
	const win = anchor.ownerDocument.defaultView ?? window;
	const viewport = win.visualViewport;
	const top = viewport?.offsetTop ?? 0;
	const bottom = getVisibleBottom?.() ?? top + (viewport?.height ?? win.innerHeight);
	dialogEl.style.removeProperty("max-height");
	const placed = placeAnchoredPopover(
		anchor.getBoundingClientRect(),
		{ width: dialogEl.offsetWidth, height: dialogEl.scrollHeight },
		{ width: viewport?.width ?? win.innerWidth, top, bottom },
	);
	return `left: ${Math.round(placed.left)}px; top: ${Math.round(placed.top)}px; max-height: ${Math.round(placed.maxHeight)}px`;
}

/**
 * Listens for ancestor scrolls (closing the popover) and viewport resizes
 * (repositioning it). Returns a cleanup callback for `onDestroy`.
 */
export function bindAnchoredPopoverViewport(
	anchor: HTMLElement,
	getDialogEl: () => HTMLElement | undefined,
	onReposition: () => void,
	onClose: (restoreFocus: boolean) => void,
): () => void {
	const doc = anchor.ownerDocument;
	const win = doc.defaultView ?? window;
	const handleScroll = (e: Event) => {
		if (e.target instanceof Node && getDialogEl()?.contains(e.target)) return;
		onClose(false);
	};
	doc.addEventListener("scroll", handleScroll, true);
	win.addEventListener("resize", onReposition);
	win.visualViewport?.addEventListener("resize", onReposition);
	win.visualViewport?.addEventListener("scroll", onReposition);
	return () => {
		doc.removeEventListener("scroll", handleScroll, true);
		win.removeEventListener("resize", onReposition);
		win.visualViewport?.removeEventListener("resize", onReposition);
		win.visualViewport?.removeEventListener("scroll", onReposition);
	};
}
