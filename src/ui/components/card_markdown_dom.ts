import { Keymap, type App } from "obsidian";

const INTERACTIVE_TAG_NAMES = new Set([
	"a",
	"button",
	"input",
	"select",
	"textarea",
	"label",
	"summary",
	"details",
]);

export const PRIMARY_TASK_CHECKBOX_SELECTOR =
	":scope > ul > li.task-list-item > input.task-list-item-checkbox, :scope > ul > li.task-list-item > p > input.task-list-item-checkbox";

/**
 * Reports whether an event originated inside an interactive element (link,
 * button, checkbox, input, contenteditable, or optional primary-checkbox
 * left-gutter region) so clicking preview text doesn't hijack it into edit mode.
 */
export function eventHasInteractiveTarget(
	e?: Event,
	options?: { excludeLeftEdgeEl?: HTMLElement; excludeLeftEdgePx?: number },
): boolean {
	if (e instanceof MouseEvent && options?.excludeLeftEdgeEl && options.excludeLeftEdgePx) {
		const rect = options.excludeLeftEdgeEl.getBoundingClientRect();
		const relativeX = e.clientX - rect.left;
		if (relativeX >= 0 && relativeX < options.excludeLeftEdgePx) {
			return true;
		}
	}

	const path = e?.composedPath() || [];
	const currentTarget = e?.currentTarget;
	for (const element of path) {
		if (!(element instanceof HTMLElement)) {
			continue;
		}
		if (currentTarget instanceof HTMLElement && element === currentTarget) {
			continue;
		}
		if (INTERACTIVE_TAG_NAMES.has(element.tagName.toLowerCase())) {
			return true;
		}
		if (element.isContentEditable) {
			return true;
		}
		const role = element.getAttribute("role");
		if (role === "button" || role === "checkbox" || role === "link") {
			return true;
		}
	}

	return false;
}

/**
 * Wires Obsidian internal-link click/hover handlers and secures external links
 * inside a `MarkdownRenderer.render` output container.
 */
export function wireRenderedMarkdownLinks(
	containerEl: HTMLElement,
	app: App,
	sourcePath: string,
): void {
	const stopPropagation = (e: Event) => {
		e.stopPropagation();
	};

	containerEl.querySelectorAll("a.internal-link").forEach((link) => {
		const anchorEl = link as HTMLAnchorElement;

		anchorEl.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const linkTarget = anchorEl.getAttribute("data-href");
			if (linkTarget && app) {
				void app.workspace.openLinkText(
					linkTarget,
					sourcePath,
					Keymap.isModEvent(e),
				);
			}
		});

		anchorEl.addEventListener("mouseover", (e) => {
			const linkTarget = anchorEl.getAttribute("data-href");
			if (linkTarget && app) {
				app.workspace.trigger("hover-link", {
					event: e,
					source: "kanban-view",
					hoverParent: containerEl,
					targetEl: anchorEl,
					linktext: linkTarget,
					sourcePath,
				});
			}
		});
	});

	containerEl.querySelectorAll("a:not(.internal-link)").forEach((a) => {
		const anchor = a as HTMLAnchorElement;
		anchor.target = "_blank";
		anchor.rel = "noopener noreferrer";
		anchor.addEventListener("click", stopPropagation);
		anchor.addEventListener("keypress", stopPropagation);
	});
}

/** Removes heavy/interactive embeds that do not work well inside compact cards. */
export function stripHeavyEmbeds(containerEl: HTMLElement): void {
	containerEl.querySelectorAll("iframe, audio, video").forEach((el) => {
		el.remove();
	});
}
