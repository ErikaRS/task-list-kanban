import { Menu } from "obsidian";
import { TASKS_PRIORITY_OPTIONS } from "../../parsing/properties";

export interface PriorityChoice {
	/** Written value: a named level, "" for None, or an unlisted Dataview value. */
	value: string;
	label: string;
}

/**
 * The priority choices offered by the card's flag menu and the editors'
 * dropdowns (#244): None, then Highest … Lowest. Tasks-plugin boards prefix
 * each level with the emoji it writes. A `current` value outside the named
 * levels (a Dataview `[priority:: 2]`) is offered last, so it stays
 * selectable.
 */
export function getPriorityChoices({ icons, current }: { icons: boolean; current: string }): PriorityChoice[] {
	const choices: PriorityChoice[] = [
		{ value: "", label: "None" },
		...TASKS_PRIORITY_OPTIONS.map((option) => ({
			value: option.value,
			label: icons ? `${option.emoji} ${option.label}` : option.label,
		})),
	];
	if (current && !choices.some((choice) => choice.value === current)) {
		choices.push({ value: current, label: current });
	}
	return choices;
}

/** Opens the flag button's menu below `anchor`; picking the current value does nothing. */
export function showPriorityMenu(
	anchor: HTMLElement,
	choices: readonly PriorityChoice[],
	current: string,
	onPick: (value: string) => void,
): void {
	const menu = new Menu();
	for (const choice of choices) {
		menu.addItem((item) => {
			item.setTitle(choice.label)
				.setChecked(choice.value === current)
				.onClick(() => {
					if (choice.value !== current) onPick(choice.value);
				});
		});
	}
	const rect = anchor.getBoundingClientRect();
	menu.showAtPosition({ x: rect.left, y: rect.bottom });
}
