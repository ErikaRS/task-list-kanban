import { mount, unmount } from "svelte";
import type { StatusChoiceSection } from "../tasks/status_choices";
import StatusPicker from "./StatusPicker.svelte";

/** SPEC 0063: the same hold as SPEC 0062's touch drag and the Task Status plugin. */
export const STATUS_PICKER_LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP_PX = 10;
/** Android follows a long-press with `contextmenu`; one this soon after it is the same gesture. */
const CONTEXTMENU_GUARD_MS = 1000;
/** The click a long-press produces arrives on release; a later one is a new tap. */
const CLICK_SWALLOW_MS = 1000;
const VIEWPORT_MARGIN_PX = 8;
/** Clears Obsidian's mobile bottom navigation bar, as the mobile toolbar panels do. */
export const MOBILE_NAV_BAR_PX = 72;

export type StatusPickerOptions = {
	/** The control the popover is placed against. */
	anchor: HTMLElement;
	/** Where focus goes when the picker closes; defaults to `anchor`. */
	returnFocus?: HTMLElement;
	sections: StatusChoiceSection[];
	/** Highlighted only when every task being changed has it. */
	currentMarker?: string;
	label: string;
	onPick: (marker: string) => void;
	/** Bottom edge to keep the popover above (the mobile visible area). */
	getVisibleBottom?: () => number;
};

type OpenPicker = { anchor: HTMLElement; component: ReturnType<typeof mount>; close: (restoreFocus: boolean) => void };
let openPicker: OpenPicker | undefined;

/** Opens the picker, closing any other one first. */
export function openStatusPicker(options: StatusPickerOptions): void {
	closeStatusPicker(false);
	const doc = options.anchor.ownerDocument;
	const target = doc.body.createDiv({ cls: "tlk-status-picker-portal" });

	let closed = false;
	const picker: OpenPicker = {
		anchor: options.anchor,
		component: undefined as unknown as ReturnType<typeof mount>,
		close: (restoreFocus) => {
			if (closed) return;
			closed = true;
			if (openPicker === picker) openPicker = undefined;
			void unmount(picker.component);
			target.remove();
			const focusTarget = options.returnFocus ?? options.anchor;
			if (restoreFocus && focusTarget.isConnected) focusTarget.focus();
		},
	};
	openPicker = picker;
	picker.component = mount(StatusPicker, {
		target,
		props: {
			anchor: options.anchor,
			sections: options.sections,
			currentMarker: options.currentMarker,
			label: options.label,
			getVisibleBottom: options.getVisibleBottom,
			onPick: (marker: string) => {
				picker.close(true);
				options.onPick(marker);
			},
			onClose: (restoreFocus: boolean) => picker.close(restoreFocus),
		},
	});
}

export function closeStatusPicker(restoreFocus = true): void {
	openPicker?.close(restoreFocus);
}

/** Closes the picker when the control it was opened from goes away. */
export function closeStatusPickerFor(anchor: HTMLElement): void {
	if (openPicker?.anchor === anchor) openPicker.close(false);
}

export function isStatusPickerOpen(): boolean {
	return openPicker !== undefined;
}

/**
 * Where the popover goes: below the anchor, or above it when it fits better
 * there, shifted sideways to stay in view. Its body scrolls when it is taller
 * than the space it gets.
 */
export function placeStatusPicker(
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

export type StatusPickerGesture = { open: () => void } | undefined;

/**
 * Opens the status picker from a control (SPEC 0063): right-click, the
 * ContextMenu key or Shift+F10, or a touch or pen long-press. A plain click
 * keeps the control's own action; the click a long-press ends with is
 * swallowed so it doesn't also run that action. Pass `undefined` for
 * read-only controls.
 */
export function statusPickerGesture(node: HTMLElement, gesture: StatusPickerGesture) {
	let current = gesture;
	const win = node.ownerDocument.defaultView ?? window;
	let timer: number | undefined;
	let start: { x: number; y: number } | undefined;
	let longPressAt = Number.NEGATIVE_INFINITY;
	let swallowClickUntil = Number.NEGATIVE_INFINITY;

	function cancelPress() {
		if (timer !== undefined) win.clearTimeout(timer);
		timer = undefined;
		start = undefined;
	}

	function onPointerDown(e: PointerEvent) {
		swallowClickUntil = Number.NEGATIVE_INFINITY;
		cancelPress();
		if (!current || e.pointerType === "mouse" || !e.isPrimary) return;
		start = { x: e.clientX, y: e.clientY };
		timer = win.setTimeout(() => {
			timer = undefined;
			longPressAt = win.performance.now();
			swallowClickUntil = longPressAt + CLICK_SWALLOW_MS;
			current?.open();
		}, STATUS_PICKER_LONG_PRESS_MS);
	}

	function onPointerMove(e: PointerEvent) {
		if (!start) return;
		if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > LONG_PRESS_SLOP_PX) cancelPress();
	}

	function onContextMenu(e: MouseEvent) {
		if (!current) return;
		e.preventDefault();
		e.stopPropagation();
		cancelPress();
		if (win.performance.now() - longPressAt < CONTEXTMENU_GUARD_MS) return;
		current.open();
	}

	// Capture runs before the control's own click handler.
	function onClick(e: MouseEvent) {
		if (win.performance.now() > swallowClickUntil) return;
		swallowClickUntil = Number.NEGATIVE_INFINITY;
		e.preventDefault();
		e.stopImmediatePropagation();
	}

	node.addEventListener("pointerdown", onPointerDown);
	node.addEventListener("pointermove", onPointerMove);
	node.addEventListener("pointerup", cancelPress);
	node.addEventListener("pointercancel", cancelPress);
	node.addEventListener("pointerleave", cancelPress);
	node.addEventListener("contextmenu", onContextMenu);
	node.addEventListener("click", onClick, true);

	return {
		update(next: StatusPickerGesture) {
			current = next;
			if (!next) cancelPress();
		},
		destroy() {
			cancelPress();
			node.removeEventListener("pointerdown", onPointerDown);
			node.removeEventListener("pointermove", onPointerMove);
			node.removeEventListener("pointerup", cancelPress);
			node.removeEventListener("pointercancel", cancelPress);
			node.removeEventListener("pointerleave", cancelPress);
			node.removeEventListener("contextmenu", onContextMenu);
			node.removeEventListener("click", onClick, true);
			closeStatusPickerFor(node);
		},
	};
}
