import { getNewTaskHeadingError } from "../tasks/task_insertion";
import { TaskColorsEditor } from "./task_colors_editor";
import { taskColorValidationError } from "../board/task_colors";
import { QuickActionEditor } from "./quick_action_editor";
import { quickActionValidationError } from "../tasks/quick_action";
import { App, Modal, Setting, TFile } from "obsidian";
import type { SettingValues } from "./settings_store";
import {
	PropertyDisplayMode,
	defaultSettings,
} from "../settings/settings_store";
import {
	DEFAULT_DONE_STATUS_MARKERS,
	DEFAULT_CANCELLED_STATUS_MARKERS,
	DEFAULT_IGNORED_STATUS_MARKERS,
	validateArchiveStatusMarkers,
	validateDoneStatusMarkers,
	validateCancelledStatusMarkers,
	validateIgnoredStatusMarkers,
	validateStatusMarkerOrder,
} from "../tasks/status_markers";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import {
	getProtectedBoardFolderPath,
	resolveScopeFilter,
	shouldIncludeFilePath,
} from "../tasks/scope";
import { getColumnWriteTags } from "../columns/columns";
import { getColumnValidationError } from "./column_validation";
import { FileSuggest, TagSuggest } from "./suggest";
import {
	DAILY_NOTE_TARGET,
	dailyNoteSourceFrom,
	getDailyNotePathIssue,
	getDailyNoteSource,
	readCoreDailyNoteOptions,
	resolveDailyNotePath,
} from "../tasks/daily_note";
import {
	resolveDateTemplate,
	type PathScopeV2,
} from "../tasks/path_scope";
import { ColumnsSettingsEditor } from "./columns_settings_editor";
import { ScopeSettingsEditor } from "./scope_settings_editor";
import {
	addValidatedTextSetting,
	createStringListEditor,
	normalizeTagInput,
} from "./setting_controls";
import { getSectionDefaultSettingKeys, type SettingsSectionId } from "./setting_descriptors";

interface SettingsModalOptions {
	title?: string;
	mode?: "board" | "globalDefaults";
	layout?: "modal" | "embedded";
	/**
	 * Board mode only: enables inherited-vs-overridden indication with
	 * pin/reset affordances. `overriddenKeys` is the board's sparse override
	 * set at open time; `baseSettings` is what a field falls back to when
	 * its override is shed (builtin defaults ⊕ global defaults).
	 */
	overrideContext?: {
		overriddenKeys: (keyof SettingValues)[];
		baseSettings: SettingValues;
	};
}

/** The override lifecycle decisions a modal session hands back on submit. */
export interface SettingsSubmitOptions {
	updateExistingTaskTagsByColumnId: Record<string, boolean>;
	/** Fields to freeze at their current value even though it matches the default. */
	pinnedSettingKeys: (keyof SettingValues)[];
	/** Fields whose overrides should be shed so they follow the defaults again. */
	clearedSettingKeys: (keyof SettingValues)[];
}

export class SettingsModal extends Modal {
	private taskColorsEditor: TaskColorsEditor | undefined;
	private quickActionEditor: QuickActionEditor | undefined;
	private readonly columnsEditor: ColumnsSettingsEditor;
	private readonly scopeEditor: ScopeSettingsEditor;
	private originalSettingsSnapshot: string;
	private readonly originalPathScopeSnapshot: string;
	private readonly originalSettings: SettingValues;
	private scrollWrapper!: HTMLDivElement;
	private newTaskHeadingErrorEl: HTMLElement | null = null;
	private dailyNotePathMessageEl: HTMLElement | null = null;
	private validationError: string | null = null;
	private saveBtn: HTMLButtonElement | null = null;
	private headerDirtyPill: HTMLElement | null = null;
	private headerValidationPill: HTMLElement | null = null;
	private embeddedSubmitTimer: number | null = null;
	private defaultTaskFileInputEl: HTMLInputElement | null = null;
	private defaultTaskFileErrorEl: HTMLElement | null = null;
	// Override lifecycle state (SPEC 0030 Phase 4): which fields the board
	// overrode at open time, and the pin/reset decisions made this session.
	// Updaters refresh every chip and section-reset button after each change;
	// stale entries (from re-renders) drop out when they report disconnected.
	private readonly initialOverriddenKeys: Set<keyof SettingValues>;
	private readonly pinnedKeys = new Set<keyof SettingValues>();
	private readonly clearedKeys = new Set<keyof SettingValues>();
	private overrideChipUpdaters: Array<() => boolean> = [];

	constructor(
		app: App,
		private settings: SettingValues,
		private readonly onSubmit: (
			newSettings: SettingValues,
			options: SettingsSubmitOptions,
			pathScope?: PathScopeV2,
		) => void | Promise<void>,
		private readonly boardFolderPath: string | null,
		private readonly options: SettingsModalOptions = {},
		initialPathScope?: PathScopeV2,
	) {
		super(app);
		const originalPathScopeSnapshot = JSON.stringify(initialPathScope);
		this.originalSettings = structuredClone(settings);
		this.originalSettingsSnapshot = JSON.stringify(settings);
		this.originalPathScopeSnapshot = originalPathScopeSnapshot;
		this.initialOverriddenKeys = new Set(options.overrideContext?.overriddenKeys ?? []);
		this.scopeEditor = new ScopeSettingsEditor(
			{
				app,
				settings,
				boardFolderPath,
				isGlobalDefaultsMode: () => this.isGlobalDefaultsMode(),
				onScopeChanged: () => {
					this.validateDefaultTaskFile();
					this.validateSettings();
					this.updateDirtyBanner();
				},
				onExcludePathsChanged: () => {
					this.validateDefaultTaskFile();
					this.updateDirtyBanner();
				},
				decorateOverrideChip: (containerEl, keys) => this.createOverrideChip(containerEl, keys),
			},
			initialPathScope,
		);
		this.columnsEditor = new ColumnsSettingsEditor({
			app,
			settings,
			originalColumns: this.originalSettings.columns,
			boardFolderPath,
			isGlobalDefaultsMode: () => this.isGlobalDefaultsMode(),
			getScopeFilter: () => this.getScopeFilter(),
			onChanged: () => this.touchSettings(),
			decorateOverrideChip: (containerEl, keys) => this.createOverrideChip(containerEl, keys),
		});
	}

	private isGlobalDefaultsMode(): boolean {
		return this.options.mode === "globalDefaults";
	}

	private isEmbedded(): boolean {
		return this.options.layout === "embedded";
	}

	mountInline(containerEl: HTMLElement): () => void {
		this.contentEl = containerEl;
		this.onOpen();
		return () => this.onClose();
	}

	private isDirty(): boolean {
		return (
			JSON.stringify(this.settings) !== this.originalSettingsSnapshot ||
			JSON.stringify(this.scopeEditor.getPathScope()) !== this.originalPathScopeSnapshot ||
			this.pinnedKeys.size > 0 ||
			this.clearedKeys.size > 0
		);
	}

	private overrideTrackingEnabled(): boolean {
		return !this.isGlobalDefaultsMode() && !!this.options.overrideContext;
	}

	private baseSettingsRecord(): Record<string, unknown> {
		return (this.options.overrideContext?.baseSettings ??
			defaultSettings) as unknown as Record<string, unknown>;
	}

	/**
	 * Whether a field would be persisted as an override if the modal were
	 * saved now: it was an override at open time (and not reset since), it
	 * was pinned this session, or its value was edited away from the
	 * original resolved value.
	 */
	private isEffectivelyOverridden(key: keyof SettingValues): boolean {
		const settingsRecord = this.settings as unknown as Record<string, unknown>;
		if (this.clearedKeys.has(key)) {
			// Editing a field after resetting it re-overrides it.
			return (
				JSON.stringify(settingsRecord[key]) !==
				JSON.stringify(this.baseSettingsRecord()[key])
			);
		}
		if (this.initialOverriddenKeys.has(key) || this.pinnedKeys.has(key)) {
			return true;
		}
		const originalRecord = this.originalSettings as unknown as Record<string, unknown>;
		return JSON.stringify(settingsRecord[key]) !== JSON.stringify(originalRecord[key]);
	}

	/** Sheds the fields' overrides: restores base values and marks them cleared. */
	private resetOverrideKeys(keys: readonly (keyof SettingValues)[]) {
		const settingsRecord = this.settings as unknown as Record<string, unknown>;
		const baseRecord = this.baseSettingsRecord();
		let valuesChanged = false;
		for (const key of keys) {
			if (!this.isEffectivelyOverridden(key)) {
				continue;
			}
			if (this.pinnedKeys.delete(key) && !this.initialOverriddenKeys.has(key)) {
				// A pin from this session froze the value at the base; undoing
				// the pin is the whole reset.
				continue;
			}
			if (
				JSON.stringify(settingsRecord[key]) !== JSON.stringify(baseRecord[key])
			) {
				settingsRecord[key] = structuredClone(baseRecord[key]);
				valuesChanged = true;
			}
			this.clearedKeys.add(key);
		}
		if (valuesChanged) {
			this.rerender();
		}
		this.touchSettings();
	}

	/**
	 * Pins fields at their current values. On a field that was reset earlier
	 * this session, this instead undoes the reset (restores the original
	 * override value).
	 */
	private pinOverrideKeys(keys: readonly (keyof SettingValues)[]) {
		const settingsRecord = this.settings as unknown as Record<string, unknown>;
		const originalRecord = this.originalSettings as unknown as Record<string, unknown>;
		let valuesChanged = false;
		for (const key of keys) {
			if (this.clearedKeys.delete(key)) {
				if (
					this.initialOverriddenKeys.has(key) &&
					JSON.stringify(settingsRecord[key]) !== JSON.stringify(originalRecord[key])
				) {
					settingsRecord[key] = structuredClone(originalRecord[key]);
					valuesChanged = true;
				}
			} else {
				this.pinnedKeys.add(key);
			}
		}
		if (valuesChanged) {
			this.rerender();
		}
		this.touchSettings();
	}

	/** The pin/reset decisions to hand to onSubmit, reconciled with edits. */
	private overrideLifecycleOptions(): Pick<
		SettingsSubmitOptions,
		"pinnedSettingKeys" | "clearedSettingKeys"
	> {
		if (!this.overrideTrackingEnabled()) {
			return { pinnedSettingKeys: [], clearedSettingKeys: [] };
		}
		const settingsRecord = this.settings as unknown as Record<string, unknown>;
		const baseRecord = this.baseSettingsRecord();
		// A reset followed by fresh edits is an override again, not a clear.
		const clearedSettingKeys = [...this.clearedKeys].filter(
			(key) =>
				JSON.stringify(settingsRecord[key]) === JSON.stringify(baseRecord[key]),
		);
		const clearedSet = new Set(clearedSettingKeys);
		const pinnedSettingKeys = [...this.pinnedKeys].filter((key) => !clearedSet.has(key));
		return { pinnedSettingKeys, clearedSettingKeys };
	}

	/**
	 * The inherited/overridden chip shown beside a setting. One chip can
	 * cover several fields (e.g. a bookend column's name and visibility);
	 * clicking toggles between resetting to the inherited values and
	 * pinning the current ones.
	 */
	private createOverrideChip(
		containerEl: HTMLElement,
		keys: readonly (keyof SettingValues)[],
	) {
		if (!this.overrideTrackingEnabled()) {
			return;
		}
		const chip = containerEl.createEl("button", { cls: "settings-override-chip" });
		chip.type = "button";
		const update = () => {
			if (!chip.isConnected) {
				return false;
			}
			const overridden = keys.some((key) => this.isEffectivelyOverridden(key));
			// The overridden state reads as its action so it is discoverable;
			// the inherited state stays a status label (clicking pins).
			chip.setText(overridden ? "Reset to defaults" : "Inherited");
			chip.toggleClass("is-overridden", overridden);
			chip.setAttribute(
				"aria-label",
				overridden
					? "This board overrides the default. Click to reset to the inherited value."
					: "Following the default. Click to pin the current value to this board.",
			);
			chip.title = chip.getAttribute("aria-label") ?? "";
			return true;
		};
		update();
		this.overrideChipUpdaters.push(update);
		chip.addEventListener("click", () => {
			const overridden = keys.some((key) => this.isEffectivelyOverridden(key));
			if (overridden) {
				this.resetOverrideKeys(keys);
			} else {
				this.pinOverrideKeys(keys);
			}
		});
	}

	/** Rebuilds the whole modal body (used when a reset changes field values). */
	private rerender() {
		this.taskColorsEditor?.destroy();
		this.quickActionEditor?.destroy();
		this.columnsEditor.destroy();
		const scrollTop = this.scrollWrapper?.scrollTop ?? 0;
		this.overrideChipUpdaters = [];
		this.contentEl.empty();
		this.onOpen();
		this.scrollWrapper.scrollTop = scrollTop;
	}

	private validateSettings() {
		const columnError = getColumnValidationError(this.settings.columns ?? [], {
			doneStatusMarkers: this.settings.doneStatusMarkers ?? DEFAULT_DONE_STATUS_MARKERS,
			ignoredStatusMarkers: this.settings.ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS,
			cancelledStatusMarkers: this.settings.cancelledStatusMarkers ?? DEFAULT_CANCELLED_STATUS_MARKERS,
			replaceArchiveTagWithStatus: this.settings.replaceArchiveTagWithStatus ?? false,
			archiveStatusMarkers: this.settings.archiveStatusMarkers ?? "",
			statusMarkerOrder: this.settings.statusMarkerOrder ?? "",
			propertySchema: this.settings.propertySchema ?? PropertySchemaOption.None,
			originalColumns: this.originalSettings.columns,
		});
		const pathScopeError = this.scopeEditor.updateValidationError();
		const headingError = getNewTaskHeadingError(this.settings.newTaskHeading ?? "");
		this.newTaskHeadingErrorEl?.setText(headingError ?? "");
		const dailyNotePathIssue = getDailyNotePathIssue(this.settings.dailyNotePath ?? "");
		const dailyNotePathError = dailyNotePathIssue?.level === "error" ? dailyNotePathIssue.message : null;
		if (this.dailyNotePathMessageEl) {
			this.dailyNotePathMessageEl.setText(dailyNotePathIssue?.message ?? "");
			this.dailyNotePathMessageEl.toggleClass("is-warning", dailyNotePathIssue?.level === "warning");
		}
		this.validationError = columnError ?? pathScopeError ?? headingError ?? dailyNotePathError ?? taskColorValidationError(this.settings.taskColors) ?? quickActionValidationError(this.settings.quickAction);
		this.updateValidationBanner();
	}

	private touchSettings() {
		this.validateSettings();
		this.updateDirtyBanner();
	}

	private flushEmbeddedSubmit() {
		if (!this.isEmbedded() || this.validationError) {
			return;
		}
		void this.onSubmit(this.settings, {
			updateExistingTaskTagsByColumnId: this.columnsEditor.getUpdateExistingTaskTagsByColumnId(),
			...this.overrideLifecycleOptions(),
		}, this.scopeEditor.getPathScope());
	}

	private scheduleEmbeddedSubmit() {
		if (this.embeddedSubmitTimer) {
			window.clearTimeout(this.embeddedSubmitTimer);
			this.embeddedSubmitTimer = null;
		}
		if (!this.isEmbedded() || this.validationError) {
			return;
		}
		this.embeddedSubmitTimer = window.setTimeout(() => {
			this.embeddedSubmitTimer = null;
			this.flushEmbeddedSubmit();
		}, 150);
	}

	private updateValidationBanner() {
		if (this.headerValidationPill) {
			this.headerValidationPill.setText(this.validationError ?? "");
			this.headerValidationPill.toggleClass("is-visible", !!this.validationError);
			this.headerValidationPill.title = this.validationError ?? "";
		}
		if (this.saveBtn) this.saveBtn.disabled = !!this.validationError;
	}

	private updateDirtyBanner() {
		if (this.headerDirtyPill) {
			const isDirty = this.isDirty();
			this.headerDirtyPill.setText(isDirty ? "Unsaved changes" : "");
			this.headerDirtyPill.toggleClass("is-visible", isDirty);
		}
		this.overrideChipUpdaters = this.overrideChipUpdaters.filter((update) => update());
		this.scheduleEmbeddedSubmit();
	}

	onOpen() {
		this.scopeEditor.resetDomRefs();
		if (this.isEmbedded()) {
			this.contentEl.addClass("task-list-kanban-settings-inline");
		} else {
			// Set up flex layout — need classes on both modalEl and contentEl
			// so contentEl fills the modal and our inner flex layout works
			this.modalEl.addClass("task-list-kanban-settings-modal-container");
			this.contentEl.addClass("task-list-kanban-settings-modal");
		}

		this.scrollWrapper = this.contentEl.createDiv({ cls: "settings-scroll-wrapper" });
		const header = this.scrollWrapper.createDiv({ cls: "settings-header" });
		header.createEl(this.isEmbedded() ? "h2" : "h1", { text: this.options.title ?? "Settings" });
		const headerStatus = header.createDiv({ cls: "settings-header-status" });
		this.headerValidationPill = headerStatus.createDiv({ cls: "settings-status-pill settings-status-pill-validation" });
		this.headerDirtyPill = headerStatus.createDiv({ cls: "settings-status-pill settings-status-pill-dirty" });

		const settingsBody = this.scrollWrapper.createDiv({
			cls: this.isEmbedded() ? "settings-body settings-body-inline" : "settings-body",
		});
		const settingsNav = this.isEmbedded() ? null : settingsBody.createDiv({ cls: "settings-nav" });
		const settingsContent = settingsBody.createDiv({ cls: "settings-content" });
		const createSection = (
			id: SettingsSectionId,
			title: string,
			description: string,
		): HTMLDivElement => {
			const resetKeys = getSectionDefaultSettingKeys(id);
			const section = settingsContent.createDiv({
				cls: "settings-section",
				attr: { id: `settings-${id}` },
			});
			if (settingsNav) {
				const navButton = settingsNav.createEl("button", { text: title });
				navButton.type = "button";
				navButton.addEventListener("click", () => {
					section.scrollIntoView({ behavior: "smooth", block: "start" });
				});
			}

			const sectionHeader = section.createDiv({ cls: "settings-section-header" });
			const headerRow = sectionHeader.createDiv({ cls: "settings-section-header-row" });
			headerRow.createEl("h2", { text: title });
			if (resetKeys.length > 0 && this.overrideTrackingEnabled()) {
				const resetButton = headerRow.createEl("button", {
					text: "Reset to defaults",
					cls: "settings-override-chip settings-section-reset",
				});
				resetButton.type = "button";
				resetButton.title =
					"Reset this section's settings to the inherited defaults. Board-only settings are not changed.";
				resetButton.addEventListener("click", () => this.resetOverrideKeys(resetKeys));
				const update = () => {
					if (!resetButton.isConnected) {
						return false;
					}
					resetButton.disabled = !resetKeys.some((key) =>
						this.isEffectivelyOverridden(key),
					);
					return true;
				};
				update();
				this.overrideChipUpdaters.push(update);
			}
			sectionHeader.createEl("p", { text: description, cls: "setting-item-description" });
			return section.createDiv({ cls: "settings-section-body" });
		};

		// Section reset keys are derived from `SETTING_DESCRIPTORS` so only
		// globally-inheritable (Tier 1) fields participate in section resets.
		const columnsSection = createSection(
			"columns",
			"Columns",
			"Board columns, column labels, matching rules, and color accents.",
		);
		const taskPropertiesSection = createSection(
			"task-properties",
			"Task properties",
			"Property parsing, card property display, note tags, and nested task behavior.",
		);
		const taskColorsSection = createSection(
			"task-colors",
			"Task colors",
			"Choose which task detail sets each card's accent color.",
		);
		const newTasksSection = createSection(
			"new-tasks",
			"New tasks",
			"Choose where new tasks are inserted in every destination file.",
		);
		const scopeSection = createSection(
			"scope",
			"Scope",
			"Choose where the board looks for tasks, then subtract paths it should ignore.",
		);
		const displaySection = createSection(
			"display",
			"Display",
			"Section collapse, card metadata, filepath, and tag display behavior.",
		);
		const statusMarkersSection = createSection(
			"status-markers",
			"Status markers",
			"Task status markers and status-specific board behavior.",
		);
		const quickActionSection = createSection(
			"quick-action",
			"Quick action",
			"Apply preset dates, status, priority, tags, or text to a task in one step (for example, to snooze or triage). Shown on cards once any field is set.",
		);

		this.columnsEditor.mount(columnsSection);
		this.validateSettings();
		void this.columnsEditor.refreshAvailableTags();

		this.renderTaskPropertiesSection(taskPropertiesSection);
		this.taskColorsEditor?.destroy();
		this.taskColorsEditor = new TaskColorsEditor(
			this.app, taskColorsSection.createDiv(), this.settings,
			() => this.touchSettings(),
			nameEl => this.createOverrideChip(nameEl, ["taskColors"]),
		);
		this.renderNewTasksSection(newTasksSection);
		this.scopeEditor.render(scopeSection);
		this.renderDisplaySection(displaySection);
		this.renderStatusMarkersSection(statusMarkersSection);
		this.quickActionEditor?.destroy();
		this.quickActionEditor = new QuickActionEditor(
			this.app,
			quickActionSection.createDiv(),
			this.settings,
			() => this.touchSettings(),
			(nameEl) => this.createOverrideChip(nameEl, ["quickAction"]),
		);
		this.validateSettings();

		if (!this.isEmbedded()) {
			this.renderButtonBar();
		}

		// Apply validation state to save button now that it exists
		if (this.validationError && this.saveBtn) {
			this.saveBtn.disabled = true;
		}
	}

	/**
	 * Shows a Default task file problem. A `note` is informational (e.g. the
	 * daily note will be created on first add) and doesn't mark the field.
	 */
	private setDefaultTaskFileError(message: string, level: "error" | "note" = "error") {
		if (!this.defaultTaskFileInputEl) return;
		this.defaultTaskFileErrorEl?.setCssStyles({
			color: level === "note" ? "var(--text-muted)" : "var(--text-error)",
		});
		if (message && level === "note") {
			this.defaultTaskFileInputEl.setCssStyles({ outline: "", outlineOffset: "" });
			this.defaultTaskFileInputEl.title = "";
			this.defaultTaskFileErrorEl?.setText(message);
			this.defaultTaskFileErrorEl?.setCssStyles({ visibility: "visible" });
		} else if (message) {
			this.defaultTaskFileInputEl.setCssStyles({
				outline: "2px solid var(--text-error)",
				outlineOffset: "-1px",
			});
			this.defaultTaskFileInputEl.title = message;
			if (this.defaultTaskFileErrorEl) {
				this.defaultTaskFileErrorEl.setText(message);
				this.defaultTaskFileErrorEl.setCssStyles({ visibility: "visible" });
			}
		} else {
			this.defaultTaskFileInputEl.setCssStyles({ outline: "", outlineOffset: "" });
			this.defaultTaskFileInputEl.title = "";
			if (this.defaultTaskFileErrorEl) {
				this.defaultTaskFileErrorEl.setText("");
				this.defaultTaskFileErrorEl.setCssStyles({ visibility: "hidden" });
			}
		}
	}

	/** Re-checked from the scope controls too: scope decides file validity. */
	private validateDefaultTaskFile() {
		if (this.isGlobalDefaultsMode()) {
			this.setDefaultTaskFileError("");
			return;
		}
		const rawValue = this.settings.defaultTaskFile ?? "";
		if (!rawValue) {
			this.setDefaultTaskFileError("");
			return;
		}
		if (rawValue === DAILY_NOTE_TARGET) {
			this.validateDailyNoteDefault();
			return;
		}
		const value = resolveDateTemplate(rawValue);
		if (!value) {
			this.setDefaultTaskFileError("Invalid vault-relative path template");
			return;
		}
		const abstractFile =
			this.app.vault.getAbstractFileByPath(value);
		if (!(abstractFile instanceof TFile)) {
			this.setDefaultTaskFileError("File not found");
			return;
		}
		const scopeError = this.getDefaultTaskFileScopeError(value);
		this.setDefaultTaskFileError(scopeError ?? "");
	}

	private validateDailyNoteDefault() {
		const source = getDailyNoteSource(this.app, this.settings.dailyNotePath ?? "");
		const path = resolveDailyNotePath(source);
		if (!path) {
			this.setDefaultTaskFileError(
				source.kind === "unconfigured"
					? "Set a Daily note path or turn on the Daily notes core plugin"
					: "Invalid Daily note path",
			);
			return;
		}
		const scopeError = this.getDefaultTaskFileScopeError(path);
		if (scopeError) {
			this.setDefaultTaskFileError(`${scopeError} (${path})`);
			return;
		}
		if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) {
			this.setDefaultTaskFileError("Today's note doesn't exist yet; it will be created on first add.", "note");
			return;
		}
		this.setDefaultTaskFileError("");
	}

	private getDefaultTaskFileScopeError(path: string): string | null {
		const scopeFilter = this.getScopeFilter();
		const scopeBoardFolder = getProtectedBoardFolderPath(
			this.settings.scope,
			this.boardFolderPath,
		);
		if (shouldIncludeFilePath(path, scopeFilter, this.settings.excludePaths ?? [], scopeBoardFolder)) {
			return null;
		}
		const excludePaths = this.settings.excludePaths ?? [];
		const isExcludedByPath = excludePaths.length > 0 &&
			shouldIncludeFilePath(path, scopeFilter) &&
			!shouldIncludeFilePath(path, scopeFilter, excludePaths, scopeBoardFolder);
		return isExcludedByPath
			? "File is excluded from the board's scope"
			: "File is outside the board's folder scope";
	}

	private renderTaskPropertiesSection(container: HTMLDivElement) {
		new Setting(container)
			.setName("Property schema")
			.setDesc("Which format to use for extracting task properties.")
			.addDropdown((dropdown) => {
				dropdown
					.addOption(PropertySchemaOption.None, "None")
					.addOption(PropertySchemaOption.TasksPlugin, "Tasks plugin")
					.addOption(PropertySchemaOption.Dataview, "Dataview")
					.setValue(this.settings.propertySchema ?? PropertySchemaOption.None)
					.onChange((value) => {
						this.settings.propertySchema = value as PropertySchemaOption;
						this.taskColorsEditor?.refresh();
						this.quickActionEditor?.refresh();
						this.updateDirtyBanner();
					});
			})
			.then((setting) => this.createOverrideChip(setting.nameEl, ["propertySchema"]));

		new Setting(container)
			.setName("Show properties")
			.setDesc(
				"How parsed property values are displayed below task text. \"pretty\" shows formatted values; \"Debug (JSON)\" shows the raw parsed data."
			)
			.addDropdown((dropdown) => {
				dropdown
					.addOption(PropertyDisplayMode.None, "None")
					.addOption(PropertyDisplayMode.Pretty, "Pretty")
					.addOption(PropertyDisplayMode.Debug, "Debug (JSON)")
					.setValue(this.settings.propertyDisplay ?? PropertyDisplayMode.None)
					.onChange((value) => {
						this.settings.propertyDisplay = value as PropertyDisplayMode;
						this.updateDirtyBanner();
					});
			})
			.then((setting) => this.createOverrideChip(setting.nameEl, ["propertyDisplay"]));

		new Setting(container)
			.setName("Treat nested tasks as subtasks")
			.setDesc("Display nested task rows inside their root task card instead of as separate cards.")
			.addToggle((toggle) => {
				toggle
					.setValue(this.settings.treatNestedTasksAsSubtasks ?? false)
					.onChange((value) => {
						this.settings.treatNestedTasksAsSubtasks = value;
						this.updateDirtyBanner();
					});
			})
			.then((setting) =>
				this.createOverrideChip(setting.nameEl, ["treatNestedTasksAsSubtasks"]),
			);

		new Setting(container)
			.setName("Apply note tags to tasks")
			.setDesc(
				"Treat tags in a note's tags property as if they were on every task in that note. Add -#tag to a task to cancel one note tag. Moving a card writes -#tag instead of editing the note."
			)
			.addToggle((toggle) => {
				toggle.setValue(this.settings.inheritNoteTags ?? false);
				toggle.onChange((value) => {
					this.settings.inheritNoteTags = value;
					this.updateDirtyBanner();
					void this.columnsEditor.refreshAvailableTags();
				});
			})
			.then((setting) => this.createOverrideChip(setting.nameEl, ["inheritNoteTags"]));
	}

	private renderNewTasksSection(container: HTMLDivElement) {
		if (!this.isGlobalDefaultsMode()) {
			// Switching to Today's daily note and back restores the typed path.
			let specificFile = this.settings.defaultTaskFile === DAILY_NOTE_TARGET
				? ""
				: this.settings.defaultTaskFile ?? "";
			const defaultTaskFileSetting = new Setting(container)
				.setName("Default task file")
				.setDesc(
					"New tasks from 'Add new' will be created here by default: a specific file (vault-relative path, e.g., 'folder/tasks.md') or today's daily note. Leave the path empty to always show the full file picker."
				)
				.addDropdown((dropdown) => {
					dropdown
						.addOption("file", "Specific file")
						.addOption("dailyNote", "Today's daily note")
						.setValue(this.settings.defaultTaskFile === DAILY_NOTE_TARGET ? "dailyNote" : "file")
						.onChange((value) => {
							this.settings.defaultTaskFile = value === "dailyNote" ? DAILY_NOTE_TARGET : specificFile;
							this.defaultTaskFileInputEl?.toggle(value !== "dailyNote");
							this.validateDefaultTaskFile();
							this.updateDirtyBanner();
						});
				})
				.addText((text) => {
					this.defaultTaskFileInputEl = text.inputEl;
					text.setPlaceholder("e.g., notes/tasks.md");
					text.setValue(specificFile);
					text.inputEl.toggle(this.settings.defaultTaskFile !== DAILY_NOTE_TARGET);
					text.onChange((value) => {
						specificFile = value;
						this.settings.defaultTaskFile = value;
						this.validateDefaultTaskFile();
						this.updateDirtyBanner();
					});
					new FileSuggest(this.app, text.inputEl);
				});
			defaultTaskFileSetting.controlEl.setCssStyles({
				flexDirection: "column",
				alignItems: "flex-end",
			});
			const errorEl = defaultTaskFileSetting.controlEl.createDiv({
				cls: "setting-error-message",
			});
			errorEl.setCssStyles({
				color: "var(--text-error)",
				fontSize: "var(--font-smallest)",
				fontStyle: "italic",
				marginTop: "4px",
				minHeight: "1.2em",
				visibility: "hidden",
			});
			this.defaultTaskFileErrorEl = errorEl;
			this.validateDefaultTaskFile();
		}
		const dailyNotePathSetting = new Setting(container)
			.setName("Daily note path")
			.addText((text) => {
				text.setPlaceholder("E.g., daily/{{YYYY-MM-DD}}.md");
				text.setValue(this.settings.dailyNotePath ?? "");
				text.onChange((value) => {
					this.settings.dailyNotePath = value;
					text.inputEl.toggleAttribute(
						"aria-invalid",
						getDailyNotePathIssue(value)?.level === "error",
					);
					this.validateDefaultTaskFile();
					this.touchSettings();
				});
			});
		dailyNotePathSetting.descEl.appendText(
			"Path to today's daily note. Leave blank to use Obsidian's Daily notes settings ",
		);
		dailyNotePathSetting.descEl.appendText(this.describeCoreDailyNotes());
		this.dailyNotePathMessageEl = dailyNotePathSetting.descEl.createDiv({ cls: "setting-error-message" });
		this.dailyNotePathMessageEl.addClass("daily-note-path-message");
		this.dailyNotePathMessageEl.setAttribute("aria-live", "polite");
		this.createOverrideChip(dailyNotePathSetting.nameEl, ["dailyNotePath"]);
		const headingSetting = new Setting(container)
			.setName("Heading")
			.setDesc("Optional heading text, without # marks. Leave blank to use the whole file.")
			.addText((text) => {
				text.setValue(this.settings.newTaskHeading ?? "");
				text.setPlaceholder("E.g., tasks");
				text.onChange((value) => {
					this.settings.newTaskHeading = getNewTaskHeadingError(value) ? value : value.trim();
					text.inputEl.toggleAttribute("aria-invalid", !!getNewTaskHeadingError(value));
					this.touchSettings();
				});
			});
		this.newTaskHeadingErrorEl = headingSetting.descEl.createDiv({ cls: "setting-error-message" });
		this.newTaskHeadingErrorEl.addClass("new-task-heading-error");
		this.newTaskHeadingErrorEl.setAttribute("aria-live", "polite");
		this.createOverrideChip(headingSetting.nameEl, ["newTaskHeading"]);
		new Setting(container)
			.setName("Insert at top")
			.setDesc("When off, insert at the bottom. Applies to the heading's section, or the whole file if heading is blank. If the heading is missing, create it at the selected end of the file.")
			.addToggle((toggle) => {
				toggle.setValue(this.settings.newTaskPosition === "top")
					.onChange((value) => {
						this.settings.newTaskPosition = value ? "top" : "bottom";
						this.touchSettings();
					});
			})
			.then((setting) => this.createOverrideChip(setting.nameEl, ["newTaskPosition"]));
	}

	/** The parenthetical after the Daily note path description. */
	private describeCoreDailyNotes(): string {
		const core = dailyNoteSourceFrom("", readCoreDailyNoteOptions(this.app));
		return core.kind === "core"
			? `(currently: ${core.pattern}).`
			: "(the Daily notes core plugin is off).";
	}

	private renderDisplaySection(displaySection: HTMLDivElement) {
		new Setting(displaySection)
			.setName("Collapse empty sections")
			.setDesc("Fold empty columns and groups. When using the list layout, also fold empty sections within each group or column. Expand a header to add tasks.")
			.addToggle((toggle) => {
				toggle.setValue(this.settings.collapseEmptySections ?? false);
				toggle.onChange((value) => {
					this.settings.collapseEmptySections = value;
					this.touchSettings();
				});
			})
			.then((setting) => this.createOverrideChip(setting.nameEl, ["collapseEmptySections"]));

		const excludedTagsContainer = displaySection.createDiv({ cls: "settings-subsection" });

		new Setting(excludedTagsContainer)
			.setName("Hidden tags")
			.setDesc(
				"Tags to hide from display on task cards. The tasks themselves will still appear on the board."
			)
			.then((setting) => this.createOverrideChip(setting.nameEl, ["excludedTags"]));

		const excludedTagsInputContainer = excludedTagsContainer.createDiv({
			cls: "settings-list-indent",
		});
		const hiddenTagsEditor = createStringListEditor(this.app, excludedTagsInputContainer, {
			placeholder: "e.g., status",
			normalize: normalizeTagInput,
			getItems: () => this.settings.excludedTags ?? [],
			setItems: (items) => {
				this.settings.excludedTags = items;
			},
			createSuggest: (inputEl, commit) => {
				new TagSuggest(this.app, inputEl, commit);
			},
			onChanged: () => this.updateDirtyBanner(),
			removeStyle: "text",
			monospaceLabels: true,
		});

		const excludeColumnTagsBtn = hiddenTagsEditor.addRowEl.createEl("button", {
			text: "Exclude column tags",
		});
		excludeColumnTagsBtn.title = "Automatically add all configured column placement tags to the exclusion list";
		excludeColumnTagsBtn.addEventListener("click", () => {
			const currentExcluded = new Set(this.settings.excludedTags ?? []);
			for (const col of this.settings.columns ?? []) {
				const tags = getColumnWriteTags(col);
				for (const tag of tags) {
					currentExcluded.add(tag);
				}
			}
			this.settings.excludedTags = Array.from(currentExcluded);
			hiddenTagsEditor.refresh();
			this.updateDirtyBanner();
		});

		const excludedTaskTagsContainer = displaySection.createDiv({ cls: "settings-subsection" });

		new Setting(excludedTaskTagsContainer)
			.setName("Excluded task tags")
			.setDesc(
				"Tasks containing these tags will be completely excluded from the board."
			)
			.then((setting) => this.createOverrideChip(setting.nameEl, ["excludedTaskTags"]));

		const excludedTaskTagsInputContainer = excludedTaskTagsContainer.createDiv({
			cls: "settings-list-indent",
		});
		createStringListEditor(this.app, excludedTaskTagsInputContainer, {
			placeholder: "e.g., archived",
			normalize: normalizeTagInput,
			getItems: () => this.settings.excludedTaskTags ?? [],
			setItems: (items) => {
				this.settings.excludedTaskTags = items;
			},
			createSuggest: (inputEl, commit) => {
				new TagSuggest(this.app, inputEl, commit);
			},
			onChanged: () => this.updateDirtyBanner(),
			removeStyle: "text",
			monospaceLabels: true,
		});

		new Setting(displaySection)
			.setName("Show filepath")
			.setDesc("Show the filepath on each task in kanban?")
			.addToggle((toggle) => {
				toggle.setValue(this.settings.showFilepath ?? true);
				toggle.onChange((value) => {
					this.settings.showFilepath = value;
					this.updateDirtyBanner();
				});
			})
			.then((setting) => this.createOverrideChip(setting.nameEl, ["showFilepath"]));

		new Setting(displaySection)
			.setName("Consolidate tags")
			.setDesc(
				"Consolidate the tags on each task in kanban into the footer?"
			)
			.addToggle((toggle) => {
				toggle.setValue(this.settings.consolidateTags ?? false);
				toggle.onChange((value) => {
					this.settings.consolidateTags = value;
					this.updateDirtyBanner();
				});
			})
			.then((setting) => this.createOverrideChip(setting.nameEl, ["consolidateTags"]));
	}

	private renderStatusMarkersSection(statusMarkersSection: HTMLDivElement) {
		const addValidatedStatusSetting = (
			options: Omit<Parameters<typeof addValidatedTextSetting>[1], "onCommit" | "decorateOverrideChip">,
		) => addValidatedTextSetting(statusMarkersSection, {
			...options,
			onCommit: () => this.touchSettings(),
			decorateOverrideChip: (containerEl, keys) => this.createOverrideChip(containerEl, keys),
		});

		addValidatedStatusSetting({
			name: "Status marker order",
			overrideKey: "statusMarkerOrder",
			desc: "Ascending order for status grouping and status sorting. Unchecked tasks come first unless this order includes a literal space. Unspecified markers appear afterward alphabetically, followed by done markers.",
			value: this.settings.statusMarkerOrder ?? "",
			validTitle: "Valid status marker order",
			validate: validateStatusMarkerOrder,
			onValid: (value) => {
				this.settings.statusMarkerOrder = value;
			},
		});

		const archiveSetting = new Setting(statusMarkersSection)
			.setName("Replace #archived with status")
			.setDesc("Use archive status markers instead of the #archived tag. The first marker is written when archiving.");
		let archiveMarkersInput: HTMLInputElement | null = null;
		archiveSetting
			.addToggle((toggle) => {
				toggle.setValue(this.settings.replaceArchiveTagWithStatus ?? false);
				toggle.onChange((value) => {
					this.settings.replaceArchiveTagWithStatus = value;
					if (archiveMarkersInput) {
						archiveMarkersInput.style.display = value ? "" : "none";
						archiveMarkersInput.toggleAttribute("aria-hidden", !value);
					}
					this.touchSettings();
				});
			});
		archiveSetting.addText((text) => {
			text.setPlaceholder("Archive markers");
			text.setValue(this.settings.archiveStatusMarkers ?? "");
			archiveMarkersInput = text.inputEl;
			const enabled = this.settings.replaceArchiveTagWithStatus ?? false;
			text.inputEl.style.display = enabled ? "" : "none";
			text.inputEl.toggleAttribute("aria-hidden", !enabled);
			text.onChange((value) => {
				const errors = validateArchiveStatusMarkers(value);
				if (errors.length > 0) {
					text.inputEl.setCssStyles({ borderColor: "var(--text-error)" });
					text.inputEl.title = `Invalid: ${errors.join(", ")}`;
					return;
				}
				text.inputEl.setCssStyles({ borderColor: "" });
				text.inputEl.title = "Valid archive status markers";
				this.settings.archiveStatusMarkers = value;
				this.touchSettings();
			});
		});
		this.createOverrideChip(archiveSetting.nameEl, ["replaceArchiveTagWithStatus", "archiveStatusMarkers"]);

		addValidatedStatusSetting({
			name: "Done status markers",
			overrideKey: "doneStatusMarkers",
			desc: "Characters that mark a task as done (e.g., 'xX' for [x] and [X]). Each character should be a single Unicode character without spaces.",
			value: this.settings.doneStatusMarkers ?? DEFAULT_DONE_STATUS_MARKERS,
			validTitle: "Valid done status markers",
			validate: validateDoneStatusMarkers,
			onValid: (value) => {
				this.settings.doneStatusMarkers = value;
			},
		});

		addValidatedStatusSetting({
			name: "Cancelled status markers",
			overrideKey: "cancelledStatusMarkers",
			desc: "Characters that mark a task as cancelled (e.g., '-' for [-]). Each character should be a single Unicode character without spaces.",
			value: this.settings.cancelledStatusMarkers ?? DEFAULT_CANCELLED_STATUS_MARKERS,
			validTitle: "Valid cancelled status markers",
			validate: validateCancelledStatusMarkers,
			onValid: (value) => {
				this.settings.cancelledStatusMarkers = value;
			},
		});

		addValidatedStatusSetting({
			name: "Ignored status markers",
			overrideKey: "ignoredStatusMarkers",
			desc: "Characters that mark tasks to be completely ignored by the kanban (e.g., '-' for [-] cancelled tasks). Leave empty to process all task-like strings. Each character should be a single Unicode character without spaces.",
			value: this.settings.ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS,
			validTitle: "Valid ignored status markers",
			validate: validateIgnoredStatusMarkers,
			onValid: (value) => {
				this.settings.ignoredStatusMarkers = value;
			},
		});
	}

	private renderButtonBar() {
		// Button bar (after scroll wrapper, still inside contentEl)
		const buttonBar = this.contentEl.createDiv({ cls: "settings-button-bar" });

		const cancelBtn = buttonBar.createEl("button", { text: "Cancel" });
		cancelBtn.addEventListener("click", () => {
			this.close();
		});

		this.saveBtn = buttonBar.createEl("button", { text: "Save", cls: "mod-cta" });
		this.saveBtn.addEventListener("click", () => void (async () => {
			if (this.saveBtn) {
				this.saveBtn.disabled = true;
			}
			try {
				await this.onSubmit(this.settings, {
					updateExistingTaskTagsByColumnId: this.columnsEditor.getUpdateExistingTaskTagsByColumnId(),
					...this.overrideLifecycleOptions(),
				}, this.scopeEditor.getPathScope());
				this.close();
			} finally {
				if (this.saveBtn) {
					this.saveBtn.disabled = false;
				}
			}
		})());
	}

	onClose() {
		if (this.embeddedSubmitTimer) {
			window.clearTimeout(this.embeddedSubmitTimer);
			this.embeddedSubmitTimer = null;
			this.flushEmbeddedSubmit();
		}
		this.taskColorsEditor?.destroy();
		this.quickActionEditor?.destroy();
		this.columnsEditor.destroy();
		this.contentEl.empty();
	}

	private getScopeFilter(): string[] | null {
		return resolveScopeFilter(
			this.settings.scope,
			this.settings.scopeFolders,
			this.boardFolderPath,
			this.scopeEditor.getPathScope(),
		);
	}
}
