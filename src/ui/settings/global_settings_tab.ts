import {
	App,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	SettingPage,
	type SettingDefinitionItem,
} from "obsidian";
import { ConfirmModal } from "./confirm_modal";
import { ColumnOrderMode, type SortDirection } from "../../parsing/properties/comparators";
import {
	FlowDirection,
	defaultSettings,
	isFlowDirection,
	resolveSettings,
	type SavedViewProperties,
	type SettingValues,
} from "./settings_store";
import {
	BOARD_DEFAULT_SETTING_KEYS,
	type GlobalDefaultViewProperties,
	pickBoardDefaultSettings,
	type GlobalSettings,
	type GlobalSettingsStore,
} from "./global_settings";
import { SettingsModal } from "./settings";
import {
	defaultSavedViewName,
	savedViewHasProperties,
	savedViewPropertyLabels,
} from "../views/saved_views";
import type { GroupSource } from "../tasks/task_grouping";
import type { SubtaskDeleteConfirmation } from "./subtask_delete_confirmation";

export class GlobalSettingsTab extends PluginSettingTab {
	private destroyBoardDefaultsEditor: (() => void) | null = null;
	private refreshPage: (() => void) | null = null;

	constructor(
		app: App,
		plugin: Plugin,
		private readonly globalSettingsStore: GlobalSettingsStore,
		private readonly onChange: () => Promise<void>,
		private readonly subtaskDeleteConfirmation: SubtaskDeleteConfirmation,
	) {
		super(app, plugin);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: "page",
				name: "Task List Kanban",
				desc: "Configure board defaults, global views, and board rail behavior.",
				page: () => new GlobalSettingsPage(this),
			},
		];
	}

	renderPage(containerEl: HTMLElement, refresh: () => void): void {
		this.destroyBoardDefaultsEditor?.();
		this.destroyBoardDefaultsEditor = null;
		this.refreshPage = refresh;
		containerEl.empty();
		containerEl.addClass("task-list-kanban-global-settings");

		// Plugin-wide behavior settings live in this top-level block, above
		// the defaults sections.
		new Setting(containerEl)
			.setName("Board rail position")
			.setDesc(
				"Where the board rail docks in vaults with more than one board. The rail lists every shown board for one-click switching.",
			)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("left", "Left side")
					.addOption("top", "Top")
					.setValue(this.globalSettingsStore.get().boardRail?.dock ?? "left")
					.onChange((value) => {
						void this.mutate((settings) => ({
							...settings,
							boardRail: {
								...settings.boardRail,
								// "left" is the default; only "top" is stored.
								dock: value === "top" ? "top" : undefined,
							},
						}));
					});
			});

		new Setting(containerEl)
			.setName("Confirm before deleting subtasks")
			.setDesc("Ask before deleting a nested row and its nested items. Applies to all boards in this vault.")
			.addToggle(toggle => {
				toggle.setValue(this.subtaskDeleteConfirmation.isRequired()).onChange(value => {
					void this.subtaskDeleteConfirmation.setRequired(value).catch(() => {
						toggle.setValue(this.subtaskDeleteConfirmation.isRequired());
						new Notice("Could not save subtask delete confirmation preference. Please try again.");
					});
				});
			});

		new Setting(containerEl).setName("Board defaults").setHeading();
		containerEl.createEl("p", {
			text: "Defaults here apply to boards that have not saved a local override for the same setting.",
			cls: "setting-item-description",
		});

		new Setting(containerEl)
			.setName("Reset board defaults")
			.setDesc("Clear plugin-level board defaults and fall back to the built-in defaults.")
			.addButton((button) => {
				button
					.setButtonText("Reset all")
					.onClick(() => {
						new ConfirmModal(this.app, {
							title: "Reset global board defaults?",
							body: "Boards that inherit these plugin-level defaults will fall back to the built-in defaults. Board-local overrides will not be changed.",
							confirmText: "Reset defaults",
							onConfirm: async () => {
								await this.mutate((settings) => ({
									...settings,
									boardDefaults: {},
								}));
								this.refreshPage?.();
							},
						}).open();
					});
			});

		this.renderBoardDefaultsEditor(containerEl);
		this.renderDefaultView(containerEl);
		this.renderGlobalSavedViews(containerEl);
	}

	hidePage(): void {
		this.destroyBoardDefaultsEditor?.();
		this.destroyBoardDefaultsEditor = null;
		this.refreshPage = null;
	}

	private renderBoardDefaultsEditor(containerEl: HTMLElement) {
		const editorHost = containerEl.createDiv({ cls: "global-board-defaults-editor" });
		const originalGlobalSettings = this.globalSettingsStore.get();
		let currentDefaults = originalGlobalSettings.boardDefaults;
		let currentResolvedSettings = resolveSettings(currentDefaults);
		// The editor must get its own clone: the modal mutates its settings
		// object in place, so passing currentResolvedSettings directly would
		// alias the merge's "before" baseline to its "after" input and the
		// diff below would drop the first change made after opening the tab.
		const editor = new SettingsModal(
			this.app,
			structuredClone(currentResolvedSettings),
			async (newSettings) => {
				const nextDefaults = mergeChangedBoardDefaults(
					currentDefaults,
					currentResolvedSettings,
					newSettings,
				);
				currentDefaults = nextDefaults;
				currentResolvedSettings = resolveSettings(nextDefaults);
				await this.mutate((settings) => ({
					...settings,
					boardDefaults: nextDefaults,
				}));
			},
			null,
			{
				title: "Default board settings",
				mode: "globalDefaults",
				layout: "embedded",
			},
		);
		this.destroyBoardDefaultsEditor = editor.mountInline(editorHost);
	}

	private renderDefaultView(containerEl: HTMLElement) {
		new Setting(containerEl).setName("Default view").setHeading();
		containerEl.createEl("p", {
			text: "Layout defaults apply only where a board has not saved its own layout setting.",
			cls: "setting-item-description",
		});
		const defaultView = this.globalSettingsStore.get().defaultView ?? {};

		new Setting(containerEl)
			.setName("Default flow")
			.addDropdown((dropdown) => {
				dropdown
					.addOption(FlowDirection.LeftToRight, "Column dominant ascending (ltr)")
					.addOption(FlowDirection.RightToLeft, "Column dominant descending (rtl)")
					.addOption(FlowDirection.TopToBottom, "Group dominant ascending (ttb)")
					.addOption(FlowDirection.BottomToTop, "Group dominant descending (btt)")
					.setValue(defaultView.flowDirection ?? FlowDirection.LeftToRight)
					.onChange((value) => {
						void this.updateDefaultView((view) => {
							// Left to right is the builtin default, so an
							// explicit LTR default is indistinguishable from
							// no default — store nothing.
							if (isFlowDirection(value) && value !== FlowDirection.LeftToRight) {
								view.flowDirection = value;
							} else {
								delete view.flowDirection;
							}
						});
					});
			});

		// Card width only applies to Table, so it hides while List is the default.
		let columnWidthSetting: Setting | null = null;
		new Setting(containerEl)
			.setName("Default layout")
			.setDesc("Table shows columns side by side; list stacks them. Mobile always uses the list.")
			.addDropdown((dropdown) => {
				dropdown
					.addOption("table", "Table")
					.addOption("list", "List")
					.setValue(defaultView.layout ?? "table")
					.onChange((value) => {
						columnWidthSetting?.settingEl.toggle(value !== "list");
						void this.updateDefaultView((view) => {
							// Table is the builtin default; store nothing for it.
							if (value === "list") {
								view.layout = "list";
							} else {
								delete view.layout;
							}
						});
					});
			});

		const builtinColumnWidth = defaultSettings.columnWidth ?? 300;
		const columnWidth = defaultView.columnWidth ?? builtinColumnWidth;
		let columnWidthLabel: HTMLElement | null = null;
		columnWidthSetting = new Setting(containerEl)
			.setName("Default card width")
			.setDesc("Card width for boards that have not saved their own width.")
			.addSlider((slider) => {
				slider
					.setLimits(200, 600, 10)
					.setValue(columnWidth)
					.onChange((value) => {
						columnWidthLabel?.setText(`${value}px`);
						void this.updateDefaultView((view) => {
							// The builtin width is the default already —
							// storing it explicitly would be the same thing.
							if (value === builtinColumnWidth) {
								delete view.columnWidth;
							} else {
								view.columnWidth = value;
							}
						});
					});
			})
			.then((setting) => {
				columnWidthLabel = setting.controlEl.createSpan({
					text: `${columnWidth}px`,
					cls: "setting-item-description",
				});
			});
		columnWidthSetting.settingEl.toggle(defaultView.layout !== "list");
	}

	private async updateDefaultView(updater: (view: GlobalDefaultViewProperties) => void) {
		await this.mutate((settings) => {
			const view: GlobalDefaultViewProperties = { ...(settings.defaultView ?? {}) };
			updater(view);
			return {
				...settings,
				defaultView: Object.keys(view).length > 0 ? view : undefined,
			};
		});
	}

	private renderGlobalSavedViews(containerEl: HTMLElement) {
		new Setting(containerEl).setName("Global saved views").setHeading();
		containerEl.createEl("p", {
			text: "Global saved views are available from every board. Edit or delete them here.",
			cls: "setting-item-description",
		});

		let draftName = "";
		let draftQuery = "";
		let draftSortMode = "";
		let draftSortDirection: SortDirection = "asc";
		let draftGroupKind = "";
		let draftGroupDirection: SortDirection = "asc";
		let draftTagPrefix = "";
		let draftFlowDirection = "";
		let draftLayout = "";
		let draftColumnWidthEnabled = false;
		let draftColumnWidth = defaultSettings.columnWidth ?? 300;

		new Setting(containerEl)
			.setName("Name")
			.addText((text) => {
				text
					.setPlaceholder("Overdue only")
					.onChange((value) => {
						draftName = value;
					});
			});

		new Setting(containerEl)
			.setName("Filter query")
			.setDesc("Optional search query to apply with this view.")
			.addText((text) => {
				text
					.setPlaceholder("Due:<$today")
					.onChange((value) => {
						draftQuery = value;
					});
			});

		new Setting(containerEl)
			.setName("Sort")
			.addDropdown((dropdown) => {
				dropdown
					.addOption("", "Leave unchanged")
					.addOption(ColumnOrderMode.FileOrder, "File order")
					.addOption(ColumnOrderMode.TaskName, "Task name")
					.addOption(ColumnOrderMode.Manual, "Manual")
					.onChange((value) => {
						draftSortMode = value;
					});
			})
			.addDropdown((dropdown) => {
				dropdown
					.addOption("asc", "Ascending")
					.addOption("desc", "Descending")
					.onChange((value) => {
						draftSortDirection = value as SortDirection;
					});
			});

		new Setting(containerEl)
			.setName("Group")
			.addDropdown((dropdown) => {
				dropdown
					.addOption("", "Leave unchanged")
					.addOption("none", "None")
					.addOption("file", "File")
					.addOption("folder", "Folder")
					.addOption("tag-prefix", "Tag prefix")
					.onChange((value) => {
						draftGroupKind = value;
					});
			})
			.addText((text) => {
				text
					.setPlaceholder("Tag prefix")
					.onChange((value) => {
						draftTagPrefix = value;
					});
			})
			.addDropdown((dropdown) => {
				dropdown
					.addOption("asc", "Ascending")
					.addOption("desc", "Descending")
					.onChange((value) => {
						draftGroupDirection = value as SortDirection;
					});
			});

		new Setting(containerEl)
			.setName("Flow")
			.addDropdown((dropdown) => {
				dropdown
					.addOption("", "Leave unchanged")
					.addOption(FlowDirection.LeftToRight, "Column dominant ascending (ltr)")
					.addOption(FlowDirection.RightToLeft, "Column dominant descending (rtl)")
					.addOption(FlowDirection.TopToBottom, "Group dominant ascending (ttb)")
					.addOption(FlowDirection.BottomToTop, "Group dominant descending (btt)")
					.onChange((value) => {
						draftFlowDirection = value;
					});
			});

		new Setting(containerEl)
			.setName("Layout")
			.addDropdown((dropdown) => {
				dropdown
					.addOption("", "Leave unchanged")
					.addOption("table", "Table")
					.addOption("list", "List")
					.onChange((value) => {
						draftLayout = value;
					});
			});

		let columnWidthLabel: HTMLElement | null = null;
		new Setting(containerEl)
			.setName("Card width")
			.addToggle((toggle) => {
				toggle.onChange((value) => {
					draftColumnWidthEnabled = value;
				});
			})
			.addSlider((slider) => {
				slider
					.setLimits(200, 600, 10)
					.setValue(draftColumnWidth)
					.onChange((value) => {
						draftColumnWidth = value;
						columnWidthLabel?.setText(`${value}px`);
					});
			})
			.then((setting) => {
				columnWidthLabel = setting.controlEl.createSpan({
					text: `${draftColumnWidth}px`,
					cls: "setting-item-description",
				});
			});

		new Setting(containerEl)
			.setName("Save global view")
			.addButton((button) => {
				button
					.setButtonText("Save")
					.setCta()
					.onClick(async () => {
						const properties = buildSavedViewProperties({
							query: draftQuery,
							sortMode: draftSortMode,
							sortDirection: draftSortDirection,
							groupKind: draftGroupKind,
							groupDirection: draftGroupDirection,
							tagPrefix: draftTagPrefix,
							flowDirection: draftFlowDirection,
							layout: draftLayout,
							columnWidth: draftColumnWidthEnabled ? draftColumnWidth : undefined,
						});
						if (!savedViewHasProperties(properties)) {
							new Notice("Choose at least one saved-view property.");
							return;
						}
						const name = draftName.trim() || defaultSavedViewName(properties);
						await this.mutate((settings) => ({
							...settings,
							globalViews: [
								...(settings.globalViews ?? []),
								{
									id: crypto.randomUUID(),
									name,
									...properties,
								},
							],
						}));
						this.refreshPage?.();
					});
			});

		const globalViews = this.globalSettingsStore.get().globalViews ?? [];
		if (globalViews.length === 0) {
			containerEl.createEl("p", {
				text: "No global saved views yet.",
				cls: "setting-item-description",
			});
			return;
		}

		for (const view of globalViews) {
			new Setting(containerEl)
				.setName(view.name)
				.setDesc(savedViewPropertyLabels(view).join(" · ") || "No properties")
				.addButton((button) => {
					button
						.setButtonText("Delete")
						.setDestructive()
						.onClick(() => {
							new ConfirmModal(this.app, {
								title: "Delete global saved view?",
								body: `Delete "${view.name}" for every board. Board-local saved views will not be changed.`,
								confirmText: "Delete",
								onConfirm: async () => {
									await this.mutate((settings) => ({
										...settings,
										globalViews: (settings.globalViews ?? []).filter(
											(candidate) => candidate.id !== view.id,
										),
									}));
									this.refreshPage?.();
								},
							}).open();
						});
				});
		}
	}

	private async mutate(updater: (settings: GlobalSettings) => GlobalSettings) {
		this.globalSettingsStore.update(updater);
		await this.onChange();
	}
}

/**
 * The global-settings editor contains a mounted Svelte form and a mutable
 * saved-view collection, so it remains imperative inside the declarative
 * settings-tab page API.
 */
class GlobalSettingsPage extends SettingPage {
	title = "Task List Kanban";

	constructor(private readonly tab: GlobalSettingsTab) {
		super();
	}

	display(): void {
		this.tab.renderPage(this.containerEl, () => this.display());
	}

	hide(): void {
		this.tab.hidePage();
		super.hide();
	}
}

function buildSavedViewProperties(input: {
	query: string;
	sortMode: string;
	sortDirection: SortDirection;
	groupKind: string;
	groupDirection: SortDirection;
	tagPrefix: string;
	flowDirection: string;
	layout?: string;
	columnWidth?: number;
}): SavedViewProperties {
	const properties: SavedViewProperties = {};
	const query = input.query.trim();
	if (query !== "") {
		properties.query = query;
	}
	if (input.sortMode !== "") {
		properties.sort = {
			mode: input.sortMode as ColumnOrderMode,
			property: null,
			direction: input.sortDirection,
		};
	}
	const groupSource = groupSourceFromDraft(input.groupKind, input.tagPrefix);
	if (groupSource) {
		properties.group = {
			source: groupSource,
			direction: input.groupDirection,
		};
	}
	if (isFlowDirection(input.flowDirection)) {
		properties.flowDirection = input.flowDirection;
	}
	if (input.layout === "table" || input.layout === "list") {
		properties.layout = input.layout;
	}
	if (input.columnWidth !== undefined) {
		properties.columnWidth = input.columnWidth;
	}
	return properties;
}

function groupSourceFromDraft(kind: string, tagPrefix: string): GroupSource | undefined {
	if (kind === "none") {
		return { kind: "none" };
	}
	if (kind === "file") {
		return { kind: "file" };
	}
	if (kind === "folder") {
		return { kind: "folder" };
	}
	if (kind === "tag-prefix") {
		return { kind: "tag-prefix", prefix: tagPrefix.trim() };
	}
	return undefined;
}

function mergeChangedBoardDefaults(
	originalDefaults: Partial<SettingValues>,
	originalResolvedSettings: SettingValues,
	newSettings: SettingValues,
): Partial<SettingValues> {
	const nextDefaults: Partial<SettingValues> = {};
	const originalDefaultsRecord = originalDefaults as Record<string, unknown>;
	const originalResolvedRecord = originalResolvedSettings as unknown as Record<string, unknown>;
	const newRecord = pickBoardDefaultSettings(newSettings) as Record<string, unknown>;
	const nextRecord = nextDefaults as Record<string, unknown>;

	for (const key of BOARD_DEFAULT_SETTING_KEYS) {
		const wasExplicit = Object.prototype.hasOwnProperty.call(originalDefaultsRecord, key);
		const changed = JSON.stringify(newRecord[key]) !== JSON.stringify(originalResolvedRecord[key]);
		if (wasExplicit || changed) {
			nextRecord[key] = JSON.parse(JSON.stringify(newRecord[key]));
		}
	}

	return nextDefaults;
}
