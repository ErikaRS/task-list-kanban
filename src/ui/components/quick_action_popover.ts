import { mount, unmount } from "svelte";
import type { PropertySchemaOption } from "../../parsing/properties";
import { getToday } from "../filters/date_filter";
import type { QuickActionDates, QuickActionSettings } from "../tasks/quick_action";
import QuickActionPopover from "./QuickActionPopover.svelte";

export type QuickActionPopoverOptions = {
	anchor: HTMLElement;
	returnFocus?: HTMLElement;
	quickAction: QuickActionSettings;
	propertySchemaOption: PropertySchemaOption;
	/** Number of tasks targeted (>1 shows count in header for bulk select). */
	targetCount?: number;
	today?: Date;
	getVisibleBottom?: () => number;
	onApply: (dates?: QuickActionDates) => void;
};

type OpenPopover = {
	anchor: HTMLElement;
	component: ReturnType<typeof mount>;
	close: (restoreFocus: boolean) => void;
};

let openPopover: OpenPopover | undefined;

/** Opens the Quick action popover, closing any other open instance first. */
export function openQuickActionPopover(options: QuickActionPopoverOptions): void {
	closeQuickActionPopover(false);
	const doc = options.anchor.ownerDocument;
	const target = doc.body.createDiv({ cls: "tlk-quick-action-popover-portal" });

	let closed = false;
	const popover: OpenPopover = {
		anchor: options.anchor,
		component: undefined as unknown as ReturnType<typeof mount>,
		close: (restoreFocus) => {
			if (closed) return;
			closed = true;
			if (openPopover === popover) openPopover = undefined;
			void unmount(popover.component);
			target.remove();
			const focusTarget = options.returnFocus ?? options.anchor;
			if (restoreFocus && focusTarget.isConnected) focusTarget.focus();
		},
	};

	openPopover = popover;
	popover.component = mount(QuickActionPopover, {
		target,
		props: {
			anchor: options.anchor,
			quickAction: options.quickAction,
			propertySchemaOption: options.propertySchemaOption,
			targetCount: options.targetCount ?? 1,
			today: options.today ?? getToday(),
			getVisibleBottom: options.getVisibleBottom,
			onApply: (dates?: QuickActionDates) => {
				popover.close(true);
				options.onApply(dates);
			},
			onClose: (restoreFocus: boolean) => popover.close(restoreFocus),
		},
	});
}

export function closeQuickActionPopover(restoreFocus = true): void {
	openPopover?.close(restoreFocus);
}

export function closeQuickActionPopoverFor(anchor: HTMLElement): void {
	if (openPopover?.anchor === anchor) openPopover.close(false);
}

export function isQuickActionPopoverOpen(): boolean {
	return openPopover !== undefined;
}
