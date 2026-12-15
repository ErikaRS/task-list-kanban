// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import type { TaskActions } from "../../tasks/actions";
import type { Task } from "../../tasks/task";
import { BOARD_CONTEXT, createBoardContext } from "../../board/board_context";
import TaskMenu from "../task_menu.svelte";

const shown = vi.hoisted(() => [] as string[][]);
vi.mock("obsidian", () => {
	class MenuItem {
		title = "";
		setTitle(title: string) { this.title = title; return this; }
		onClick() { return this; }
		setDisabled() { return this; }
	}
	class Menu {
		items: MenuItem[] = [];
		addItem(cb: (item: MenuItem) => void) { const item = new MenuItem(); cb(item); this.items.push(item); return this; }
		addSeparator() { return this; }
		showAtPosition() { shown.push(this.items.map((i) => i.title)); }
	}
	return { Menu, setIcon: vi.fn() };
});

let component: TaskMenu | undefined;
afterEach(() => { component?.$destroy(); component = undefined; document.body.innerHTML = ""; shown.length = 0; });

// The ⋯ trigger is a div with role="button"; the menu must open from it (regressed in #241).
it("opens the task menu when the ⋯ button is clicked", () => {
	const host = document.createElement("div");
	document.body.append(host);
	component = new TaskMenu({
		target: host,
		context: new Map([[BOARD_CONTEXT, writable(createBoardContext())]]),
		props: {
			task: { id: "t1", column: undefined, done: false, isCancelled: false } as unknown as Task,
			taskActions: {} as TaskActions,
			onChooseStatus: () => {},
		},
	});

	host.querySelector<HTMLElement>('[role="button"]')!.click();

	expect(shown).toHaveLength(1);
	expect(shown[0]).toContain("Go to file");
	expect(shown[0]).toContain("Choose status…");
});
