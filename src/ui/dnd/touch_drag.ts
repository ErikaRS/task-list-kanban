/**
 * Long-press drag for touch and pen (SPEC 0062 Phase 2).
 *
 * Native HTML5 drag on touch lifts on each operating system's own schedule
 * and can't share a long-press with other card gestures, so touch and pen
 * input get this small controller instead. Mouse input keeps native drag from
 * the grip. Drops go through the same `dropZone` adapters as a mouse drop.
 *
 * Gesture: hold 500 ms without moving more than 10 px to lift; a floating
 * copy then follows the finger, the board auto-scrolls near its edges, and
 * lifting the finger drops on the zone underneath. Moving, lifting, or a
 * `pointercancel` before the lift leaves scrolling and taps alone.
 */
import { findDropZone, type DropPoint, type ResolvedDropZone } from "./drop_zone";

export const LONG_PRESS_MS = 500;
export const MOVE_TOLERANCE_PX = 10;
const EDGE_SCROLL_PX = 56;
const MAX_SCROLL_STEP_PX = 18;
const CLICK_SUPPRESS_MS = 400;
const RETURN_MS = 180;
/** Controls with this attribute never start a touch drag (SPEC 0063 status marker). */
export const TOUCH_DRAG_IGNORE_SELECTOR = '[data-touch-drag="ignore"]';
const GHOST_CLASS = "tlk-touch-drag-ghost";
const BODY_DRAGGING_CLASS = "tlk-touch-dragging";

export interface TouchDragSource {
	/** Checked at press and again at lift: editing and read-only rows can't drag. */
	canDrag(): boolean;
	/** The lift: record the drag in the drag stores and dim the source. */
	start(): void;
	/** The drag ended (after any drop) or was cancelled: clear the drag stores. */
	end(): void;
}

interface Gesture {
	node: HTMLElement;
	source: TouchDragSource;
	pointerId: number;
	start: DropPoint;
	point: DropPoint;
	timer: number;
	lifted: boolean;
	ghost: HTMLElement | null;
	origin: DropPoint;
	grabOffset: DropPoint;
	zone: ResolvedDropZone | null;
	scroller: HTMLElement | null;
	frame: number;
}

let gesture: Gesture | null = null;
/** A nested source (a subtask row) claims the press before its card sees it. */
const claimedPresses = new WeakSet<Event>();

/**
 * Makes `node` a touch-drag source. Pass `undefined` for read-only rows: they
 * register nothing.
 */
export function touchDrag(node: HTMLElement, source: TouchDragSource | undefined) {
	let current = source;

	function onPointerDown(e: PointerEvent) {
		if (!current || e.pointerType === "mouse" || claimedPresses.has(e)) return;
		claimedPresses.add(e);
		if (gesture || !e.isPrimary) return;
		const target = e.target instanceof Element ? e.target : null;
		if (target?.closest(TOUCH_DRAG_IGNORE_SELECTOR)) return;
		if (!current.canDrag()) return;
		beginPress(node, current, e);
	}

	node.addEventListener("pointerdown", onPointerDown);
	return {
		update(next: TouchDragSource | undefined) {
			current = next;
		},
		destroy() {
			node.removeEventListener("pointerdown", onPointerDown);
			if (gesture?.node === node) cancelTouchDrag();
		},
	};
}

function beginPress(node: HTMLElement, source: TouchDragSource, e: PointerEvent) {
	const win = node.ownerDocument.defaultView ?? window;
	const start = { x: e.clientX, y: e.clientY };
	gesture = {
		node,
		source,
		pointerId: e.pointerId,
		start,
		point: start,
		timer: window.setTimeout(lift, LONG_PRESS_MS),
		lifted: false,
		ghost: null,
		origin: { x: 0, y: 0 },
		grabOffset: { x: 0, y: 0 },
		zone: null,
		scroller: null,
		frame: 0,
	};
	listen(win, true);
}

function listen(win: Window, on: boolean) {
	const doc = win.document;
	// Non-passive, so a lifted drag can stop the board scrolling under the finger.
	const touchOptions: AddEventListenerOptions = { capture: true, passive: false };
	if (on) {
		win.addEventListener("pointermove", onPointerMove, true);
		win.addEventListener("pointerup", onPointerUp, true);
		win.addEventListener("pointercancel", cancelTouchDrag, true);
		win.addEventListener("pointerdown", onOtherPointerDown, true);
		win.addEventListener("contextmenu", preventDefault, true);
		win.addEventListener("orientationchange", cancelTouchDrag);
		doc.addEventListener("visibilitychange", cancelTouchDrag);
		doc.addEventListener("touchmove", onTouchMove, touchOptions);
	} else {
		win.removeEventListener("pointermove", onPointerMove, true);
		win.removeEventListener("pointerup", onPointerUp, true);
		win.removeEventListener("pointercancel", cancelTouchDrag, true);
		win.removeEventListener("pointerdown", onOtherPointerDown, true);
		win.removeEventListener("contextmenu", preventDefault, true);
		win.removeEventListener("orientationchange", cancelTouchDrag);
		doc.removeEventListener("visibilitychange", cancelTouchDrag);
		doc.removeEventListener("touchmove", onTouchMove, touchOptions);
	}
}

function preventDefault(e: Event) {
	e.preventDefault();
}

function onTouchMove(e: TouchEvent) {
	if (gesture?.lifted && e.cancelable) e.preventDefault();
}

/** A second finger aborts the gesture. */
function onOtherPointerDown(e: PointerEvent) {
	if (gesture && e.pointerId !== gesture.pointerId) cancelTouchDrag();
}

function onPointerMove(e: PointerEvent) {
	if (!gesture || e.pointerId !== gesture.pointerId) return;
	gesture.point = { x: e.clientX, y: e.clientY };
	if (!gesture.lifted) {
		const dx = gesture.point.x - gesture.start.x;
		const dy = gesture.point.y - gesture.start.y;
		if (Math.hypot(dx, dy) > MOVE_TOLERANCE_PX) cancelTouchDrag();
		return;
	}
	moveGhost(gesture);
	hitTest(gesture);
	autoScroll(gesture);
}

function onPointerUp(e: PointerEvent) {
	if (!gesture || e.pointerId !== gesture.pointerId) return;
	if (!gesture.lifted) {
		// A tap: leave its click alone.
		cancelTouchDrag();
		return;
	}
	const current = gesture;
	current.point = { x: e.clientX, y: e.clientY };
	hitTest(current);
	const zone = current.zone;
	// Drop before ending: drops read the drag stores, which end() clears.
	if (zone) void zone.adapter.drop(current.point, zone.zone);
	finish(current, zone !== null);
}

function lift() {
	const current = gesture;
	if (!current) return;
	if (!current.source.canDrag()) {
		cancelTouchDrag();
		return;
	}
	current.lifted = true;
	const doc = current.node.ownerDocument;
	doc.getSelection()?.removeAllRanges();

	const rect = current.node.getBoundingClientRect();
	current.origin = { x: rect.left, y: rect.top };
	current.grabOffset = { x: current.start.x - rect.left, y: current.start.y - rect.top };
	const ghost = current.node.cloneNode(true) as HTMLElement;
	ghost.classList.add(GHOST_CLASS);
	ghost.setAttribute("aria-hidden", "true");
	ghost.style.setProperty("--tlk-ghost-width", `${rect.width}px`);
	current.ghost = ghost;
	moveGhost(current);
	doc.body.appendChild(ghost);
	doc.body.classList.add(BODY_DRAGGING_CLASS);
	// After cloning, so the floating copy isn't dimmed like the source.
	current.source.start();

	current.scroller = findScrollContainer(current.node);
	const nav = doc.defaultView?.navigator;
	if (nav && typeof nav.vibrate === "function") nav.vibrate(10);
	hitTest(current);
}

function moveGhost(current: Gesture) {
	if (!current.ghost) return;
	setGhostPosition(current.ghost, {
		x: current.point.x - current.grabOffset.x,
		y: current.point.y - current.grabOffset.y,
	});
}

function setGhostPosition(ghost: HTMLElement, at: DropPoint) {
	ghost.style.setProperty("--tlk-ghost-x", `${at.x}px`);
	ghost.style.setProperty("--tlk-ghost-y", `${at.y}px`);
}

function hitTest(current: Gesture) {
	const target = current.node.ownerDocument.elementFromPoint(current.point.x, current.point.y);
	const next = findDropZone(target, current.point);
	if (current.zone && current.zone.zone !== next?.zone) current.zone.adapter.leave();
	current.zone = next;
	next?.adapter.over(current.point, next.zone);
}

function findScrollContainer(node: HTMLElement): HTMLElement | null {
	const win = node.ownerDocument.defaultView;
	for (let el = node.parentElement; el; el = el.parentElement) {
		const overflowY = win?.getComputedStyle(el).overflowY;
		if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight) {
			return el;
		}
	}
	return null;
}

/** Scroll speed for the finger's distance into the edge band; 0 outside it. */
export function edgeScrollStep(pointY: number, top: number, bottom: number): number {
	const fromTop = pointY - top;
	const fromBottom = bottom - pointY;
	if (fromTop < EDGE_SCROLL_PX) return -Math.ceil(MAX_SCROLL_STEP_PX * (1 - Math.max(0, fromTop) / EDGE_SCROLL_PX));
	if (fromBottom < EDGE_SCROLL_PX) return Math.ceil(MAX_SCROLL_STEP_PX * (1 - Math.max(0, fromBottom) / EDGE_SCROLL_PX));
	return 0;
}

function autoScroll(current: Gesture) {
	const scroller = current.scroller;
	if (!scroller || current.frame) return;
	const step = () => {
		current.frame = 0;
		if (gesture !== current || !current.lifted) return;
		const rect = scroller.getBoundingClientRect();
		const delta = edgeScrollStep(current.point.y, rect.top, rect.bottom);
		if (delta === 0) return;
		const before = scroller.scrollTop;
		scroller.scrollTop += delta;
		if (scroller.scrollTop === before) return;
		hitTest(current);
		current.frame = window.requestAnimationFrame(step);
	};
	step();
}

/** Ends any gesture without writing: pending presses stop, a lifted card returns. */
export function cancelTouchDrag() {
	const current = gesture;
	if (!current) return;
	if (current.lifted) current.zone?.adapter.leave();
	finish(current, false);
}

function finish(current: Gesture, dropped: boolean) {
	const win = current.node.ownerDocument.defaultView ?? window;
	window.clearTimeout(current.timer);
	if (current.frame) window.cancelAnimationFrame(current.frame);
	listen(win, false);
	gesture = null;
	if (!current.lifted) return;

	current.source.end();
	current.node.ownerDocument.body.classList.remove(BODY_DRAGGING_CLASS);
	suppressNextClick(win);
	const ghost = current.ghost;
	if (!ghost) return;
	if (dropped) {
		ghost.remove();
		return;
	}
	// Nothing was written: the copy slides back to the card, then goes.
	ghost.classList.add("is-returning");
	setGhostPosition(ghost, current.origin);
	window.setTimeout(() => ghost.remove(), RETURN_MS);
}

/** A lift must not also open the editor or press the button under the finger. */
function suppressNextClick(win: Window) {
	const swallow = (e: Event) => {
		e.preventDefault();
		e.stopImmediatePropagation();
		stop();
	};
	const stop = () => {
		win.removeEventListener("click", swallow, true);
		window.clearTimeout(timer);
	};
	win.addEventListener("click", swallow, true);
	const timer = window.setTimeout(stop, CLICK_SUPPRESS_MS);
}
