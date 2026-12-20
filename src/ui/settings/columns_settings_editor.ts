import { formatHeading, parseHeadingSelector } from "../../parsing/headings";
import { HeadingSuggest } from "./suggest";
import { Setting, setIcon, TFile, type App } from "obsidian";
import { mount, unmount } from "svelte";
import { z } from "zod";
import { ConfirmModal } from "./confirm_modal";
import CompactTagSelect from "../components/select/compact_tag_select.svelte";
import {
	defaultSettings,
	VisibilityOption,
	type SettingValues,
} from "./settings_store";
import { DEFAULT_IGNORED_STATUS_MARKERS } from "../tasks/status_markers";
import { PropertySchemaOption } from "../../parsing/properties/property_schema";
import { TASKS_PRIORITY_OPTIONS } from "../../parsing/properties/tasks_schema";
import { getProtectedBoardFolderPath, shouldIncludeFilePath } from "../tasks/scope";
import { EMPTY_NOTE_TAGS, getNoteTagsFromContents } from "src/parsing/tags/note_tags";
import { effectiveTaskLineFacts, taskVisibility } from "../tasks/task_reading";
import { parseTaskForest } from "../tasks/task_tree";
import type { ColumnDefinition } from "../columns/columns";
import {
	columnRuleSignature,
	createColumnId,
	DATE_COLUMN_PRESETS,
	DATE_COLUMN_PROPERTIES,
	formatDateColumnDescription,
	formatDateColumnPropertyLabel,
	formatDateColumnSummary,
	getColumnDateProperty,
	getColumnDateRule,
	getColumnFile,
	getColumnPrioritySchema,
	getDateColumnConditionKind,
	getPriorityColumnLabel,
	getStatusColumnLabel,
	isDateColumnProperty,
	MAX_DATE_COLUMN_OFFSET_DAYS,
	normalizeColumnFile,
	usesDateMatching,
	usesFileMatching,
	usesPriorityMatching,
	usesStatusMatching,
	usesTagMatching,
	type ColumnDateConditionKind,
	type ColumnDateRule,
} from "../columns/definitions";
import { MarkdownFileSuggest } from "./suggest";
import { moveColumnRelativeTo, type DropPosition } from "./column_reorder";
import { taskColorHex } from "../board/task_colors";
import {
	createHexColorField,
	createListDragReorderController,
	getKnownStatusMarkers,
	type OverrideChipDecorator,
} from "./setting_controls";

const VisibilityOptionSchema = z.enum(VisibilityOption);

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export interface ColumnsSettingsEditorHost {
	readonly app: App;
	readonly settings: SettingValues;
	readonly originalColumns: readonly ColumnDefinition[];
	readonly boardFolderPath: string | null;
	isGlobalDefaultsMode(): boolean;
	getScopeFilter(): string[] | null;
	onChanged(): void;
	decorateOverrideChip: OverrideChipDecorator;
}

/**
 * Interactive editor for board columns, bookend rows (Uncategorized / Done),
 * drag-and-drop column reordering, color/match popovers, and re-tag options.
 */
export class ColumnsSettingsEditor {
	private containerEl: HTMLDivElement | null = null;
	private availableColumnTags: string[] = [];
	private mountedColumnControls: Array<() => void> = [];
	private readonly updateExistingTaskTagsByColumnId = new Map<string, boolean>();
	private activeColumnPopover: { columnId: string; kind: "color" | "match" } | null = null;
	private focusTagEditorColumnId: string | null = null;
	private readonly columnDrag = createListDragReorderController<string>({
		getContainer: () => this.containerEl,
		rowSelector: ".column-editor-row",
		getPayload: (columnId) => columnId,
		dropTargetClass: "is-drop-target",
		onDrop: (draggedColumnId, targetColumnId, position) => {
			this.reorderColumns(draggedColumnId, targetColumnId, position);
		},
	});

	constructor(private readonly host: ColumnsSettingsEditorHost) {}

	mount(containerEl: HTMLDivElement): void {
		this.containerEl = containerEl;
		this.render();
	}

	destroy(): void {
		this.columnDrag.clear();
		for (const cleanup of this.mountedColumnControls) {
			cleanup();
		}
		this.mountedColumnControls = [];
		this.containerEl = null;
	}

	getUpdateExistingTaskTagsByColumnId(): Record<string, boolean> {
		return Object.fromEntries(this.updateExistingTaskTagsByColumnId);
	}

	async refreshAvailableTags(): Promise<void> {
		const { app, settings, boardFolderPath } = this.host;
		const files = app.vault.getMarkdownFiles().filter((file) =>
			shouldIncludeFilePath(
				file.path,
				this.host.getScopeFilter(),
				settings.excludePaths ?? [],
				boardFolderPath,
			),
		);
		const tags = new Set<string>();
		const ignoredStatusMarkers = settings.ignoredStatusMarkers ?? DEFAULT_IGNORED_STATUS_MARKERS;
		const replaceArchiveTagWithStatus = settings.replaceArchiveTagWithStatus ?? false;
		const archiveStatusMarkers = settings.archiveStatusMarkers ?? "";

		const emptyExcludedTags = new Set<string>();
		for (const file of files) {
			const contents = await app.vault.cachedRead(file);
			const noteTags = settings.inheritNoteTags ? getNoteTagsFromContents(contents) : EMPTY_NOTE_TAGS;
			const forest = parseTaskForest(contents, file.path);
			const visibilitySettings = {
				ignoredStatusMarkers,
				replaceArchiveTagWithStatus,
				archiveStatusMarkers,
				noteTags,
			};
			for (const node of forest.tasks) {
				if (taskVisibility(node, visibilitySettings, emptyExcludedTags) !== "visible") continue;
				for (const tag of effectiveTaskLineFacts(node, noteTags).tags) {
					if (tag === "archived") continue;
					tags.add(tag);
				}
			}
		}

		const nextTags = [...tags].sort((a, b) => a.localeCompare(b));
		if (JSON.stringify(nextTags) === JSON.stringify(this.availableColumnTags)) {
			return;
		}

		this.availableColumnTags = nextTags;
		if (this.containerEl) {
			this.render();
		}
	}

	private get settings(): SettingValues {
		return this.host.settings;
	}

	private getOriginalColumn(columnId: string): ColumnDefinition | undefined {
		return this.host.originalColumns.find((column) => column.id === columnId);
	}

	private shouldShowRetagOption(column: ColumnDefinition): boolean {
		if (this.host.isGlobalDefaultsMode()) return false;
		const originalColumn = this.getOriginalColumn(column.id);
		if (!originalColumn) return false;
		if (usesFileMatching(originalColumn) || usesFileMatching(column)) return false;
		if (usesDateMatching(originalColumn) || usesDateMatching(column)) return false;
		return columnRuleSignature(originalColumn) !== columnRuleSignature(column);
	}

	private shouldUpdateExistingTaskTags(columnId: string): boolean {
		return this.updateExistingTaskTagsByColumnId.get(columnId) ?? true;
	}

	private getActivePrioritySchema(): PropertySchemaOption.TasksPlugin | PropertySchemaOption.Dataview | undefined {
		return this.settings.propertySchema === PropertySchemaOption.TasksPlugin || this.settings.propertySchema === PropertySchemaOption.Dataview
			? this.settings.propertySchema
			: undefined;
	}

	private canSelectPriorityMode(column: ColumnDefinition): boolean {
		return !!this.getActivePrioritySchema() || usesPriorityMatching(column);
	}

	private canEditPriorityValue(column: ColumnDefinition): boolean {
		return usesPriorityMatching(column) && getColumnPrioritySchema(column) === this.getActivePrioritySchema();
	}

	private canSelectDateMode(column: ColumnDefinition): boolean {
		return !!this.getActivePrioritySchema() || usesDateMatching(column);
	}

	private canEditDateRule(column: ColumnDefinition): boolean {
		return usesDateMatching(column) && !!this.getActivePrioritySchema();
	}

	private confirmRemoveColumn(column: ColumnDefinition) {
		new ConfirmModal(this.host.app, {
			title: "Remove column?",
			body: `Remove "${column.label || "Untitled column"}" from this board's settings?`,
			note: "This change is not saved until you save the settings modal.",
			confirmText: "Remove",
			onConfirm: () => {
				this.settings.columns = this.settings.columns.filter((candidate) => candidate.id !== column.id);
				this.updateExistingTaskTagsByColumnId.delete(column.id);
				if (this.activeColumnPopover?.columnId === column.id) {
					this.activeColumnPopover = null;
				}
				this.render();
				this.host.onChanged();
			},
		}).open();
	}

	private addColumn() {
		const usedIds = new Set(this.settings.columns.map((column) => column.id));
		this.settings.columns = [
			...this.settings.columns,
			{
				id: createColumnId("New Column", usedIds),
				label: "New Column",
				matchMode: "name",
				matchTags: [],
			},
		];
		this.render();
		this.host.onChanged();
	}

	private reorderColumns(draggedColumnId: string, targetColumnId: string, position: DropPosition) {
		const reordered = moveColumnRelativeTo(this.settings.columns, draggedColumnId, targetColumnId, position);
		if (reordered === this.settings.columns) {
			return;
		}

		this.settings.columns = reordered;
		this.render();
		this.host.onChanged();
	}

	render(): void {
		if (!this.containerEl) {
			return;
		}

		for (const cleanup of this.mountedColumnControls) {
			cleanup();
		}
		this.mountedColumnControls = [];
		this.containerEl.empty();

		const section = this.containerEl.createDiv({ cls: "column-editor-section" });
		const sectionIntro = section.createDiv({ cls: "column-editor-intro" });
		const introText = sectionIntro.createDiv({ cls: "column-editor-intro-text" });
		introText.createEl("p", {
			text: "Rename, reorder, and map board columns. Use the color and match controls to edit each column's rules.",
			cls: "setting-item-description",
		});

		const rows = section.createDiv({ cls: "column-editor-list" });
		this.renderBookendRow(rows, {
			title: "Uncategorized",
			label: this.settings.uncategorizedColumnName ?? "",
			placeholder: "Uncategorized",
			overrideKeys: ["uncategorizedColumnName", "uncategorizedVisibility"],
			visibility: this.settings.uncategorizedVisibility ?? VisibilityOption.Auto,
			onLabelChange: (value) => {
				this.settings.uncategorizedColumnName = value;
				this.host.onChanged();
			},
			onVisibilityChange: (value) => {
				const validatedValue = VisibilityOptionSchema.safeParse(value);
				this.settings.uncategorizedVisibility = validatedValue.success
					? validatedValue.data
					: defaultSettings.uncategorizedVisibility;
				this.host.onChanged();
			},
		});

		for (const column of this.settings.columns) {
			this.renderCustomColumnRow(rows, column);
		}

		this.renderBookendRow(rows, {
			title: "Done",
			label: this.settings.doneColumnName ?? "",
			placeholder: "Done",
			overrideKeys: ["doneColumnName", "doneVisibility"],
			visibility: this.settings.doneVisibility ?? VisibilityOption.AlwaysShow,
			onLabelChange: (value) => {
				this.settings.doneColumnName = value;
				this.host.onChanged();
			},
			onVisibilityChange: (value) => {
				const validatedValue = VisibilityOptionSchema.safeParse(value);
				this.settings.doneVisibility = validatedValue.success
					? validatedValue.data
					: defaultSettings.doneVisibility;
				this.host.onChanged();
			},
		});

		const controls = section.createDiv({ cls: "column-editor-controls" });
		const addButton = controls.createEl("button", { text: "Add column" });
		addButton.addEventListener("click", () => this.addColumn());

		new Setting(section)
			.setName("Keep column metadata when completing")
			.setDesc("Keep column tags when completing or archiving, and matching text when archiving. Completing always preserves matching text, priority, and dates. Status-based columns cannot be kept.")
			.addToggle((toggle) => {
				toggle.setValue(this.settings.keepColumnTagOnCompletion ?? false);
				toggle.onChange((value) => {
					this.settings.keepColumnTagOnCompletion = value;
					this.host.onChanged();
				});
			})
			.then((setting) => this.host.decorateOverrideChip(setting.nameEl, ["keepColumnTagOnCompletion"]));

		if (this.focusTagEditorColumnId) {
			const targetColumnId = this.focusTagEditorColumnId;
			this.focusTagEditorColumnId = null;
			window.requestAnimationFrame(() => {
				const targetInput = section.querySelector<HTMLInputElement>(
					`[data-column-id="${targetColumnId}"] .column-editor-field-tag input`,
				);
				targetInput?.focus();
				targetInput?.click();
			});
		}
	}

	private renderBookendRow(
		container: HTMLDivElement,
		options: {
			title: string;
			label: string;
			placeholder: string;
			overrideKeys: readonly (keyof SettingValues)[];
			visibility: VisibilityOption;
			onLabelChange: (value: string) => void;
			onVisibilityChange: (value: string) => void;
		},
	) {
		const row = container.createDiv({ cls: "column-editor-row is-bookend" });
		row.createDiv({ cls: "column-editor-handle-spacer" });

		const content = row.createDiv({ cls: "column-editor-row-content" });
		const fields = content.createDiv({ cls: "column-editor-summary" });

		const labelField = fields.createDiv({ cls: "column-editor-field column-editor-field-label" });
		const labelInput = labelField.createEl("input", {
			type: "text",
			value: options.label,
			placeholder: options.placeholder,
		});
		labelInput.addClass("setting-input");
		labelInput.setAttribute("aria-label", `${options.title} column label`);
		labelInput.addEventListener("input", () => {
			options.onLabelChange(labelInput.value);
		});

		const visibilityField = fields.createDiv({ cls: "column-editor-field column-editor-field-visibility" });
		const visibilitySelect = visibilityField.createEl("select");
		visibilitySelect.addClass("dropdown");
		visibilitySelect.setAttribute("aria-label", `${options.title} visibility`);
		visibilitySelect.createEl("option", {
			value: VisibilityOption.AlwaysShow,
			text: "Always show",
		});
		visibilitySelect.createEl("option", {
			value: VisibilityOption.Auto,
			text: "Hide when empty",
		});
		visibilitySelect.createEl("option", {
			value: VisibilityOption.NeverShow,
			text: "Never show",
		});
		visibilitySelect.value = options.visibility;
		visibilitySelect.addEventListener("change", () => {
			options.onVisibilityChange(visibilitySelect.value);
		});

		this.host.decorateOverrideChip(fields, options.overrideKeys);
	}

	private getColumnMatchSummary(column: ColumnDefinition): string {
		if (usesDateMatching(column)) {
			const prop = getColumnDateProperty(column);
			const rule = getColumnDateRule(column);
			return prop && rule ? formatDateColumnSummary(prop, rule) : "Needs date rule";
		}
		if (usesFileMatching(column)) {
			const file = getColumnFile(column);
			return file ? `${file.split("/").pop() ?? file}${column.matchHeading ? ` → ${formatHeading(column.matchHeading)}` : ""}` : "Needs file";
		}
		if (column.matchMode === "text") return "Matches title text";
		if (usesStatusMatching(column)) {
			return column.matchStatus ? `Status: ${getStatusColumnLabel(column.matchStatus)}` : "Needs status";
		}
		if (usesPriorityMatching(column)) {
			return column.matchPriority ? `Priority: ${getPriorityColumnLabel(column.matchPriority)}` : "Needs priority";
		}
		if (!usesTagMatching(column)) {
			return "Matches name";
		}
		const tags = column.matchTags ?? [];
		if (tags.length === 0) {
			return "Needs tags";
		}
		if (tags.length === 1) {
			return `#${tags[0]}`;
		}
		return `${tags.length} required tags`;
	}

	private getStatusMarkerOptions(): Array<{ value: string; label: string }> {
		return [...getKnownStatusMarkers(this.settings)].map((value) => ({
			value,
			label: value === " " ? "Unchecked" : value,
		}));
	}

	private mountColumnPopoverDismiss(popover: HTMLElement, trigger: HTMLElement) {
		const ownerDocument = popover.ownerDocument;
		const closePopover = () => {
			this.activeColumnPopover = null;
			this.render();
		};
		const handleDocumentClick = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (popover.contains(target) || trigger.contains(target)) return;
			// Suggestions from AbstractInputSuggest mount directly on document.body.
			const element = target.nodeType === Node.ELEMENT_NODE ? (target as Element) : target.parentElement;
			if (element?.closest(".suggestion-container")) return;
			closePopover();
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			closePopover();
		};
		const timeoutId = window.setTimeout(() => {
			ownerDocument.addEventListener("click", handleDocumentClick);
			ownerDocument.addEventListener("keydown", handleKeyDown);
		});
		this.mountedColumnControls.push(() => {
			window.clearTimeout(timeoutId);
			ownerDocument.removeEventListener("click", handleDocumentClick);
			ownerDocument.removeEventListener("keydown", handleKeyDown);
		});
	}

	private renderCustomColumnRow(container: HTMLDivElement, column: ColumnDefinition) {
		const activePopover = this.activeColumnPopover?.columnId === column.id
			? this.activeColumnPopover.kind
			: null;
		const row = container.createDiv({
			cls: "column-editor-row",
		});
		row.dataset.columnId = column.id;
		const dragHandle = row.createEl("button", {
			text: "⋮⋮",
			cls: "column-editor-handle clickable-icon",
		});
		dragHandle.setAttribute("aria-label", `Reorder ${column.label} column`);
		this.columnDrag.wire(row, dragHandle, column.id);

		const content = row.createDiv({ cls: "column-editor-row-content" });
		const summary = content.createDiv({ cls: "column-editor-summary" });

		const labelField = summary.createDiv({ cls: "column-editor-field column-editor-field-label" });
		const labelInput = labelField.createEl("input", { type: "text", value: column.label });
		labelInput.addClass("setting-input");
		labelInput.setAttribute("aria-label", "Column label");

		const openPopover = (kind: "color" | "match") => {
			this.activeColumnPopover =
				activePopover === kind ? null : { columnId: column.id, kind };
			this.render();
		};
		const colorAnchor = summary.createDiv({ cls: "column-editor-popover-anchor column-editor-color-anchor" });
		const colorSummary = colorAnchor.createEl("button", {
			cls: "column-editor-color-swatch column-editor-summary-swatch",
		});
		colorSummary.type = "button";
		colorSummary.setAttribute("aria-haspopup", "dialog");
		colorSummary.setAttribute("aria-expanded", activePopover === "color" ? "true" : "false");
		colorSummary.setAttribute("aria-label", `Edit color for ${column.label || "column"}`);
		colorSummary.addEventListener("click", () => openPopover("color"));

		const matchAnchor = summary.createDiv({ cls: "column-editor-popover-anchor column-editor-match-anchor" });
		const matchSummary = matchAnchor.createEl("button", {
			cls: "column-editor-pill column-editor-summary-button",
		});
		matchSummary.type = "button";
		matchSummary.setText(this.getColumnMatchSummary(column));
		if (usesFileMatching(column) && column.matchFile) {
			matchSummary.title = column.matchHeading ? `${column.matchFile} → ${formatHeading(column.matchHeading)}` : column.matchFile;
		} else if (usesDateMatching(column)) {
			const prop = getColumnDateProperty(column);
			const rule = getColumnDateRule(column);
			if (prop && rule) {
				matchSummary.title = formatDateColumnDescription(prop, rule);
			}
		}
		matchSummary.setAttribute("aria-haspopup", "dialog");
		matchSummary.setAttribute("aria-expanded", activePopover === "match" ? "true" : "false");
		matchSummary.setAttribute("aria-label", `Edit match settings for ${column.label || "column"}`);
		matchSummary.addEventListener("click", () => openPopover("match"));

		const updateSummarySwatch = () => {
			const hexColor = taskColorHex(column.color);
			colorSummary.toggleClass("has-color", !!hexColor);
			colorSummary.style.setProperty("--column-editor-swatch-color", hexColor ?? "transparent");
			colorSummary.title = hexColor ?? "No color";
		};
		if (activePopover === "color") {
			this.renderColumnColorPopover(column, colorAnchor, colorSummary, updateSummarySwatch);
		}
		updateSummarySwatch();

		const updateRenameOption = this.renderColumnRenameOption(column, content);
		if (activePopover === "match") {
			this.renderColumnMatchPopover(column, matchAnchor, matchSummary, updateRenameOption);
		}

		labelInput.addEventListener("input", () => {
			column.label = labelInput.value;
			updateRenameOption();
			this.host.onChanged();
		});

		const removeRail = row.createDiv({ cls: "column-editor-remove-rail" });
		const removeButton = removeRail.createEl("button", { cls: "clickable-icon" });
		removeButton.type = "button";
		setIcon(removeButton, "x");
		removeButton.setAttribute("aria-label", `Remove ${column.label} column`);
		removeButton.addEventListener("click", () => {
			this.confirmRemoveColumn(column);
		});
	}

	private renderColumnColorPopover(
		column: ColumnDefinition,
		anchor: HTMLDivElement,
		summaryButton: HTMLButtonElement,
		refreshSummarySwatch: () => void,
	) {
		const popover = anchor.createDiv({
			cls: "column-editor-popover column-editor-color-popover",
			attr: { role: "dialog", "aria-label": `${column.label || "Column"} color settings` },
		});
		popover.addEventListener("click", (event) => event.stopPropagation());
		const colorField = popover.createDiv({ cls: "column-editor-popover-field column-editor-field-color" });
		colorField.createDiv({ cls: "column-editor-inline-label", text: "Color" });
		createHexColorField(colorField, {
			value: column.color,
			pickLabel: `Pick color for ${column.label}`,
			inputLabel: `${column.label} color`,
			placeholder: "#RRGGBB",
			onChange: (value) => {
				column.color = value.trim() || undefined;
				this.host.onChanged();
			},
			onRefresh: refreshSummarySwatch,
		});
		this.mountColumnPopoverDismiss(popover, summaryButton);
	}

	/** Keep the task-update choice visible beside the column being edited. */
	private renderColumnRenameOption(column: ColumnDefinition, container: HTMLDivElement): () => void {
		const renameOption = container.createDiv({ cls: "column-editor-rename-option" });
		renameOption.addEventListener("click", (event) => event.stopPropagation());
		const renameCheckbox = renameOption.createEl("input", { type: "checkbox" });
		const renameCheckboxId = `column-editor-update-${column.id}`;
		renameCheckbox.id = renameCheckboxId;
		const renameLabel = renameOption.createEl("label", {
			text: "Update existing tasks",
		});
		renameLabel.htmlFor = renameCheckboxId;
		const updateRenameOption = () => {
			const show = this.shouldShowRetagOption(column);
			renameOption.style.display = show ? "flex" : "none";
			renameCheckbox.checked = this.shouldUpdateExistingTaskTags(column.id);
			renameCheckbox.setAttribute("aria-label", `Update existing tasks for ${column.label || "column"}`);
		};
		updateRenameOption();
		renameCheckbox.addEventListener("change", () => {
			this.updateExistingTaskTagsByColumnId.set(column.id, renameCheckbox.checked);
			this.host.onChanged();
		});
		return updateRenameOption;
	}

	/** Match-rule controls refresh the same task-update choice as title edits. */
	private renderColumnMatchPopover(
		column: ColumnDefinition,
		anchor: HTMLDivElement,
		summaryButton: HTMLButtonElement,
		updateRenameOption: () => void,
	): void {
		const matchPopover = anchor.createDiv({
			cls: "column-editor-popover column-editor-match-popover",
			attr: { role: "dialog", "aria-label": `${column.label || "Column"} match settings` },
		});
		matchPopover.addEventListener("click", (event) => event.stopPropagation());

		const matchModeField = matchPopover.createDiv({ cls: "column-editor-popover-field column-editor-field-match" });
		matchModeField.createDiv({ cls: "column-editor-inline-label", text: "Match by" });
		const matchModeSelect = matchModeField.createEl("select");
		matchModeSelect.addClass("dropdown");
		matchModeSelect.createEl("option", {
			value: "name",
			text: "Name",
		});
		matchModeSelect.createEl("option", {
			value: "tags",
			text: "Tags",
		});
		matchModeSelect.createEl("option", {
			value: "status",
			text: "Status marker",
		});
		if (this.canSelectPriorityMode(column)) {
			matchModeSelect.createEl("option", {
				value: "priority",
				text: "Priority",
			});
		}
		if (this.canSelectDateMode(column)) {
			matchModeSelect.createEl("option", {
				value: "date",
				text: "Date",
			});
		}
		matchModeSelect.createEl("option", { value: "text", text: "Text" });
		matchModeSelect.createEl("option", { value: "file", text: "File" });
		matchModeSelect.value = column.matchMode;
		matchModeSelect.addEventListener("change", () => {
			const activePrioritySchema = this.getActivePrioritySchema();
			column.matchMode =
				matchModeSelect.value === "tags" ||
				matchModeSelect.value === "text" ||
				matchModeSelect.value === "file" ||
				matchModeSelect.value === "status" ||
				(matchModeSelect.value === "priority" && activePrioritySchema) ||
				(matchModeSelect.value === "date" && activePrioritySchema)
					? matchModeSelect.value
					: "name";
			if (column.matchMode === "name" || column.matchMode === "text") {
				column.matchTags = [];
				column.matchStatus = undefined;
				column.matchPriority = undefined;
				column.matchPropertySchema = undefined;
				column.matchFile = undefined;
				column.matchDateProperty = undefined;
				column.matchDateRule = undefined;
			} else if (column.matchMode === "file") {
				column.matchTags = [];
				column.matchStatus = undefined;
				column.matchPriority = undefined;
				column.matchPropertySchema = undefined;
				column.matchFile = column.matchFile ?? "";
				column.matchDateProperty = undefined;
				column.matchDateRule = undefined;
			} else if (column.matchMode === "status") {
				column.matchTags = [];
				column.matchStatus = column.matchStatus ?? " ";
				column.matchPriority = undefined;
				column.matchPropertySchema = undefined;
				column.matchFile = undefined;
				column.matchDateProperty = undefined;
				column.matchDateRule = undefined;
			} else if (column.matchMode === "priority") {
				column.matchTags = [];
				column.matchStatus = undefined;
				column.matchPriority = column.matchPriority ?? "medium";
				column.matchPropertySchema = activePrioritySchema;
				column.matchFile = undefined;
				column.matchDateProperty = undefined;
				column.matchDateRule = undefined;
			} else if (column.matchMode === "date") {
				column.matchTags = [];
				column.matchStatus = undefined;
				column.matchPriority = undefined;
				column.matchPropertySchema = undefined;
				column.matchFile = undefined;
				column.matchDateProperty = column.matchDateProperty ?? "due";
				column.matchDateRule = column.matchDateRule ?? { minDays: 0, maxDays: 0 };
			} else {
				column.matchStatus = undefined;
				column.matchPriority = undefined;
				column.matchPropertySchema = undefined;
				column.matchFile = undefined;
				column.matchDateProperty = undefined;
				column.matchDateRule = undefined;
				this.focusTagEditorColumnId = column.id;
			}
			this.activeColumnPopover = { columnId: column.id, kind: "match" };
			this.render();
			this.host.onChanged();
		});

		if (column.matchMode === "text") {
			matchPopover.createDiv({
				cls: "setting-item-description",
				text: "Uses the column title as literal text, e.g. @office or [[Project A]]. Matches whole tokens with exact case, not tags.",
			});
		}

		if (usesFileMatching(column)) {
			const fileField = matchPopover.createDiv({ cls: "column-editor-popover-field column-editor-field-file" });
			fileField.createDiv({ cls: "column-editor-inline-label", text: "File" });
			const fileInput = fileField.createEl("input", {
				type: "text",
				value: column.matchFile ?? "",
				placeholder: "e.g., Projects/Inbox.md",
			});
			fileInput.addClass("setting-input");
			fileInput.setAttribute("aria-label", `${column.label || "Column"} file path`);
			new MarkdownFileSuggest(this.host.app, fileInput);

			const headerField = matchPopover.createDiv({ cls: "column-editor-popover-field column-editor-field-file" });
			headerField.createDiv({ cls: "column-editor-inline-label", text: "Header (optional)" });
			const headerInput = headerField.createEl("input", { type: "text", value: column.matchHeading ? formatHeading(column.matchHeading) : "", placeholder: "Whole file, or e.g. ## Doing" });
			headerInput.addClass("setting-input");
			headerInput.setAttribute("aria-label", `${column.label || "Column"} header destination`);
			new HeadingSuggest(this.host.app, headerInput, () => column.matchFile ?? "");
			headerInput.addEventListener("input", () => {
				column.matchHeading = headerInput.value.trim() ? parseHeadingSelector(headerInput.value) : undefined;
				headerInput.setCustomValidity(column.matchHeading === null ? "Enter an exact heading such as ## Doing." : "");
				summaryButton.setText(this.getColumnMatchSummary(column));
				summaryButton.title = column.matchHeading ? `${column.matchFile ?? ""} → ${formatHeading(column.matchHeading)}` : column.matchFile ?? "";
				updateRenameOption(); this.host.onChanged();
			});
			const fileNoticeEl = matchPopover.createDiv({ cls: "column-editor-file-notice" });
			const updateFileNotice = () => {
				const normalized = normalizeColumnFile(column.matchFile);
				if (!normalized || this.host.isGlobalDefaultsMode()) {
					fileNoticeEl.setText("");
					fileNoticeEl.toggleClass("is-visible", false);
					return;
				}
				const scopeBoardFolder = getProtectedBoardFolderPath(
					this.settings.scope,
					this.host.boardFolderPath,
				);
				const inScope = shouldIncludeFilePath(
					normalized,
					this.host.getScopeFilter(),
					this.settings.excludePaths ?? [],
					scopeBoardFolder,
				);
				const exists = this.host.app.vault.getAbstractFileByPath(normalized) instanceof TFile;
				const notice = !exists
					? "File not found in vault."
					: !inScope
					? "File is outside this board's scope."
					: "";
				fileNoticeEl.setText(notice);
				fileNoticeEl.toggleClass("is-visible", !!notice);
			};
			updateFileNotice();

			fileInput.addEventListener("input", () => {
				column.matchFile = fileInput.value;
				summaryButton.setText(this.getColumnMatchSummary(column));
				summaryButton.title = column.matchFile ?? "";
				updateFileNotice();
				updateRenameOption();
				this.host.onChanged();
			});
			fileInput.addEventListener("blur", () => {
				const normalized = normalizeColumnFile(column.matchFile);
				if (normalized && normalized !== column.matchFile) {
					column.matchFile = normalized;
					fileInput.value = normalized;
					summaryButton.setText(this.getColumnMatchSummary(column));
					summaryButton.title = normalized;
					this.host.onChanged();
				}
			});

			matchPopover.createDiv({
				cls: "setting-item-description",
				text: "Leave Header blank to match the whole file, or specify an exact heading and level to match only its section. Moving or adding creates a missing heading in this file. Put section columns before whole-file columns. Renames are not followed.",
			});
		}

		if (usesTagMatching(column)) {
			const tagsField = matchPopover.createDiv({ cls: "column-editor-popover-field column-editor-field-tag" });
			tagsField.createDiv({ cls: "column-editor-inline-label", text: "Tags" });
			const tagPicker = tagsField.createDiv({ cls: "column-editor-tag-select-host" });
			const tagSelect = mount(CompactTagSelect, {
				target: tagPicker,
				props: {
					items: this.availableColumnTags,
					value: [...column.matchTags],
					maxSelected: 0,
					placeholder: "",
					ariaLabel: `${column.label} match tags`,
				},
				events: {
					change: (event: CustomEvent<string[]>) => {
						const detail = event.detail;
						if (!isStringArray(detail)) {
							return;
						}
						column.matchTags = detail;
						updateRenameOption();
						this.host.onChanged();
					},
				},
			});
			this.mountedColumnControls.push(() => {
				void unmount(tagSelect);
			});
		}

		if (usesStatusMatching(column)) {
			const statusField = matchPopover.createDiv({ cls: "column-editor-popover-field column-editor-field-status" });
			statusField.createDiv({ cls: "column-editor-inline-label", text: "Status" });
			const statusSelect = statusField.createEl("select");
			statusSelect.addClass("dropdown");
			statusSelect.setAttribute("aria-label", `${column.label} known status marker`);
			const markerOptions = this.getStatusMarkerOptions();
			for (const option of markerOptions) {
				statusSelect.createEl("option", {
					value: option.value,
					text: option.label,
				});
			}
			statusSelect.createEl("option", {
				value: "custom",
				text: "Custom",
			});

			const customStatusInput = statusField.createEl("input", {
				type: "text",
				value: column.matchStatus && column.matchStatus !== " " ? column.matchStatus : "",
				placeholder: "e.g., /",
			});
			customStatusInput.addClass("setting-input");
			customStatusInput.setAttribute("aria-label", `${column.label} custom status marker`);
			customStatusInput.title = "Enter one status marker, such as / or !";

			const setStatusControlValues = () => {
				const status = column.matchStatus ?? " ";
				statusSelect.value = markerOptions.some((option) => option.value === status) ? status : "custom";
				customStatusInput.value = status === " " ? "" : status;
				customStatusInput.toggleClass("is-visible", statusSelect.value === "custom");
			};
			setStatusControlValues();
			statusSelect.addEventListener("change", () => {
				if (statusSelect.value !== "custom") {
					column.matchStatus = statusSelect.value;
					setStatusControlValues();
				} else if (!column.matchStatus || column.matchStatus === " ") {
					column.matchStatus = "";
					customStatusInput.value = "";
					customStatusInput.focus();
				}
				customStatusInput.toggleClass("is-visible", statusSelect.value === "custom");
				updateRenameOption();
				this.host.onChanged();
			});
			customStatusInput.addEventListener("input", () => {
				column.matchStatus = customStatusInput.value;
				statusSelect.value = markerOptions.some((option) => option.value === column.matchStatus)
					? column.matchStatus
					: "custom";
				customStatusInput.toggleClass("is-visible", statusSelect.value === "custom");
				updateRenameOption();
				this.host.onChanged();
			});
		}

		if (usesPriorityMatching(column)) {
			const priorityField = matchPopover.createDiv({ cls: "column-editor-popover-field column-editor-field-priority" });
			priorityField.createDiv({ cls: "column-editor-inline-label", text: "Priority" });
			if (this.canEditPriorityValue(column)) {
				if (getColumnPrioritySchema(column) === PropertySchemaOption.Dataview) {
					const priorityInput = priorityField.createEl("input", {
						type: "text",
						value: column.matchPriority ?? "",
						placeholder: "high",
					});
					priorityInput.addClass("column-editor-inline-input");
					priorityInput.setAttribute("aria-label", `${column.label} priority`);
					priorityInput.addEventListener("input", () => {
						column.matchPriority = priorityInput.value;
						column.matchPropertySchema = PropertySchemaOption.Dataview;
						updateRenameOption();
						this.host.onChanged();
					});
				} else {
					const prioritySelect = priorityField.createEl("select");
					prioritySelect.addClass("dropdown");
					prioritySelect.setAttribute("aria-label", `${column.label} priority`);
					for (const option of TASKS_PRIORITY_OPTIONS) {
						prioritySelect.createEl("option", {
							value: option.value,
							text: `${option.label} ${option.emoji}`,
						});
					}
					prioritySelect.value = column.matchPriority ?? "medium";
					prioritySelect.addEventListener("change", () => {
						column.matchPriority = prioritySelect.value;
						column.matchPropertySchema = PropertySchemaOption.TasksPlugin;
						updateRenameOption();
						this.host.onChanged();
					});
				}
			} else {
				const schemaLabel = getColumnPrioritySchema(column) === PropertySchemaOption.Dataview
					? "Dataview"
					: "Tasks Plugin";
				priorityField.createDiv({
					cls: "setting-item-description",
					text: `${schemaLabel}: ${getPriorityColumnLabel(column.matchPriority)}. Switch Property schema to ${schemaLabel} to edit this value.`,
				});
			}
		}
		if (usesDateMatching(column)) {
			this.renderDateMatchControls(column, matchPopover, summaryButton);
		}
		this.mountColumnPopoverDismiss(matchPopover, summaryButton);
	}

	private renderDateMatchControls(
		column: ColumnDefinition,
		matchPopover: HTMLDivElement,
		summaryButton: HTMLButtonElement,
	): void {
		if (!this.canEditDateRule(column)) {
			const prop = getColumnDateProperty(column);
			const rule = getColumnDateRule(column);
			const currentLabel = prop && rule ? `${formatDateColumnSummary(prop, rule)}. ` : "";
			matchPopover.createDiv({
				cls: "setting-item-description",
				text: `${currentLabel}Switch Property schema to Tasks plugin or Dataview to edit or activate this date column.`,
			});
			return;
		}

		const propertyField = matchPopover.createDiv({
			cls: "column-editor-popover-field column-editor-field-date-property",
		});
		propertyField.createDiv({ cls: "column-editor-inline-label", text: "Date field" });
		const propertySelect = propertyField.createEl("select");
		propertySelect.addClass("dropdown");
		propertySelect.setAttribute("aria-label", `${column.label || "Column"} date property`);
		for (const property of DATE_COLUMN_PROPERTIES) {
			propertySelect.createEl("option", {
				value: property,
				text: formatDateColumnPropertyLabel(property),
			});
		}
		propertySelect.value = column.matchDateProperty ?? "due";

		const presetsRow = matchPopover.createDiv({ cls: "column-editor-date-presets" });
		const presetButtons: Array<{ rule: ColumnDateRule; button: HTMLButtonElement }> = [];
		for (const preset of DATE_COLUMN_PRESETS) {
			const btn = presetsRow.createEl("button", {
				text: preset.label,
				cls: "column-editor-date-preset",
			});
			btn.type = "button";
			btn.addEventListener("click", () => {
				column.matchDateRule = { ...preset.rule };
				this.activeColumnPopover = { columnId: column.id, kind: "match" };
				this.render();
				this.host.onChanged();
			});
			presetButtons.push({ rule: preset.rule, button: btn });
		}

		const conditionKind = getDateColumnConditionKind(column.matchDateRule);
		const conditionField = matchPopover.createDiv({
			cls: "column-editor-popover-field column-editor-field-date-condition",
		});
		conditionField.createDiv({ cls: "column-editor-inline-label", text: "When" });
		const conditionSelect = conditionField.createEl("select");
		conditionSelect.addClass("dropdown");
		conditionSelect.setAttribute("aria-label", `${column.label || "Column"} date condition`);
		const conditionOptions: Array<{ value: ColumnDateConditionKind; label: string }> = [
			{ value: "exact", label: "Exact day" },
			{ value: "between", label: "Between" },
			{ value: "on-or-before", label: "On or before" },
			{ value: "on-or-after", label: "On or after" },
		];
		for (const option of conditionOptions) {
			conditionSelect.createEl("option", { value: option.value, text: option.label });
		}
		conditionSelect.value = conditionKind;
		conditionSelect.addEventListener("change", () => {
			const nextKind = conditionSelect.value as ColumnDateConditionKind;
			const current = column.matchDateRule ?? {};
			if (nextKind === "exact") {
				const day = current.minDays ?? current.maxDays ?? 0;
				column.matchDateRule = { minDays: day, maxDays: day };
			} else if (nextKind === "between") {
				const from = current.minDays ?? 1;
				const to = Math.max(from, current.maxDays ?? Math.max(from, 7));
				column.matchDateRule = { minDays: from, maxDays: to };
			} else if (nextKind === "on-or-before") {
				column.matchDateRule = { maxDays: current.maxDays ?? current.minDays ?? -1 };
			} else {
				column.matchDateRule = { minDays: current.minDays ?? current.maxDays ?? 1 };
			}
			this.activeColumnPopover = { columnId: column.id, kind: "match" };
			this.render();
			this.host.onChanged();
		});

		const offsetsField = matchPopover.createDiv({
			cls: "column-editor-popover-field column-editor-field-date-offsets",
		});
		offsetsField.createDiv({ cls: "column-editor-inline-label", text: "Days" });
		const previewEl = matchPopover.createDiv({ cls: "setting-item-description column-editor-date-preview" });

		const parseDayInput = (raw: string): number | undefined => {
			const trimmed = raw.trim();
			if (!/^-?\d+$/.test(trimmed)) return undefined;
			const parsed = Number(trimmed);
			return Number.isSafeInteger(parsed) ? parsed : undefined;
		};

		const refreshDatePreview = () => {
			summaryButton.setText(this.getColumnMatchSummary(column));
			const prop = getColumnDateProperty(column);
			const rule = getColumnDateRule(column);
			const description = prop && rule
				? formatDateColumnDescription(prop, rule)
				: "Enter whole-number day offsets (0 = today, 1 = tomorrow, -1 = yesterday).";
			summaryButton.title = prop && rule ? description : "";
			previewEl.setText(description);
			for (const entry of presetButtons) {
				const matches =
					column.matchDateRule?.minDays === entry.rule.minDays
					&& column.matchDateRule?.maxDays === entry.rule.maxDays;
				entry.button.toggleClass("is-active", matches);
			}
		};

		const createDayInput = (
			initialValue: number | undefined,
			ariaLabel: string,
			placeholder: string,
			onUpdate: (value: number | undefined) => void,
		) => {
			const input = offsetsField.createEl("input", {
				type: "number",
				value: initialValue !== undefined ? String(initialValue) : "",
				placeholder,
			});
			input.addClass("setting-input", "column-editor-date-offset-input");
			input.min = String(-MAX_DATE_COLUMN_OFFSET_DAYS);
			input.max = String(MAX_DATE_COLUMN_OFFSET_DAYS);
			input.step = "1";
			input.setAttribute("aria-label", ariaLabel);
			input.addEventListener("input", () => {
				onUpdate(parseDayInput(input.value));
				refreshDatePreview();
				this.host.onChanged();
			});
			return input;
		};

		const labelPrefix = column.label || "Column";
		if (conditionKind === "exact") {
			createDayInput(column.matchDateRule?.minDays, `${labelPrefix} days from today`, "0", (value) => {
				column.matchDateRule = value !== undefined ? { minDays: value, maxDays: value } : {};
			});
		} else if (conditionKind === "between") {
			createDayInput(column.matchDateRule?.minDays, `${labelPrefix} start days from today`, "1", (value) => {
				column.matchDateRule = { ...column.matchDateRule, minDays: value };
			});
			offsetsField.createSpan({ cls: "column-editor-date-separator", text: "to" });
			createDayInput(column.matchDateRule?.maxDays, `${labelPrefix} end days from today`, "7", (value) => {
				column.matchDateRule = { ...column.matchDateRule, maxDays: value };
			});
		} else if (conditionKind === "on-or-before") {
			createDayInput(column.matchDateRule?.maxDays, `${labelPrefix} max days from today`, "-1", (value) => {
				column.matchDateRule = value !== undefined ? { maxDays: value } : {};
			});
		} else {
			createDayInput(column.matchDateRule?.minDays, `${labelPrefix} min days from today`, "8", (value) => {
				column.matchDateRule = value !== undefined ? { minDays: value } : {};
			});
		}

		propertySelect.addEventListener("change", () => {
			if (isDateColumnProperty(propertySelect.value)) {
				column.matchDateProperty = propertySelect.value;
				refreshDatePreview();
				this.host.onChanged();
			}
		});

		refreshDatePreview();
	}
}
