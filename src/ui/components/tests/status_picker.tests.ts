// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { writable } from "svelte/store";
import type { App } from "obsidian";
import type { TaskActions } from "../../tasks/actions";
import type { StatusChoiceSection } from "../../tasks/status_choices";
import TaskComponent from "../task.svelte";
import { parseTask } from "../../tasks/tests/task_test_helpers";
import { cancelTouchDrag } from "../../dnd/touch_drag";
import { closeStatusPicker, placeStatusPicker, STATUS_PICKER_LONG_PRESS_MS } from "../status_picker";

vi.mock("obsidian", () => {
	class Component { load() {} unload() {} }
	class Menu {}
	return {
		Component, Menu, Modal: Menu, setIcon: vi.fn(), Platform: { isMobile: false },
		Keymap: { isModEvent: () => false },
		MarkdownRenderer: { render: async () => {} },
	};
});

beforeAll(() => {
	(HTMLElement.prototype as unknown as { empty(): void }).empty = function (this: HTMLElement) {
		this.replaceChildren();
	};
	(HTMLElement.prototype as unknown as { createDiv(o: { cls: string }): HTMLDivElement }).createDiv = function (this: HTMLElement, o) {
		const div = this.ownerDocument.createElement("div");
		div.className = o.cls;
		return this.appendChild(div);
	};
});

let component: TaskComponent | undefined;
afterEach(() => {
	closeStatusPicker(false);
	component?.$destroy();
	component = undefined;
	document.body.innerHTML = "";
});

const sections: StatusChoiceSection[] = [
	{ kind: "open", choices: [{ marker: " ", name: "Unchecked", role: "open" }, { marker: "!", role: "open" }] },
	{ kind: "closed", choices: [{ marker: "x", name: "Done", role: "done" }] },
];

function mount(readonly = false) {
	const host = document.createElement("div");
	document.body.append(host);
	const actions = {
		toggleDone: vi.fn(async () => {}),
		setTaskStatus: vi.fn(async () => {}),
		getStatusChoices: vi.fn(() => sections),
	};
	const task = parseTask("- [ ] Plan launch party");
	component = new TaskComponent({ target: host, props: {
		app: {} as App,
		task,
		taskActions: readonly ? undefined : actions as unknown as TaskActions,
		columnTagTableStore: writable({}),
		showFilepath: false,
		consolidateTags: false,
		displayColumn: "uncategorised",
		displaySecondaryId: "__default__",
	} });
	const marker = host.querySelector<HTMLElement>(".toggle-done-task, .static-status-marker")!;
	return { host, marker, actions, task };
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const touch = (type: string, target: Element) => target.dispatchEvent(new PointerEvent(type,
	{ bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 10, clientY: 10 }));
const contextMenu = (target: Element) => {
	const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
	target.dispatchEvent(event);
	return event;
};

it("opens on right-click and writes the picked status", async () => {
	const { marker, actions, task } = mount();

	expect(contextMenu(marker).defaultPrevented).toBe(true);
	await tick();
	expect(dialog()?.getAttribute("aria-label")).toBe("Choose status for Plan launch party");
	expect(document.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-marker")).toBe(" ");

	document.querySelector<HTMLButtonElement>('[data-marker="!"]')!.click();
	await tick();
	expect(actions.setTaskStatus).toHaveBeenCalledWith([task.id], "!");
	expect(dialog()).toBeNull();
	expect(actions.toggleDone).not.toHaveBeenCalled();
});

it("opens on a touch long-press without lifting the card, and the release doesn't cycle", async () => {
	vi.useFakeTimers();
	try {
		const { host, marker, actions } = mount();
		touch("pointerdown", marker);
		vi.advanceTimersByTime(STATUS_PICKER_LONG_PRESS_MS);
		await tick();
		expect(dialog()).not.toBeNull();
		expect(host.querySelector(".task.is-dragging")).toBeNull();

		touch("pointerup", marker);
		marker.click();
		// Android's contextmenu right after the long-press is the same gesture.
		contextMenu(marker);
		await tick();
		expect(actions.toggleDone).not.toHaveBeenCalled();
		expect(actions.getStatusChoices).toHaveBeenCalledTimes(1);
		expect(dialog()).not.toBeNull();
	} finally {
		cancelTouchDrag();
		vi.runOnlyPendingTimers();
		vi.useRealTimers();
	}
});

it("closes on a backdrop press and keeps that press's click from reaching the board", async () => {
	const { marker, actions } = mount();
	contextMenu(marker);
	await tick();
	const backdrop = document.querySelector<HTMLElement>(".tlk-status-picker-backdrop")!;
	const boardClick = vi.fn();
	document.addEventListener("click", boardClick);

	backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
	await tick();
	expect(dialog()).toBeNull();
	// The backdrop stays under the pointer until the click arrives.
	backdrop.click();
	await tick();
	document.removeEventListener("click", boardClick);

	expect(boardClick).not.toHaveBeenCalled();
	expect(document.querySelector(".tlk-status-picker-backdrop")).toBeNull();
	expect(actions.setTaskStatus).not.toHaveBeenCalled();
	expect(document.activeElement).toBe(marker);
});

it("does nothing on a read-only card", async () => {
	const { marker } = mount(true);
	expect(contextMenu(marker).defaultPrevented).toBe(false);
	await tick();
	expect(dialog()).toBeNull();
});

it("places the picker below the marker, above it near the visible bottom, and inside the viewport", () => {
	const viewport = { width: 375, top: 0, bottom: 740 };
	const size = { width: 296, height: 200 };
	expect(placeStatusPicker({ top: 100, bottom: 120, left: 200 }, size, viewport))
		.toEqual({ left: 71, top: 120, maxHeight: 612 });
	expect(placeStatusPicker({ top: 600, bottom: 620, left: 20 }, size, viewport))
		.toEqual({ left: 20, top: 400, maxHeight: 592 });
});
