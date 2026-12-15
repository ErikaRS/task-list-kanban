import { mount } from "svelte";
import type { PropertySchemaOption } from "../../parsing/properties";
import { getToday } from "../filters/date_filter";
import type { QuickActionDates, QuickActionSettings } from "../tasks/quick_action";
import { createSingletonPortalPopover, resolvePopoverVisibleBottom, type PortalAnchorOptions } from "./portal_popover";
import QuickActionPopover from "./QuickActionPopover.svelte";

export type QuickActionPopoverOptions = PortalAnchorOptions & {
	quickAction: QuickActionSettings;
	propertySchemaOption: PropertySchemaOption;
	/** Number of tasks targeted (>1 shows count in header for bulk select). */
	targetCount?: number;
	today?: Date;
	onApply: (dates?: QuickActionDates) => void;
};

const portal = createSingletonPortalPopover<QuickActionPopoverOptions>(
	"tlk-quick-action-popover-portal",
	(target, options, close) =>
		mount(QuickActionPopover, {
			target,
			props: {
				anchor: options.anchor,
				quickAction: options.quickAction,
				propertySchemaOption: options.propertySchemaOption,
				targetCount: options.targetCount ?? 1,
				today: options.today ?? getToday(),
				getVisibleBottom: resolvePopoverVisibleBottom(options.anchor, options.getVisibleBottom),
				onApply: (dates?: QuickActionDates) => {
					close(true);
					options.onApply(dates);
				},
				onClose: close,
			},
		}),
);

/** Opens the Quick action popover, closing any other open instance first. */
export const openQuickActionPopover = portal.open;
export const closeQuickActionPopover = portal.close;
export const closeQuickActionPopoverFor = portal.closeFor;
export const isQuickActionPopoverOpen = portal.isOpen;
