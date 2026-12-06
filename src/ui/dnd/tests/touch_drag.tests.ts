// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dropZone, type DropZoneAdapter } from "../drop_zone";
import { cancelTouchDrag, LONG_PRESS_MS, touchDrag, type TouchDragSource } from "../touch_drag";

function zoneAdapter(accepts = true) {
	return {
		accepts: vi.fn(() => accepts),
		over: vi.fn(),
		leave: vi.fn(),
		drop: vi.fn(),
	} satisfies DropZoneAdapter;
}

function source() {
	return { canDrag: () => true, start: vi.fn<() => void>(), end: vi.fn<() => void>() } satisfies TouchDragSource;
}

function pointer(type: string, target: Element, x = 10, y = 10, pointerId = 1) {
	target.dispatchEvent(new PointerEvent(type, {
		bubbles: true, cancelable: true, pointerId, pointerType: "touch", isPrimary: pointerId === 1, clientX: x, clientY: y,
	}));
}

let card: HTMLElement;
let hovered: Element | null;

beforeEach(() => {
	vi.useFakeTimers();
	document.body.innerHTML = `<div class="card"><button class="marker">○</button><span class="text">Task</span></div>
		<div class="outer"><div class="inner"></div></div><div class="nowhere"></div>`;
	card = document.querySelector<HTMLElement>(".card")!;
	hovered = null;
	document.elementFromPoint = () => hovered;
});

afterEach(() => {
	cancelTouchDrag();
	// Lets a cancelled lift's click suppression expire before the next test.
	vi.runOnlyPendingTimers();
	vi.useRealTimers();
});

function longPress(target: Element = card) {
	pointer("pointerdown", target);
	vi.advanceTimersByTime(LONG_PRESS_MS);
}

it("lifts after a 500 ms hold and floats a copy of the card", () => {
	const src = source();
	touchDrag(card, src);
	pointer("pointerdown", card);
	vi.advanceTimersByTime(LONG_PRESS_MS - 1);
	expect(src.start).not.toHaveBeenCalled();
	vi.advanceTimersByTime(1);
	expect(src.start).toHaveBeenCalledOnce();
	expect(document.querySelector(".tlk-touch-drag-ghost")).not.toBeNull();
});

it("leaves swipes and taps alone: moving or lifting before 500 ms cancels", () => {
	const src = source();
	touchDrag(card, src);
	pointer("pointerdown", card);
	pointer("pointermove", card, 10, 25);
	vi.advanceTimersByTime(LONG_PRESS_MS);
	expect(src.start).not.toHaveBeenCalled();

	const onClick = vi.fn();
	card.addEventListener("click", onClick);
	pointer("pointerdown", card);
	pointer("pointerup", card);
	vi.advanceTimersByTime(LONG_PRESS_MS);
	expect(src.start).not.toHaveBeenCalled();
	card.click();
	expect(onClick).toHaveBeenCalledOnce();
});

it("swallows the click that follows a lift", () => {
	touchDrag(card, source());
	const onClick = vi.fn();
	card.querySelector("button")!.addEventListener("click", onClick);
	longPress(card.querySelector("button")!);
	pointer("pointerup", card);
	card.querySelector("button")!.click();
	expect(onClick).not.toHaveBeenCalled();
});

it("drops on the innermost accepting zone, before the source's drag ends", () => {
	const src = source();
	touchDrag(card, src);
	const outer = zoneAdapter();
	const inner = zoneAdapter();
	dropZone(document.querySelector(".outer")!, outer);
	dropZone(document.querySelector(".inner")!, inner);
	inner.drop.mockImplementation(() => expect(src.end).not.toHaveBeenCalled());

	longPress();
	hovered = document.querySelector(".inner");
	pointer("pointermove", card, 40, 80);
	expect(inner.over).toHaveBeenLastCalledWith({ x: 40, y: 80 }, hovered);
	pointer("pointerup", card, 40, 80);
	expect(inner.drop).toHaveBeenCalledOnce();
	expect(outer.drop).not.toHaveBeenCalled();
	expect(src.end).toHaveBeenCalledOnce();

	// An inner zone that can't take the drag passes it to the outer one.
	inner.accepts.mockReturnValue(false);
	longPress();
	pointer("pointerup", card, 40, 80);
	expect(outer.drop).toHaveBeenCalledOnce();
});

it("writes nothing when dropped outside every zone", () => {
	const src = source();
	touchDrag(card, src);
	const zone = zoneAdapter();
	dropZone(document.querySelector(".outer")!, zone);
	longPress();
	hovered = document.querySelector(".outer");
	pointer("pointermove", card, 40, 80);
	hovered = document.querySelector(".nowhere");
	pointer("pointermove", card, 40, 200);
	expect(zone.leave).toHaveBeenCalledOnce();
	pointer("pointerup", card, 40, 200);
	expect(zone.drop).not.toHaveBeenCalled();
	expect(src.end).toHaveBeenCalledOnce();
});

it("aborts a lifted drag on pointercancel or a second finger", () => {
	const src = source();
	touchDrag(card, src);
	const zone = zoneAdapter();
	dropZone(document.querySelector(".outer")!, zone);
	hovered = document.querySelector(".outer");

	longPress();
	pointer("pointercancel", card);
	expect(src.end).toHaveBeenCalledOnce();
	expect(zone.leave).toHaveBeenCalledOnce();

	longPress();
	pointer("pointerdown", document.body, 50, 50, 2);
	pointer("pointerup", card);
	expect(src.end).toHaveBeenCalledTimes(2);
	expect(zone.drop).not.toHaveBeenCalled();
});

it("never lifts from an opted-out control, and a nested source wins over its card", () => {
	const cardSource = source();
	touchDrag(card, cardSource);
	const marker = card.querySelector("button")!;
	marker.dataset.touchDrag = "ignore";
	longPress(marker);
	expect(cardSource.start).not.toHaveBeenCalled();

	const rowSource = source();
	const text = card.querySelector<HTMLElement>(".text")!;
	touchDrag(text, rowSource);
	longPress(text);
	expect(rowSource.start).toHaveBeenCalledOnce();
	expect(cardSource.start).not.toHaveBeenCalled();
});
