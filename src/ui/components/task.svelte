<script lang="ts">
	import type { ColumnTag, ColumnTagTable, DefaultColumns } from "../columns/columns";
	import { isDraggingStore } from "../dnd/store";
	import type { TaskActions } from "../tasks/actions";
	import type { Task } from "../tasks/task";
	import type { BoardColumn } from "../tasks/task_reading";
	import { withoutSeparateCards } from "../tasks/task_cards";
	import MarkdownBodyEditor from "./MarkdownBodyEditor.svelte";
	import type { MarkdownSource } from "../tasks/markdown_source";
	import TaskLineRow from "./TaskLineRow.svelte";
	import TaskSourceRows from "./TaskSourceRows.svelte";
	import FoldChevron from "./FoldChevron.svelte";
	import { filterCompletedSourceNodes, getVisibleSourceTaskDescendants } from "../tasks/source_block";
	import TaskStatusMarker from "./TaskStatusMarker.svelte";
	import TaskMenu from "./task_menu.svelte";
	import TaskDateFields from "./TaskDateFields.svelte";
	import Icon from "./icon.svelte";
	import { Component, Keymap, MarkdownRenderer, Notice, Platform, type App } from "obsidian";
	import type { Readable } from "svelte/store";
	import { getContext, onDestroy } from "svelte";
	import { SELECTED_CARDS, type SelectedCards } from "../selection/task_selection_store";
	import { PropertyDisplayMode } from "../settings/settings_store";
	import { PropertySchemaOption } from "../../parsing/properties/property_schema";
	import { EDITABLE_DATE_PROPERTY_KEYS, getEditablePropertyValues, getPropertyWriteAdapter } from "../../parsing/properties/write";
	import { getPriorityChoices, showPriorityMenu } from "./priority_menu";
	import { toDisplayProperties, stripDisplayedPropertiesFromContent, type DisplayProperty } from "../../parsing/properties/display";
	import { renderTaskMarkdownSource } from "./task_markdown";
	import MobileTaskEditor from "./MobileTaskEditor.svelte";
	import { canStartTaskDrag, hasTextSelectionWithin, setRowDragImage } from "./task_drag";
	import { touchDrag, type TouchDragSource } from "../dnd/touch_drag";
	import { openStatusPicker, statusPickerGesture, MOBILE_NAV_BAR_PX } from "./status_picker";
	import { closeQuickActionPopoverFor, openQuickActionPopover } from "./quick_action_popover";
	import {
		getEnabledQuickActionDateKeys,
		getQuickActionLabel,
		getQuickActionMetadataSummary,
		isQuickActionConfigured,
		type QuickActionSettings,
	} from "../tasks/quick_action";
	import { mobileVisibleBottom } from "../mobile_visible_area";
	import {
		advanceCard,
		nextAdvanceDestination,
		type CardActionMode,
	} from "../selection/card_action_mode";

	export let app: App;
	export let task: Task;
	/**
	 * Omitted, the card is read-only (embedded boards, SPEC 0057): it only
	 * displays, and a click calls `onOpenCard`.
	 */
	export let taskActions: TaskActions | undefined = undefined;
	export let onOpenCard: (e: MouseEvent | KeyboardEvent) => void = () => {};
	export let columnTagTableStore: Readable<ColumnTagTable>;
	export let showFilepath: boolean;
	export let propertyDisplay: PropertyDisplayMode = PropertyDisplayMode.None;
	export let propertySchemaOption: PropertySchemaOption = PropertySchemaOption.None;
	export let quickAction: QuickActionSettings | undefined = undefined;
	export let consolidateTags: boolean;
	export let excludedTags: string[] = [];
	export let displayColumn: ColumnTag | DefaultColumns;
	export let displaySecondaryId: string;
	export let isSelectionMode: boolean = false;
	export let cardActionMode: CardActionMode = "done";
	export let workflowColumns: ColumnTag[] = [];
	export let isSelected: boolean = false;
	export let onToggleSelection: () => void = () => {};
	export let selectedTaskIds: string[] = [];
	export let taskSecondaryIds: Record<string, string> = {};
	export let doneColumnName: string | undefined = undefined;
	export let accentColor: string | undefined = undefined;
	// Manual ordering (SPEC 0020 Phase 4).
	export let isManualOrder: boolean = false;
	export let isPinned: boolean = false;
	export let onUnpin: () => void = () => {};
	export let treatNestedTasksAsSubtasks: boolean = false;
	/**
	 * Dense list card (SPEC 0055): one line with the card actions, go to file
	 * and menu as an always-visible toolbar (SPEC 0060). Table cards put the
	 * card actions on their own row instead.
	 */
	export let dense = false;
	const toolbarAlwaysVisible = Platform.isMobile;
	$: readonly = taskActions === undefined;
	let dateFields: TaskDateFields | undefined;

	let editTarget: { id: string; source?: MarkdownSource; content: string };

	function handleOpenKeypress(e: KeyboardEvent) {
		if (e.key === "Enter" || e.key === " ") {
			handleFocus(e);
		}
	}

	let isEditing = false;
	let isMobileEditing = false;
	let isDragging = false;
	let cardEl: HTMLDivElement | undefined;
	// SPEC 0062: a mouse drags from the grip; touch and pen long-press anywhere.
	$: dragEnabled = !readonly && canStartTaskDrag({ isEditing, isMobileEditing });
	const touchSource: TouchDragSource = {
		canDrag: () => dragEnabled,
		start: () => void beginDrag(),
		end: () => handleDragEnd(),
	};
	// SPEC 0059: the chevron folds everything nested under the card, on any
	// card with nested content.
	let folded = false;
	function toggleFold() {
		folded = !folded;
	}
	// The button stays visible on a folded card; unfold so the new row shows.
	let autoEditRowIndex: number | undefined = undefined;
	function addSubtask() {
		folded = false;
		// #253: when the write resolves, auto-open the inserted row's editor.
		void taskActions?.addSourceBlockRow(task.id, task.rowIndex, "child", "task").then((newRowIndex) => {
			if (newRowIndex != null) autoEditRowIndex = newRowIndex;
		});
	}
	let quickActionButtonEl: HTMLButtonElement | undefined;
	$: showQuickAction = !readonly && !task.done && isQuickActionConfigured(quickAction, propertySchemaOption);
	$: quickActionHasDates = getEnabledQuickActionDateKeys(quickAction, propertySchemaOption).length > 0;
	$: quickActionLabel = getQuickActionLabel(quickAction);
	$: quickActionTooltip = (() => {
		if (quickActionHasDates) return quickActionLabel;
		const summary = getQuickActionMetadataSummary(quickAction, propertySchemaOption).join(", ");
		return summary ? `${quickActionLabel} (${summary})` : quickActionLabel;
	})();

	function openCardQuickAction(e: MouseEvent) {
		const actions = taskActions;
		const anchor = e.currentTarget instanceof HTMLElement ? e.currentTarget : quickActionButtonEl;
		if (!actions || !anchor || !quickAction || !showQuickAction) return;
		if (!quickActionHasDates) {
			void actions.applyQuickAction([task.id]);
			return;
		}
		const ownerWindow = anchor.ownerDocument.defaultView ?? window;
		openQuickActionPopover({
			anchor,
			quickAction,
			propertySchemaOption,
			getVisibleBottom: Platform.isMobile
				? () => Math.min(mobileVisibleBottom(anchor, ownerWindow), ownerWindow.innerHeight - MOBILE_NAV_BAR_PX)
				: undefined,
			onApply: (dates) => {
				void actions.applyQuickAction([task.id], dates);
			},
		});
	}

	// #244: the flag button sets the priority in the board's metadata format.
	function openPriorityMenu(e: MouseEvent) {
		if (!(e.currentTarget instanceof HTMLElement)) return;
		const current = getEditablePropertyValues(propertySchemaOption, task.properties).priority;
		const icons = propertySchemaOption === PropertySchemaOption.TasksPlugin;
		showPriorityMenu(e.currentTarget, getPriorityChoices({ icons, current }), current, (value) => {
			void taskActions?.applyPropertyEdits(task.id, [{ key: "priority", value }]);
		});
	}
	$: displayStatusIsCustom = task.displayStatus !== " ";
	$: advanceDestination = nextAdvanceDestination(displayColumn, workflowColumns);
	$: advanceActionLabel = advanceDestination === "archive"
		? "Archive task"
		: advanceDestination === "done"
			? `Advance to ${doneColumnName || "Done"}`
			: advanceDestination === "uncategorised"
				? "Advance to Uncategorized"
				: advanceDestination
					? `Advance to ${$columnTagTableStore[advanceDestination] ?? advanceDestination}`
					: "Next column unavailable";

	// SPEC 0063: right-click or long-press the leading control, or ⋯ → Choose status….
	let leadingControlEl: HTMLButtonElement | undefined;
	$: statusPickerTrigger = taskActions ? { open: () => openCardStatusPicker() } : undefined;
	$: leadingControlLabel = cardActionMode === "advance" ? advanceActionLabel : "Advance status";

	const selectedCards = getContext<SelectedCards | undefined>(SELECTED_CARDS);
	let selectControlEl: HTMLButtonElement | undefined;
	$: pickerAnchorEl = isSelectionMode ? selectControlEl : leadingControlEl;
	$: selectControlLabel = isSelected ? "Deselect for bulk actions" : "Select for bulk actions";

	/** In Select mode a selected card picks for every selected card (SPEC 0063). */
	function statusPickerTargets(): { ids: string[]; bulk: boolean } {
		if (!isSelectionMode || !isSelected) return { ids: [task.id], bulk: false };
		const ids = selectedCards?.getIds() ?? selectedTaskIds;
		return { ids: ids.includes(task.id) ? ids : [task.id], bulk: true };
	}

	function openCardStatusPicker(returnFocus?: HTMLElement) {
		const actions = taskActions;
		const anchor = pickerAnchorEl;
		if (!actions || !anchor) return;
		const { ids, bulk } = statusPickerTargets();
		const ownerWindow = anchor.ownerDocument.defaultView ?? window;
		const title = task.content.length > 60 ? `${task.content.slice(0, 59)}…` : task.content;
		openStatusPicker({
			anchor,
			returnFocus,
			sections: actions.getStatusChoices(ids),
			currentMarker: actions.getSharedStatus(ids),
			label: ids.length > 1 ? `Choose status for ${ids.length} selected cards` : `Choose status for ${title}`,
			onPick: (marker) => {
				actions.setTaskStatus(ids, marker).then(
					() => { if (bulk) selectedCards?.clear(ids); },
					(error: unknown) => new Notice(`Could not change status: ${error instanceof Error ? error.message : String(error)}`),
				);
			},
			getVisibleBottom: Platform.isMobile
				? () => Math.min(mobileVisibleBottom(anchor, ownerWindow), ownerWindow.innerHeight - MOBILE_NAV_BAR_PX)
				: undefined,
		});
	}

	function activateCardMarker() {
		if (!taskActions) return;
		if (cardActionMode === "advance") {
			void advanceCard(task.id, displayColumn, workflowColumns, taskActions);
		} else {
			void taskActions.toggleDone(task.id);
		}
	}

	/** Records the drag (mouse or touch); returns the dragged task IDs. */
	function beginDrag(): string[] {
		isDragging = true;

		// In selection mode with this task selected, drag all selected tasks
		const taskIds =
			isSelectionMode && isSelected && selectedTaskIds.length > 0
				? selectedTaskIds
				: [task.id];

		isDraggingStore.set({
			fromColumn: displayColumn,
			fromSecondaryId: displaySecondaryId,
			draggedTaskIds: taskIds,
			taskSecondaryIds,
			// A multi-card drag skips refused cards when it writes instead.
			refusedColumns: taskIds.length === 1 ? task.refusedDropColumns : undefined,
		});
		return taskIds;
	}

	function handleDragStart(e: DragEvent) {
		// Selected text in an editor can emit a native drag event. Do not
		// interpret it as a task move.
		if (!canStartTaskDrag({ isEditing, isMobileEditing })) return;
		e.stopPropagation();
		const taskIds = beginDrag();

		if (e.dataTransfer) {
			e.dataTransfer.setData("text/plain", task.id);
			e.dataTransfer.dropEffect = "move";
		}

		// Create a custom drag image for multi-task drag
		if (taskIds.length === 1) {
			setRowDragImage(e, cardEl);
		} else if (e.dataTransfer) {
			const ghost = document.body.createDiv();
			ghost.textContent = `Moving ${taskIds.length} tasks`;
			ghost.setCssStyles({
				position: "fixed",
				top: "-9999px",
				left: "-9999px",
				padding: "6px 12px",
				background: "var(--background-secondary-alt)",
				border: "1px solid var(--background-modifier-border)",
				borderRadius: "var(--radius-m)",
				fontSize: "var(--font-ui-small)",
				color: "var(--text-normal)",
				boxShadow: "var(--shadow-s)",
				whiteSpace: "nowrap",
			});
			e.dataTransfer.setDragImage(ghost, 0, 0);
			window.setTimeout(() => ghost.remove(), 0);
		}
	}

	function handleDragEnd() {
		isDragging = false;
		isDraggingStore.set(null);
	}

	let previewContainerEl: HTMLDivElement | undefined;
	let markdownComponent: Component | undefined;
	let isEditingDates = false;
	const editableDatePropertyKeys = new Set<string>(EDITABLE_DATE_PROPERTY_KEYS);

	const interactiveTagNames = new Set([
		"a",
		"button",
		"input",
		"select",
		"textarea",
		"label",
		"summary",
		"details",
	]);

	function eventHasInteractiveTarget(e?: Event): boolean {
		// Fallback: If clicked within the primary checkbox area (first 28px from the left),
		// treat it as an interactive target to prevent entering edit mode.
		if (e instanceof MouseEvent && previewContainerEl) {
			const rect = previewContainerEl.getBoundingClientRect();
			const relativeX = e.clientX - rect.left;
			if (relativeX >= 0 && relativeX < 28) {
				return true;
			}
		}

		const path = e?.composedPath() || [];
		const currentTarget = e?.currentTarget;
		for (const element of path) {
			if (!(element instanceof HTMLElement)) {
				continue;
			}

			// Allow activation from the preview container itself.
			if (currentTarget instanceof HTMLElement && element === currentTarget) {
				continue;
			}

			if (interactiveTagNames.has(element.tagName.toLowerCase())) {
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

	function handleFocus(e?: Event) {
		if (eventHasInteractiveTarget(e)) {
			return;
		}
		// A mouseup that finishes selecting card text leaves it for copying.
		if (e?.type === "mouseup" && hasTextSelectionWithin(cardEl)) {
			return;
		}

		startEditing();
	}

	function startEditing() {
		if (isEditing || isMobileEditing || readonly) return;
		if (Platform.isMobile) {
			isMobileEditing = true;
			return;
		}

		editTarget = { id: task.id, source: task.editableSource, content: task.editableContent };
		isEditing = true;
	}

	function renderTaskMarkdown(
		consolidate = consolidateTags,
		hiddenTags: readonly string[] = excludedTags,
	) {
		let body = task.content;

		if (task.properties) {
			if (propertyDisplay === PropertyDisplayMode.Pretty) {
				// In Pretty mode, displayed properties are moved to the chip strip, so
				// hide their raw text from the body (mirrors the consolidated-tag footer).
				body = stripDisplayedPropertiesFromContent(body, task.properties);
			} else if (dateEditingEnabled) {
				body = stripDisplayedPropertiesFromContent(body, dateProperties);
			}
		}

		if (!consolidate && task.noteTags.size > 0) {
			const lineTagKeys = new Set(Array.from(task.lineTags, (tag) => tag.toLowerCase()));
			const inlineNoteTags = Array.from(task.tags).filter((tag) => !lineTagKeys.has(tag.toLowerCase()));
			if (inlineNoteTags.length > 0) {
				const formatted = inlineNoteTags.map((tag) => `#${tag}`).join(" ");
				body = body ? `${body} ${formatted}` : formatted;
			}
		}

		const trailingSpaces = task.originalLine.match(/ {2,}$/)?.[0];
		if (trailingSpaces) body = body.replace(/[ \t]*$/, trailingSpaces);
		return renderTaskMarkdownSource({
			content: body + (task.previewContinuation ? "\n" + task.previewContinuation : ""),
			displayStatus: task.displayStatus,
			blockLink: task.blockLink,
			excludedTags: hiddenTags,
			referenceDefinitions: task.source?.referenceDefinitions,
		});
	}

	// Render markdown content using Obsidian's MarkdownRenderer
	async function renderMarkdown(mode: CardActionMode) {
		if (!previewContainerEl) return;

		// Unload previous component before re-rendering
		if (markdownComponent) {
			markdownComponent.unload();
		}

		// Clear the container
		previewContainerEl.empty();

		// Create new component for this task
		markdownComponent = new Component();

		// Render with full task markdown to preserve Obsidian status DOM/styling.
		const contentToRender = renderTaskMarkdown();
		await MarkdownRenderer.render(
			app,
			contentToRender,
			previewContainerEl,
			task.path,
			markdownComponent
		);

		// Set up event handlers after rendering
		setupLinkHandlers();
		postProcessRenderedContent(mode);
	}

	// Set up click and hover handlers for internal links
	function setupLinkHandlers() {
		if (!previewContainerEl) return;

		const internalLinks = previewContainerEl.querySelectorAll("a.internal-link");

		internalLinks.forEach((link) => {
			const anchorEl = link as HTMLAnchorElement;

			// Click handler — delegate to Obsidian's native modifier handling
			anchorEl.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				const linkTarget = anchorEl.getAttribute("data-href");
				if (linkTarget && app) {
					app.workspace.openLinkText(
						linkTarget,
						task.path,
						Keymap.isModEvent(e),
					);
				}
			});

			// Hover handler for preview
			anchorEl.addEventListener("mouseover", (e) => {
				const linkTarget = anchorEl.getAttribute("data-href");
				if (linkTarget && app && previewContainerEl) {
					app.workspace.trigger("hover-link", {
						event: e,
						source: "kanban-view",
						hoverParent: previewContainerEl,
						targetEl: anchorEl,
						linktext: linkTarget,
						sourcePath: task.path,
					});
				}
			});
		});
	}

	// Post-process rendered content for safety and compatibility
	function postProcessRenderedContent(mode: CardActionMode) {
		if (!previewContainerEl) return;

		function stopPropagation(e: Event) {
			e.stopPropagation();
		}

		function handlePrimaryCheckboxClick(e: Event) {
			e.preventDefault();
			e.stopPropagation();
			void taskActions?.toggleDone(task.id);
		}

		// External links: open in new tab with security attributes
		previewContainerEl.querySelectorAll('a:not(.internal-link)').forEach((a) => {
			const anchor = a as HTMLAnchorElement;
			anchor.target = '_blank';
			anchor.rel = 'noopener noreferrer';
			// Prevent link activation from triggering edit mode
			anchor.addEventListener('click', stopPropagation);
			anchor.addEventListener('keypress', stopPropagation);
		});

		const checkboxes = Array.from(
			previewContainerEl.querySelectorAll('input[type="checkbox"]')
		) as HTMLInputElement[];
		const primaryCheckbox = previewContainerEl.querySelector<HTMLInputElement>(":scope > ul > li.task-list-item > input.task-list-item-checkbox, :scope > ul > li.task-list-item > p > input.task-list-item-checkbox");
		const nestedCheckboxes = checkboxes.filter(checkbox => checkbox !== primaryCheckbox);

		if (primaryCheckbox) {
			primaryCheckbox.classList.add("task-primary-checkbox");
			primaryCheckbox.addEventListener('mousedown', stopPropagation);
			primaryCheckbox.addEventListener('mouseup', stopPropagation);
			primaryCheckbox.addEventListener('keypress', stopPropagation);

			if (mode !== "done" || readonly) {
				primaryCheckbox.disabled = true;
				primaryCheckbox.tabIndex = -1;
				primaryCheckbox.style.visibility = "hidden";
				primaryCheckbox.setAttribute("aria-hidden", "true");
				primaryCheckbox.addEventListener('click', stopPropagation);
			} else {
				primaryCheckbox.disabled = false;
				primaryCheckbox.style.removeProperty("visibility");
				primaryCheckbox.removeAttribute("aria-hidden");
				primaryCheckbox.setAttribute(
					"aria-label",
					"Advance status"
				);
				primaryCheckbox.addEventListener('click', handlePrimaryCheckboxClick);
			}
		}

		// Nested markdown checkboxes are always non-interactive.
		nestedCheckboxes.forEach((checkbox) => {
			checkbox.classList.add("task-nested-checkbox");
			checkbox.disabled = true;
			checkbox.tabIndex = -1;
			checkbox.addEventListener('click', stopPropagation);
			checkbox.addEventListener('keypress', stopPropagation);
		});

		// Remove heavy/interactive embeds that don't work well in small cards
		previewContainerEl.querySelectorAll('iframe, audio, video').forEach((el) => {
			el.remove();
		});
	}

	// Re-render when task content, status, or the property-display mode changes
	let lastRenderedMarkdownKey = "";
	$: if (isEditing) {
		lastRenderedMarkdownKey = "";
	}
	$: if (task && (task.content || (!consolidateTags && task.tags.size > 0)) && task.displayStatus && propertyDisplay && !isEditing && previewContainerEl) {
		const markdownKey = JSON.stringify({
			source: renderTaskMarkdown(consolidateTags, excludedTags),
			path: task.path,
			cardActionMode,
		});
		if (markdownKey !== lastRenderedMarkdownKey) {
			lastRenderedMarkdownKey = markdownKey;
			void renderMarkdown(cardActionMode);
		}
	}

	// Cleanup on destroy
	onDestroy(() => {
		if (quickActionButtonEl) {
			closeQuickActionPopoverFor(quickActionButtonEl);
		}
		if (markdownComponent) {
			markdownComponent.unload();
		}
	});

	$: excludedTagNames = excludedTags.map((tag) => tag.trim().replace(/^#/, "").toLowerCase());
	$: visibleTags = Array.from(task.tags).filter(t => !excludedTagNames.includes(t.toLowerCase()));
	$: shouldconsolidateTags = consolidateTags && visibleTags.length > 0;
	$: dateEditingEnabled = getPropertyWriteAdapter(propertySchemaOption) !== null;
	$: displayProperties = task.properties ? toDisplayProperties(task.properties) : [];
	$: dateDisplayProperties = dateEditingEnabled
		? displayProperties
			.filter((prop) => editableDatePropertyKeys.has(prop.key))
			.map((prop) => propertySchemaOption === PropertySchemaOption.Dataview
				? { ...prop, icon: undefined, label: `${prop.key}::` }
				: prop)
		: [];
	$: nonDateDisplayProperties = displayProperties.filter((prop) => !editableDatePropertyKeys.has(prop.key));
	// #244: editable Table cards give dates and priority their own rows, each
	// with its button in the grip gutter. List cards keep them on the task line.
	$: rowActions = !!taskActions && !dense && dateEditingEnabled;
	// Only Pretty mode shows priority as a chip; otherwise it stays in the text.
	$: priorityDisplayProperty = rowActions && propertyDisplay === PropertyDisplayMode.Pretty
		? nonDateDisplayProperties.find((prop) => prop.key === "priority")
		: undefined;
	$: otherDisplayProperties = rowActions
		? nonDateDisplayProperties.filter((prop) => prop.key !== "priority")
		: nonDateDisplayProperties;
	$: dateProperties = new Map(
		Array.from(task.properties?.entries() ?? []).filter(([key]) => editableDatePropertyKeys.has(key)),
	);

	$: ({ closed: completedSubtasksCount, total: totalSubtasksCount, percentage: completionPercentage } = task.subtaskProgress);
	$: showsProgressRow = treatNestedTasksAsSubtasks && totalSubtasksCount > 0;
	$: canFold = !readonly && task.previewSourceChildren.length > 0;

	// SPEC 0059 Hide completed and SPEC 0070 Hide moved: subtasks only, so
	// they live on the progress row. Both show on every editable card that
	// has one, even with nothing to hide.
	let hideCompleted = false;
	let hideMoved = false;
	$: hidingCompleted = hideCompleted && showsProgressRow;
	$: hidingMoved = hideMoved && showsProgressRow;
	$: showProgressToggles = !readonly && showsProgressRow;

	// A subtask closed while hiding first stays fully visible in its checked
	// state, then fades, instead of vanishing under the pointer. Declared
	// before renderedChildren so it runs first in each update. The CSS reads
	// both timings from custom properties set on the card.
	const FADE_HOLD_MS = 700;
	const FADE_OUT_MS = 350;
	let fadingRowIndexes: ReadonlySet<number> = new Set();
	let openRowIndexes = new Set<number>();
	const fadeTimers = new Set<ReturnType<typeof setTimeout>>();
	$: trackClosedSubtasks(task, hidingCompleted);
	function trackClosedSubtasks(current: Task, hiding: boolean) {
		const subtasks = getVisibleSourceTaskDescendants(current.sourceChildren, (node) => current.sourceTaskVisibility(node));
		const nowOpen = new Set(subtasks.filter((node) => !current.isSourceTaskClosed(node)).map((node) => node.rowIndex));
		const justClosed = hiding
			? subtasks.map((node) => node.rowIndex).filter((row) => openRowIndexes.has(row) && !nowOpen.has(row))
			: [];
		openRowIndexes = nowOpen;
		if (justClosed.length === 0) return;
		fadingRowIndexes = new Set([...fadingRowIndexes, ...justClosed]);
		const timer = setTimeout(() => {
			fadeTimers.delete(timer);
			fadingRowIndexes = new Set([...fadingRowIndexes].filter((row) => !justClosed.includes(row)));
		}, FADE_HOLD_MS + FADE_OUT_MS);
		fadeTimers.add(timer);
	}
	onDestroy(() => fadeTimers.forEach(clearTimeout));

	// SPEC 0070: the column a pointer row's chip names. A moved subtask always
	// has a column of its own, so never Uncategorized in practice.
	function columnLabel(column: BoardColumn): string {
		if (column === "done") return doneColumnName || "Done";
		if (column === "uncategorised") return "Uncategorized";
		return $columnTagTableStore[column] ?? column;
	}

	$: shownChildren = hidingMoved
		? withoutSeparateCards(task.previewSourceChildren, task.scope)
		: task.previewSourceChildren;
	$: renderedChildren = hidingCompleted
		? filterCompletedSourceNodes(
			shownChildren,
			(node) => task.isSourceTaskClosed(node) && !fadingRowIndexes.has(node.rowIndex),
			(node) => task.sourceTaskVisibility(node),
		)
		: shownChildren;
</script>

{#snippet dateAction(className: string, size: number)}
	<button
		type="button"
		class="{className} add-date-action"
		aria-label="Edit task dates"
		title="Edit task dates"
		on:click|stopPropagation={() => dateFields?.openEditor()}
	>
		<Icon name="lucide-calendar-plus" {size} />
	</button>
{/snippet}

{#snippet priorityAction(className: string, size: number)}
	<button
		type="button"
		class="{className} set-priority-action"
		aria-label="Set priority"
		title="Set priority"
		on:click|stopPropagation={openPriorityMenu}
	>
		<Icon name="lucide-flag" {size} />
	</button>
{/snippet}

{#snippet propertyChip(prop: DisplayProperty)}
	<span class="task-property" class:dataview-property={propertySchemaOption === PropertySchemaOption.Dataview}>
		{#if prop.icon}
			<span class="task-property-icon" title={prop.label} aria-label={prop.label}>{prop.icon}</span>
		{:else}
			<span class="task-property-label">{prop.label}</span>
		{/if}
		<span class="task-property-value">{prop.value}</span>
	</span>
{/snippet}

{#snippet cardActions()}
	{#if dateEditingEnabled}
		{@render dateAction("card-action", 16)}
		{@render priorityAction("card-action", 16)}
	{/if}
	{#if treatNestedTasksAsSubtasks}
		<button
			type="button"
			class="card-action add-subtask-action"
			aria-label="Add subtask"
			title="Add subtask"
			on:click|stopPropagation={addSubtask}
		>
			<Icon name="lucide-list-plus" size={16} />
		</button>
	{/if}
	{#if showQuickAction}
		<button
			type="button"
			class="card-action quick-action-button"
			aria-label={quickActionLabel}
			title={quickActionTooltip}
			aria-haspopup={quickActionHasDates ? "menu" : undefined}
			bind:this={quickActionButtonEl}
			on:click|stopPropagation={openCardQuickAction}
		>
			<Icon name="lucide-zap" size={16} />
		</button>
	{/if}
{/snippet}

	<!-- Read-only cards are links (role is dynamic, which the check can't see). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		class="task"
		class:is-dragging={isDragging}
		class:is-selected={isSelectionMode && isSelected}
		class:is-selection-mode={isSelectionMode}
		class:dense
		class:is-readonly={readonly}
		class:has-drag-handle={!readonly}
		class:grip-fine-pointer-only={Platform.isMobile}
		bind:this={cardEl}
		use:touchDrag={readonly ? undefined : touchSource}
		role={readonly ? "link" : "group"}
		tabindex={readonly ? 0 : undefined}
		style:--task-accent-color={accentColor}
		style:--subtask-fade-hold="{FADE_HOLD_MS}ms"
		style:--subtask-fade-duration="{FADE_OUT_MS}ms"
		on:click={(e) => { if (readonly) onOpenCard(e); }}
		on:keydown={(e) => {
			if (readonly && e.key === "Enter") {
				e.preventDefault();
				onOpenCard(e);
			}
		}}
>
	{#if task.parentLine}
		<!-- SPEC 0070: a moved subtask names the task it sits under. A label only. -->
		<div class="task-parent-line" title={task.parentLine}>↳ {task.parentLine}</div>
	{/if}
	<!-- Task row -->
	<TaskLineRow variant="card" hasActions={!readonly}
		dragHandle={!readonly} {dragEnabled}
		onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
		<svelte:fragment slot="marker">
			{#if readonly}
				<span class="static-status-marker" class:usesStatusMarker={displayStatusIsCustom}>
					<TaskStatusMarker status={task.displayStatus} isDone={task.done} size={16} />
				</span>
			{:else if isSelectionMode}
				<!-- Selection checkbox (square icons) -->
				<button
					class="icon-button select-task status-picker-trigger"
					class:is-selected={isSelected}
					role="checkbox"
					aria-label={selectControlLabel}
					aria-checked={isSelected}
					title={Platform.isMobile ? undefined : `${selectControlLabel} · Right-click to choose status`}
					data-touch-drag="ignore"
					bind:this={selectControlEl}
					use:statusPickerGesture={statusPickerTrigger}
					on:click={onToggleSelection}
					tabindex="0"
				>
					<Icon
						name={isSelected ? "lucide-check-circle" : "lucide-circle"}
						size={18}
						opacity={isSelected ? 1 : 0.5}
					/>
				</button>
			{:else}
				<!-- Done checkbox (circle icons) -->
				<button
					class="icon-button toggle-done-task status-picker-trigger"
					class:is-done={task.done}
					class:usesStatusMarker={displayStatusIsCustom}
					role={cardActionMode === "done" ? "checkbox" : undefined}
					aria-label={leadingControlLabel}
					aria-checked={cardActionMode === "done" ? task.done : undefined}
					aria-haspopup={cardActionMode === "done" ? undefined : "dialog"}
					title={Platform.isMobile ? undefined : `${leadingControlLabel} · Right-click to choose status`}
					data-touch-drag="ignore"
					disabled={cardActionMode === "advance" && advanceDestination === null}
					bind:this={leadingControlEl}
					use:statusPickerGesture={statusPickerTrigger}
					on:click={activateCardMarker}
					tabindex="0"
				>
					{#if cardActionMode === "advance"}
						<Icon name="lucide-arrow-right" size={18} />
					{:else}
						<TaskStatusMarker status={task.displayStatus} isDone={task.done} size={16} />
					{/if}
				</button>
			{/if}
		</svelte:fragment>
		<div class="task-row-content">
			{#if isEditing}
				<MarkdownBodyEditor initialContent={editTarget.content}
					onSave={async (content) => { await taskActions?.updateContent(editTarget.id, content, [], editTarget.source); }}
					onClose={() => isEditing = false} />
			{:else if readonly}
				<div class="content-preview markdown-rendered" bind:this={previewContainerEl}></div>
			{:else}
				<div
					role="button"
					class="content-preview markdown-rendered"
					bind:this={previewContainerEl}
					on:mouseup={handleFocus}
					on:keypress={handleOpenKeypress}
					tabindex="0"
				></div>
			{/if}
			{#if showsProgressRow}
				<div class="task-progress-wrapper" class:is-complete={completionPercentage === 100}>
					{#if canFold}
						<FoldChevron {folded} onToggle={toggleFold} />
					{/if}
					<div class="task-progress-bar-container">
						<div class="task-progress-bar" style="width: {completionPercentage}%"></div>
					</div>
					<span class="task-progress-text">{completedSubtasksCount}/{totalSubtasksCount} ({completionPercentage}%)</span>
					{#if showProgressToggles}
						<button
							type="button"
							class="progress-toggle hide-completed-toggle"
							class:active={hideCompleted}
							class:always-visible={toolbarAlwaysVisible}
							aria-label={hideCompleted ? "Show completed subtasks" : "Hide completed subtasks"}
							title={hideCompleted ? "Show completed subtasks" : "Hide completed subtasks"}
							on:click|stopPropagation={() => hideCompleted = !hideCompleted}
						>
							<Icon name="lucide-list-checks" size={14} />
						</button>
						<button
							type="button"
							class="progress-toggle hide-moved-toggle"
							class:active={hideMoved}
							class:always-visible={toolbarAlwaysVisible}
							aria-label={hideMoved ? "Show moved subtasks" : "Hide moved subtasks"}
							title={hideMoved ? "Show moved subtasks" : "Hide moved subtasks"}
							on:click|stopPropagation={() => hideMoved = !hideMoved}
						>
							<Icon name="lucide-arrow-right-from-line" size={14} />
						</button>
					{/if}
				</div>
			{:else if canFold}
				<!-- No count here: the only number on a card is subtask progress (SPEC 0059). -->
				<div class="task-progress-wrapper task-fold-summary">
					<FoldChevron {folded} onToggle={toggleFold} />
					{#if folded}
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<span class="task-fold-ellipsis" aria-hidden="true" on:click|stopPropagation={toggleFold}>⋯</span>
					{:else}
						<span class="task-fold-divider" aria-hidden="true"></span>
					{/if}
				</div>
			{/if}
		</div>
		<svelte:fragment slot="actions">
			{#if taskActions}
			{#if isManualOrder && isPinned}
				<button
					class="icon-button pin-marker"
					aria-label="Unpin task (return to file order)"
					title="Pinned — click to unpin"
					on:click|stopPropagation={onUnpin}
					on:keydown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') {
							e.preventDefault();
							e.stopPropagation();
							onUnpin();
						}
					}}
					tabindex="0"
				>
					<Icon name="lucide-pin" size={16} opacity={0.9} />
				</button>
			{/if}
			{#if dense}
				<div class="dense-toolbar">
					{@render cardActions()}
					{#if showFilepath}
						<button
							type="button"
							class="card-action go-to-file-action"
							aria-label={`Go to file ${task.path}`}
							title={task.path}
							on:click|stopPropagation={(e) => taskActions.viewFile(task.id, e)}
						>
							<Icon name="lucide-arrow-up-right" size={16} />
						</button>
					{/if}
					<TaskMenu {task} {taskActions} {columnTagTableStore} {doneColumnName} onChooseStatus={pickerAnchorEl ? openCardStatusPicker : undefined} />
				</div>
			{:else}
				<TaskMenu {task} {taskActions} {columnTagTableStore} {doneColumnName} onChooseStatus={pickerAnchorEl ? openCardStatusPicker : undefined} />
			{/if}
			{/if}
		</svelte:fragment>
	</TaskLineRow>

	{#if !folded}
		{#if renderedChildren.length > 0}
			<TaskSourceRows
				{app}
				{task}
				{taskActions}
				nodes={renderedChildren}
				{columnLabel}
				{isSelectionMode}
				depth={1}
				{fadingRowIndexes}
				{autoEditRowIndex}
				onAutoEditHandled={() => autoEditRowIndex = undefined}
			/>
		{/if}
	{/if}

	{#if taskActions && !dense && (treatNestedTasksAsSubtasks || showQuickAction)}
		<div class="card-action-row">
			{#if treatNestedTasksAsSubtasks}
				<button
					type="button"
					class="card-action add-subtask-action"
					aria-label="Add subtask"
					title="Add subtask"
					on:click|stopPropagation={addSubtask}
				>
					<Icon name="lucide-list-plus" size={16} />
				</button>
			{/if}
			{#if showQuickAction}
				<button
					type="button"
					class="card-action quick-action-button"
					aria-label={quickActionLabel}
					title={quickActionTooltip}
					aria-haspopup={quickActionHasDates ? "menu" : undefined}
					bind:this={quickActionButtonEl}
					on:click|stopPropagation={openCardQuickAction}
				>
					<Icon name="lucide-zap" size={16} />
				</button>
			{/if}
		</div>
	{/if}

	{#if shouldconsolidateTags}
		<div class="task-tags">
			{#each visibleTags as tag}
				<span>
					<!-- prettier-ignore -->
					<span class="cm-formatting cm-formatting-hashtag cm-hashtag cm-hashtag-begin cm-list-1">#</span><span
						class="cm-hashtag cm-hashtag-end cm-list-1">{tag}</span
					>
				</span>
			{/each}
		</div>
	{/if}
	{#if propertyDisplay === PropertyDisplayMode.Debug && task.properties && task.properties.size > 0}
		<div class="task-properties-debug">
			<pre><code>{JSON.stringify(Array.from(task.properties.entries()), null, 2)}</code></pre>
		</div>
	{:else if propertyDisplay === PropertyDisplayMode.Pretty && task.properties}
		{#if otherDisplayProperties.length > 0}
			<div class="task-properties">
				{#each otherDisplayProperties as prop (prop.key)}
					<span class="task-property">
						{#if prop.icon}
							<span class="task-property-icon" title={prop.label} aria-label={prop.label}>{prop.icon}</span>
						{:else}
							<span class="task-property-label">{prop.label}</span>
						{/if}
						<span class="task-property-value">{prop.value}</span>
					</span>
				{/each}
			</div>
		{/if}
	{/if}
	<!-- #244: Table cards put each row's button in the grip gutter, like Go to file. -->
	{#if rowActions}
		<div class="task-properties task-priority-row has-row-action">
			{@render priorityAction("row-action", 14)}
			<div class="row-action-content">
				{#if priorityDisplayProperty}{@render propertyChip(priorityDisplayProperty)}{/if}
			</div>
		</div>
	{/if}
	{#if dateEditingEnabled && (taskActions || dateDisplayProperties.length > 0)}
		<div
			class="task-properties task-date-properties"
			class:has-row-action={rowActions}
			class:is-empty={!rowActions && !isEditingDates && dateDisplayProperties.length === 0}
		>
			{#if rowActions}{@render dateAction("row-action", 14)}{/if}
			<div class="row-action-content">
			<!-- A single persistent instance: swapping instances across if/else
			     branches destroys the editor's internal state the moment it
			     opens, snapping the UI back to read mode. -->
			{#if taskActions}
			<TaskDateFields
				bind:this={dateFields}
				{task}
				{taskActions}
				{propertySchemaOption}
				isTaskEditing={isEditing}
				onEditingDatesChange={(editing) => (isEditingDates = editing)}
			/>
			{/if}
			{#if !isEditingDates}
				{#each dateDisplayProperties as prop (prop.key)}
					{@render propertyChip(prop)}
				{/each}
			{/if}
			</div>
		</div>
	{/if}
	{#if showFilepath && !dense}
		<div class="task-footer" class:has-row-action={!readonly}>
			{#if readonly}
				<span class="go-to-file-button"><span class="file-path">{task.path}</span></span>
			{:else}
			<button
				class="go-to-file-button"
				aria-label="Go to file"
				title="Go to file"
				on:click={(e) => taskActions?.viewFile(task.id, e)}
				on:keydown={(e) => {
					if (e.key === 'Enter' || e.key === ' ') {
						e.preventDefault();
						taskActions?.viewFile(task.id, e);
					}
				}}
				tabindex="0"
			>
				<Icon name="lucide-arrow-up-right" size={18} opacity={0.5} />
				<span class="file-path">{task.path}</span>
			</button>
			{/if}
		</div>
	{/if}
</div>

{#if isMobileEditing && taskActions}
	<MobileTaskEditor
		{task}
		{taskActions}
		{propertySchemaOption}
		onClose={() => (isMobileEditing = false)}
	/>
{/if}

<style lang="scss">
	.task-parent-line {
		padding: var(--size-2-1) var(--size-4-2) 0 var(--task-line-base-padding-left);
		color: var(--text-faint);
		font-size: var(--font-ui-smaller);
		line-height: var(--task-footer-line-height);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.task {
		--task-accent: var(--task-accent-color, var(--background-modifier-border-hover));
		--task-content-line-height: 1.5rem;
		--task-footer-line-height: 1.15;
		--task-footer-block-padding: 2px;
		// SPEC 0062: the color strip and the drag grip's clearance, shared with
		// TaskLineRow so the grip can't drift back over the strip. The grip's hit
		// area is gap + icon + gap; rows without a grip keep a plain 8px gap.
		--task-strip-width: 8px;
		--task-grip-gap-before: 6px;
		--task-grip-icon-size: 16px;
		--task-grip-gap-after: 4px;
		--task-grip-hit-width: calc(
			var(--task-grip-gap-before) + var(--task-grip-icon-size) + var(--task-grip-gap-after)
		);
		--task-line-base-padding-left: calc(var(--task-strip-width) + var(--size-4-2));
		// #244: rows that start with a button (dates, priority, Go to file) put
		// it in an 18px slot centred on the grip's column, and their text
		// starts where the task text does. Without a grip the slot sits just
		// right of the color strip.
		--task-row-icon-slot: 18px;
		--task-row-icon-left: calc(var(--task-strip-width) + 2px);
		--task-row-icon-gap: max(
			2px,
			calc(var(--task-line-base-padding-left) - var(--task-row-icon-left) - var(--task-row-icon-slot))
		);
		position: relative;
		overflow: hidden;
		background: var(--background-primary);
		border-radius: var(--radius-s);
		border: var(--border-width) solid var(--background-modifier-border);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
		transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;

		&::before {
			content: "";
			position: absolute;
			inset: 0 auto 0 0;
			width: var(--task-strip-width);
			background: var(--task-accent);
		}

		&.has-drag-handle {
			--task-line-base-padding-left: calc(var(--task-strip-width) + var(--task-grip-hit-width));
			--task-row-icon-left: calc(
				var(--task-strip-width) + var(--task-grip-gap-before)
				+ (var(--task-grip-icon-size) - var(--task-row-icon-slot)) / 2
			);
		}

		// Phones have no grip (SPEC 0062); a tablet with a trackpad keeps it.
		@media not all and (any-pointer: fine) {
			&.has-drag-handle.grip-fine-pointer-only {
				--task-grip-display: none;
				--task-line-base-padding-left: calc(var(--task-strip-width) + var(--size-4-2));
				--task-row-icon-left: calc(var(--task-strip-width) + 2px);
			}
		}

		&:hover {
			border-color: color-mix(in srgb, var(--text-muted) 45%, var(--background-modifier-border));
			box-shadow: 0 8px 22px rgba(0, 0, 0, 0.08);
			transform: translateY(-1px);
		}

		&.is-dragging {
			opacity: 0.15;
		}

		// Touch long-presses lift the card (SPEC 0062): no iOS callout, link
		// preview, or text selection. Text is selected in the editor instead.
		@media (pointer: coarse) {
			&:not(.is-readonly) {
				-webkit-touch-callout: none;
				-webkit-user-select: none;
				user-select: none;
			}
		}

		&.is-readonly {
			cursor: pointer;

			&:focus-visible {
				outline: 2px solid var(--background-modifier-border-focus);
				outline-offset: 2px;
			}
		}

		.static-status-marker {
			display: flex;
			justify-content: center;
			align-items: center;
			width: 20px;
			height: 20px;

			&.usesStatusMarker {
				color: var(--text-normal);
			}
		}

		&.is-selected {
			border-color: var(--interactive-accent);
			background: color-mix(in srgb, var(--interactive-accent) 8%, var(--background-primary));
		}

		.task-row-content {
			min-width: 0; // Allow text to wrap properly

			.content-preview {
				min-height: var(--task-content-line-height);

				&:focus {
					box-shadow: 0 0 0 3px
						var(--background-modifier-border-focus);
				}
			}
		}

		// Icon button styling
		.icon-button {
			display: flex;
			justify-content: center;
			align-items: center;
			width: 20px;
			height: 20px;
			padding: 0;
			border: none;
			background: transparent;
			cursor: pointer;
			border-radius: var(--radius-s);
			transition: opacity 0.2s ease;
			box-shadow: none;
			overflow: visible;

			&:hover,
			&:active {
				background: transparent;
				box-shadow: none;
			}

			&:focus-visible {
				outline: 2px solid var(--background-modifier-border-focus);
				outline-offset: 2px;
			}

			&.select-task {
				&:hover :global(svg) {
					opacity: 0.8 !important;
					color: var(--interactive-accent);
				}

				&.is-selected :global(svg) {
					color: var(--interactive-accent);
				}
			}

			&.pin-marker :global(svg) {
				color: var(--interactive-accent);
			}

			&.pin-marker:hover :global(svg) {
				opacity: 1 !important;
			}

			&.usesStatusMarker {
				color: var(--text-normal);
			}

		}

		.task-footer {
			border-top: var(--border-width) solid
				var(--background-modifier-border);
			padding: var(--task-footer-block-padding) var(--size-4-2) var(--task-footer-block-padding) var(--task-line-base-padding-left);
			font-size: var(--font-ui-smaller);
			line-height: var(--task-footer-line-height);
			display: flex;
			align-items: center;
			min-height: 0;

			.go-to-file-button {
				display: inline-flex;
				align-items: center;
				justify-content: flex-start;
				gap: var(--size-2-1);
				width: auto;
				max-width: 100%;
				padding: 0;
				min-height: 0;
				height: auto;
				border: none;
				background: transparent;
				cursor: pointer;
				text-align: left;
				box-shadow: none;
				transition: opacity 0.2s ease;
				border-radius: var(--radius-s);
				font: inherit;
				line-height: inherit;

				&:hover {
					background: transparent;
					box-shadow: none;

					:global(svg) {
						opacity: 1 !important;
						color: var(--interactive-accent);
					}

					.file-path {
						color: var(--interactive-accent);
					}
				}

				&:focus-visible {
					outline: 2px solid var(--background-modifier-border-focus);
					outline-offset: 2px;
				}

				.file-path {
					margin: 0;
					color: var(--text-muted);
					transition: color 0.2s ease;
					overflow-wrap: anywhere;
					white-space: normal;
					min-width: 0;
					line-height: inherit;
				}
			}

			.go-to-file-button :global(svg) {
				width: 1em;
				height: 1em;
			}

			&.has-row-action {
				padding-left: var(--task-row-icon-left);

				.go-to-file-button {
					gap: var(--task-row-icon-gap);
				}

				.go-to-file-button :global(svg) {
					flex: 0 0 auto;
					margin-inline: calc((var(--task-row-icon-slot) - 1em) / 2);
				}
			}
		}

		.task-tags {
			display: flex;
			flex-wrap: wrap;
			gap: var(--size-2-1);
			padding: 0 var(--size-4-2) var(--size-4-2) var(--task-line-base-padding-left);
			margin-top: calc(-1 * var(--size-2-2));

			span {
				background-color: var(--background-secondary);
				color: var(--text-muted);
				border: 1px solid var(--background-modifier-border);
				border-radius: var(--radius-s);
				padding: 1px 5px;
				font-size: var(--font-ui-smaller);
				line-height: 1.1;
				display: inline-flex;
				align-items: center;
				transition: color 0.15s ease, border-color 0.15s ease;

				&:hover {
					color: var(--text-normal);
					border-color: var(--text-muted);
				}

				:global(.cm-formatting-hashtag) {
					color: var(--text-accent) !important;
					font-weight: var(--font-medium);
					margin-right: 1px;
				}
				:global(.cm-hashtag-end) {
					color: inherit !important;
				}
			}
		}

		.task-properties-debug {
			padding: var(--size-2-3) var(--size-4-2) var(--size-2-3) var(--task-line-base-padding-left);
			border-top: var(--border-width) solid var(--background-modifier-border);
			background-color: var(--background-secondary-alt);
			font-size: var(--font-ui-smaller);
			overflow-x: auto;

			pre {
				margin: 0;
			}
		}

		.task-properties {
			display: flex;
			flex-wrap: wrap;
			gap: var(--size-2-2);
			padding: var(--task-footer-block-padding) var(--size-4-2) var(--task-footer-block-padding) var(--task-line-base-padding-left);
			border-top: var(--border-width) solid var(--background-modifier-border);
			font-size: var(--font-ui-smaller);
			line-height: var(--task-footer-line-height);
		}

		.task-date-properties {
			align-items: center;
		}

		.task-date-properties :global(.task-date-fields) {
			flex-basis: 100%;
		}

		.row-action-content {
			display: flex;
			flex: 1 1 auto;
			flex-wrap: wrap;
			align-items: center;
			gap: var(--size-2-2);
			min-width: 0;
		}

		.task-properties.has-row-action {
			flex-wrap: nowrap;
			align-items: flex-start;
			gap: var(--task-row-icon-gap);
			padding-left: var(--task-row-icon-left);
		}

		.row-action {
			display: inline-flex;
			flex: 0 0 var(--task-row-icon-slot);
			align-items: center;
			justify-content: center;
			width: var(--task-row-icon-slot);
			height: var(--task-row-icon-slot);
			min-height: 0;
			margin: 0;
			padding: 0;
			border: 0;
			border-radius: var(--radius-s);
			box-shadow: none;
			background: transparent;
			color: var(--text-faint);
			cursor: pointer;

			&:hover {
				background: var(--background-modifier-hover);
				color: var(--text-normal);
			}

			&:focus-visible {
				outline: 2px solid var(--background-modifier-border-focus);
				outline-offset: 1px;
			}
		}

		// Chips and an empty row line up with the 18px button.
		.has-row-action .row-action-content {
			min-height: var(--task-row-icon-slot);
		}

		// The row icons already separate the metadata rows, so only the first
		// row keeps the divider under the card body. Rows with a button are
		// never hidden, so the row before one is always visible.
		:is(.task-properties, .task-properties-debug) + .has-row-action {
			border-top: none;
		}

		.task-property {
			display: inline-flex;
			align-items: baseline;
			gap: var(--size-2-1);
			padding: 0 var(--size-2-2);
			border-radius: var(--radius-s);
			background-color: var(--background-secondary-alt);
			line-height: inherit;
		}

		.task-property-label {
			color: var(--text-muted);
			text-transform: uppercase;
			font-size: var(--font-smallest);
			letter-spacing: 0.02em;
		}

		.task-property.dataview-property .task-property-label {
			text-transform: none;
			letter-spacing: 0;
		}

		.task-property-icon {
			font-size: inherit;
			line-height: 1;
		}

		.task-property-value {
			color: var(--text-normal);
		}
	}

	:global(.task-row-content img) {
		max-width: 100%;
		max-height: 160px;
		object-fit: contain;
	}

	:global(.task-row-content code) {
		white-space: pre-wrap;
	}

	:global(.task-row-content .content-preview),
	:global(.task-row-content .content-preview > ul),
	:global(.task-row-content .content-preview > ul > li),
	:global(.task-row-content .content-preview > ul > li > p) {
		margin: 0;
	}

	:global(.task .task-row-content .content-preview > ul) {
		padding-left: 0 !important;
		margin: 0 !important;
		list-style: none !important;
	}

	:global(.task-row-content .content-preview .task-list-item) {
		min-width: 0;
		word-break: break-word;
		padding-left: 0 !important;
		list-style-type: none !important;
	}

	:global(.task-row-content input.task-nested-checkbox) {
		pointer-events: none;
	}

	:global(.task-row-content .content-preview .task-list-item > input[type="checkbox"].task-primary-checkbox),
	:global(.task-row-content .content-preview .task-list-item > p > input[type="checkbox"].task-primary-checkbox) {
		display: none !important;
	}

	:global(.task-row-content .content-preview .task-list-item > *:not(input[type="checkbox"])) {
		min-width: 0;
	}

	.task-progress-wrapper {
		display: flex;
		align-items: center;
		gap: var(--size-4-2);
		margin-top: var(--size-2-2);
		margin-bottom: var(--size-2-1);

		&.is-complete {
			.task-progress-bar {
				background-color: hsl(140, 75%, 45%);
				background-image: linear-gradient(90deg, hsl(140, 75%, 40%) 0%, hsl(140, 75%, 50%) 100%);
				box-shadow: 0 0 6px hsl(140, 75%, 45%, 0.3);
			}
			.task-progress-text {
				color: hsl(140, 75%, 45%);
				font-weight: var(--font-bold);
			}
		}
	}

	.task-progress-bar-container {
		flex: 1;
		height: 6px;
		background-color: var(--background-modifier-border);
		border-radius: 3px;
		overflow: hidden;
		box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.05);
	}

	.task-progress-bar {
		height: 100%;
		background-color: var(--interactive-accent);
		background-image: linear-gradient(
			90deg,
			hsla(var(--accent-h, 210), var(--accent-s, 75%), calc(var(--accent-l, 50%) - 5%), 0.95) 0%,
			var(--interactive-accent) 100%
		);
		border-radius: 3px;
		transition: width 0.4s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.3s ease, background-image 0.3s ease;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
	}

	.task-progress-text {
		font-size: var(--font-ui-smaller);
		color: var(--text-muted);
		font-weight: var(--font-medium);
		white-space: nowrap;
		transition: color 0.3s ease;
	}

	/* Hide completed: shown on hover/focus on desktop, always while on or on mobile. */
	.progress-toggle {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 24px;
		height: 20px;
		padding: 0;
		background: transparent;
		border: none;
		box-shadow: none;
		color: var(--text-faint);
		cursor: pointer;
		border-radius: var(--radius-s);
		opacity: 0;
		transition: opacity 0.15s ease, color 0.15s ease, background-color 0.15s ease;

		&:hover {
			color: var(--text-normal);
			background-color: var(--background-modifier-hover);
		}

		/* Pressed: a filled chip, like Obsidian's active toolbar toggles. */
		&.active,
		&.active:hover {
			color: var(--interactive-accent);
			background-color: color-mix(in srgb, var(--interactive-accent) 15%, transparent);
			box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--interactive-accent) 35%, transparent);
		}
	}

	.task:hover .progress-toggle,
	.task:focus-within .progress-toggle,
	.progress-toggle.active,
	.progress-toggle.always-visible {
		opacity: 1;
	}

	/* Sub-bullet-only cards: the divider marks where the card's details start. */
	.task-fold-divider {
		flex: 1;
		height: 1px;
		background-color: var(--background-modifier-border);
	}

	/* Folded: Obsidian's own folded-content marker; clicking it unfolds. */
	.task-fold-ellipsis {
		padding: 0 var(--size-2-2);
		border-radius: var(--radius-s);
		color: var(--text-muted);
		line-height: 1;
		cursor: pointer;

		&:hover {
			color: var(--text-normal);
			background-color: var(--background-modifier-hover);
		}
	}

	// Table cards: date and subtask actions on their own row (SPEC 0060).
	.card-action-row {
		display: flex;
		align-items: center;
		gap: var(--size-2-1);
		padding: var(--size-2-1) var(--size-4-2) var(--size-2-1) calc(var(--task-line-base-padding-left) - 4px);
	}

	// Kept mounted so the single date editor can open in place.
	.task-date-properties.is-empty {
		display: none;
	}

	// Dense list cards (SPEC 0055): one divider per card, no interior lines,
	// and the toolbar on the task line.
	.task.dense {
		.task-properties,
		.task-properties-debug {
			border-top: none;
		}
	}

	.dense-toolbar {
		display: inline-flex;
		align-items: center;
		gap: var(--size-2-1);
	}

	.card-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		min-height: 0;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: var(--radius-s);
		box-shadow: none;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;

		&:hover {
			background: var(--background-modifier-hover);
			color: var(--text-normal);
		}

		&:focus-visible {
			outline: 2px solid var(--background-modifier-border-focus);
			outline-offset: 1px;
		}
	}
</style>
