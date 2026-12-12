// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { tick } from "svelte";
import BoardIntentBanner from "../BoardIntentBanner.svelte";
import { normalizeBoardIntent } from "../board_intent";

vi.mock("obsidian", () => ({ setIcon: vi.fn() }));

let component: BoardIntentBanner | undefined;
afterEach(() => { component?.$destroy(); component = undefined; document.body.innerHTML = ""; });

// Stands in for main.svelte: stores what the banner reports, normalized.
function mount(intent: string | undefined) {
	const onChange = vi.fn((value: string) => component!.$set({ intent: normalizeBoardIntent(value) }));
	component = new BoardIntentBanner({ target: document.body, props: { intent, onChange } });
	return { onChange, input: () => document.querySelector<HTMLInputElement>('input[aria-label="Board intent"]') };
}

function type(input: HTMLInputElement, value: string) {
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true }));
}

function key(input: HTMLInputElement, name: string) {
	input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
}

it("treats blank or whitespace-only text as no intent", () => {
	expect(normalizeBoardIntent("  ")).toBeUndefined();
	expect(normalizeBoardIntent("Plan ")).toBe("Plan ");
});

it("renders nothing without an intent", () => {
	const banner = mount(undefined);
	expect(banner.input()).toBeNull();
});

// Clearing to retype must not unmount the field under the cursor.
it("stays open while cleared and focused, and hides once left empty", async () => {
	const banner = mount("Plan Q1");
	const input = banner.input()!;
	input.focus();
	type(input, "");
	await tick();
	expect(banner.onChange).toHaveBeenLastCalledWith("");
	expect(banner.input()).toBe(input);

	type(input, "Ship it");
	await tick();
	expect(banner.onChange).toHaveBeenLastCalledWith("Ship it");

	type(input, "");
	key(input, "Enter");
	await tick();
	expect(banner.input()).toBeNull();
});

it("restores the text from focus on Escape and leaves the field", async () => {
	const banner = mount("Plan Q1");
	const input = banner.input()!;
	input.focus();
	type(input, "");
	type(input, "Something else");
	key(input, "Escape");
	await tick();
	expect(banner.onChange).toHaveBeenLastCalledWith("Plan Q1");
	expect(document.activeElement).not.toBe(input);
	expect(banner.input()?.value).toBe("Plan Q1");
});
