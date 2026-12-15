<!-- Without `taskActions` the row is read-only (embedded boards, SPEC 0057):
     a static marker, and no editor, drag, or delete. -->
<script lang="ts">
	import { getContext, onDestroy } from "svelte";
	import { Modal, Component, Keymap, MarkdownRenderer, Notice, Platform, type App } from "obsidian";
	import { newSubtaskRowText, type TaskActions } from "../tasks/actions";
	import {
		getSourceNodePreview,
		getRawListItemText,
		parseSourceTaskLine,
	} from "../tasks/source_block";
	import type { TreeItem } from "../tasks/task_tree";
	import type { Task } from "../tasks/task";
	import MarkdownBodyEditor from "./MarkdownBodyEditor.svelte";
	import MobileEditorSheet from "./MobileEditorSheet.svelte";
	import { editableMarkdownSource, type MarkdownSource } from "../tasks/markdown_source";
	import TaskLineRow from "./TaskLineRow.svelte";
	import TaskSourceStatusButton from "./TaskSourceStatusButton.svelte";
	import TaskStatusMarker from "./TaskStatusMarker.svelte";
	import Icon from "./icon.svelte";
	import { subtaskDraggingStore } from "../dnd/store";
	import { dropZone, type DropPoint, type DropZoneAdapter } from "../dnd/drop_zone";
	import { hasTextSelectionWithin, setRowDragImage } from "./task_drag";
	import { touchDrag, type TouchDragSource } from "../dnd/touch_drag";
	import { SUBTASK_DELETE_CONFIRMATION, type SubtaskDeleteConfirmation } from "../settings/subtask_delete_confirmation";

	const getDeleteConfirmation = getContext<(() => SubtaskDeleteConfirmation | undefined) | undefined>(SUBTASK_DELETE_CONFIRMATION);

	export let app: App;
	export let task: Task;
	export let taskActions: TaskActions | undefined = undefined;
	export let node: TreeItem;
	/**
	 * SPEC 0070: set on a pointer row, the column its moved subtask sits in.
	 * The row is read-only and faded, with a chip naming that column.
	 */
	export let pointerLabel: string | undefined = undefined;
	export let isSelectionMode = false;
	export let depth = 0;
	/** Fades the row (and its nested rows) out before Hide completed drops it. */
	export let fadingOut = false;
	/** #253: when true, the freshly inserted row opens its editor immediately. */
	export let autoEdit = false;
	export let onAutoEditHandled: (() => void) | undefined = undefined;
	let editTarget: {
		id: string;
		row: number;
		source?: MarkdownSource;
		initialContent: string;
		/** Task-kind rows edit the checkbox body; its marker is re-attached on save (#253). */
		bodyMode: boolean;
		/** A fresh subtask pre-selects its default text so typing replaces it (#253). */
		selectDefault: boolean;
	} | null = null;
	let draftContent = "";

	let isDragging = false;
	let rowEl: HTMLDivElement | undefined;
	// SPEC 0062: a mouse drags from the grip; touch and pen long-press anywhere
	// on the row, which wins over its card.
	$: dragEnabled = !editTarget && !readonly;
	const touchSource: TouchDragSource = {
		canDrag: () => dragEnabled,
		start: () => beginDrag(),
		end: () => endDrag(),
	};
	let isDraggedOver = false;
	let dropBefore = false;
	let dropAfter = false;
	let dragIndicatorDepth = depth;

	let previewContainerEl: HTMLDivElement | undefined;
	let markdownComponent: Component | undefined;

	$: isListItem = node.kind === "task" || (node.source ? !!node.source.listPrefix : getRawListItemText(node) !== null);
	$: previewText = getSourceNodePreview(node);
	$: readonly = taskActions === undefined;

	$: if (!$subtaskDraggingStore) {
		isDraggedOver = false;
		dropBefore = false;
		dropAfter = false;
	}

	let autoEditHandled = false;
	// #253: a freshly inserted subtask opens its editor immediately, so the
	// title can be typed without clicking the placeholder preview first.
	$: if (autoEdit && !autoEditHandled) {
		autoEditHandled = true;
		startEditing();
		onAutoEditHandled?.();
	}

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
		const path = e?.composedPath() || [];
		const currentTarget = e?.currentTarget;
		for (const element of path) {
			if (!(element instanceof HTMLElement)) {
				continue;
			}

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
		// A mouseup that finishes selecting the row's text leaves it for copying.
		if (e?.type === "mouseup" && hasTextSelectionWithin(rowEl)) {
			return;
		}

		startEditing();
	}

	function startEditing() {
		if (editTarget || readonly) return;
		draftContent = task.getSourceNodeEditContent(node);
		const bodyMode = node.kind === "task" && !!node.source;
		editTarget = {
			id: task.id,
			row: node.rowIndex,
			source: node.source ? editableMarkdownSource(node.source) : undefined,
			initialContent: draftContent,
			bodyMode,
			selectDefault: bodyMode && draftContent === newSubtaskRowText
				&& parseSourceTaskLine(node.rawLine)?.status === " ",
		};
	}

	async function save(content: string) {
		if (!editTarget || !taskActions) return;
		await taskActions.updateSourceBlockRow(editTarget.id, editTarget.row, content, editTarget.source, editTarget.bodyMode);
	}

	async function renderMarkdown() {
		if (!previewContainerEl) return;

		if (markdownComponent) {
			markdownComponent.unload();
		}

		previewContainerEl.empty();
		markdownComponent = new Component();

		await MarkdownRenderer.render(
			app,
			previewText,
			previewContainerEl,
			task.path,
			markdownComponent
		);

		setupLinkHandlers();
		postProcessRenderedContent();
	}

	function setupLinkHandlers() {
		if (!previewContainerEl) return;

		const internalLinks = previewContainerEl.querySelectorAll("a.internal-link");

		internalLinks.forEach((link) => {
			const anchorEl = link as HTMLAnchorElement;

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

	function postProcessRenderedContent() {
		if (!previewContainerEl) return;

		function stopPropagation(e: Event) {
			e.stopPropagation();
		}

		previewContainerEl.querySelectorAll('a:not(.internal-link)').forEach((a) => {
			const anchor = a as HTMLAnchorElement;
			anchor.target = '_blank';
			anchor.rel = 'noopener noreferrer';
			anchor.addEventListener('click', stopPropagation);
			anchor.addEventListener('keypress', stopPropagation);
		});

		previewContainerEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach(input => {
			input.disabled = true;
			input.tabIndex = -1;
		});
		if (node.kind === "task") {
			previewContainerEl.querySelector(":scope > ul > li.task-list-item > input.task-list-item-checkbox, :scope > ul > li.task-list-item > p > input.task-list-item-checkbox")?.remove();
		}
		// The row owns its marker. Unwrap only this item's generated list container
		// so host list/LI indentation cannot add a second gap before its text.
		if (isListItem) {
			const list = previewContainerEl.querySelector(":scope > ul, :scope > ol");
			const item = list?.firstElementChild;
			if (list?.children.length === 1 && item?.tagName === "LI") {
				item.querySelectorAll(":scope > .list-bullet, :scope > p > .list-bullet").forEach(marker => marker.remove());
				list.replaceWith(...Array.from(item.childNodes));
			}
		}

		// Remove heavy/interactive embeds that don't work well in small cards
		previewContainerEl.querySelectorAll('iframe, audio, video').forEach((el) => {
			el.remove();
		});
	}

	let lastRenderedMarkdownKey = "";
	// The element rendered into. Switching branches (editing, or a row that
	// stops or starts being a pointer, SPEC 0070) binds a fresh, empty one,
	// which needs rendering even when the text is unchanged.
	let lastRenderedContainer: HTMLDivElement | undefined;
	$: if (editTarget) lastRenderedMarkdownKey = "";
	$: if (previewText && previewContainerEl && !editTarget) {
		const markdownKey = JSON.stringify({
			source: previewText,
			path: task.path,
		});
		if (markdownKey !== lastRenderedMarkdownKey || previewContainerEl !== lastRenderedContainer) {
			lastRenderedMarkdownKey = markdownKey;
			lastRenderedContainer = previewContainerEl;
			void renderMarkdown();
		}
	}

	onDestroy(() => {
		if (markdownComponent) {
			markdownComponent.unload();
		}
	});

	function handlePreviewKeydown(e: KeyboardEvent) {
		if (e.key === "Enter" || e.key === " ") {
			if (eventHasInteractiveTarget(e)) {
				return;
			}
			e.preventDefault();
			startEditing();
		}
	}

	class ConfirmDeleteSubtaskModal extends Modal {
		private dismissed = false;

		constructor(
			app: App,
			private readonly subtaskText: string,
			private readonly onConfirm: () => Promise<void>,
			private readonly deleteConfirmation: SubtaskDeleteConfirmation | undefined,
		) {
			super(app);
		}

		onOpen() {
			this.contentEl.addClass("task-list-kanban-confirm-modal");
			this.contentEl.createEl("h2", { text: "Delete subtask?" });
			this.contentEl.createEl("p", {
				text: `Are you sure you want to delete "${this.subtaskText}" and all its nested items? This action cannot be undone.`,
			});
			let skipCheckbox: HTMLInputElement | undefined;
			if (this.deleteConfirmation) {
				const label = this.contentEl.createEl("label", { cls: "subtask-delete-preference" });
				skipCheckbox = label.createEl("input", { type: "checkbox", cls: "subtask-delete-checkbox" });
				label.createSpan({ text: "Don't ask again for this board" });
			}

			const actions = this.contentEl.createDiv({ cls: "confirm-modal-actions" });
			const cancelButton = actions.createEl("button", { text: "Cancel" });
			cancelButton.addEventListener("click", () => this.close());

			const deleteButton = actions.createEl("button", { text: "Delete", cls: "mod-warning" });
			deleteButton.addEventListener("click", () => {
				void (async () => {
					deleteButton.disabled = cancelButton.disabled = true;
					if (skipCheckbox) skipCheckbox.disabled = true;
					try {
						if (skipCheckbox?.checked && this.deleteConfirmation) {
							try {
								await this.deleteConfirmation.skip();
							} catch {
								new Notice("Could not save subtask delete confirmation preference. Nothing was deleted. Please try again.");
								return;
							}
						}
						if (this.dismissed) return;
						await this.onConfirm();
						this.close();
					} catch (error) {
						showDeleteError(error);
					} finally {
						deleteButton.disabled = cancelButton.disabled = false;
						if (skipCheckbox) skipCheckbox.disabled = false;
					}
				})();
			});
			window.requestAnimationFrame(() => cancelButton.focus());
		}

		onClose() {
			this.dismissed = true;
			this.contentEl.empty();
		}
	}

	function handleDeleteClick() {
		const actions = taskActions;
		if (!actions) return;
		const deleteConfirmation = getDeleteConfirmation?.();
		const id = task.id;
		const rowIndex = node.rowIndex;
		const deleteRow = () => actions.deleteSourceBlockRow(id, rowIndex);
		if (deleteConfirmation?.isRequired() === false) {
			void deleteRow().catch(showDeleteError);
			return;
		}
		const text = node.kind === "task" ? node.content : node.rawLine.trim();
		new ConfirmDeleteSubtaskModal(app, text, deleteRow, deleteConfirmation).open();
	}

	function showDeleteError(error: unknown) {
		new Notice(`Could not delete subtask: ${error instanceof Error ? error.message : String(error)}`);
	}

	function beginDrag() {
		isDragging = true;
		const rowIndex = node.rowIndex;
		subtaskDraggingStore.set({
			taskId: task.id,
			draggedRowIndex: rowIndex,
			draggedIndentation: node.indentation,
			canDropOnColumn: (column) => task.acceptsSubtaskRowDrop(rowIndex, column),
		});
	}

	function endDrag() {
		isDragging = false;
		subtaskDraggingStore.set(null);
	}

	function handleDragStart(e: DragEvent) {
		e.stopPropagation();
		if (editTarget || readonly) {
			e.preventDefault();
			return;
		}
		setRowDragImage(e, rowEl);
		beginDrag();
		if (e.dataTransfer) {
			e.dataTransfer.setData("text/plain", `${task.id}:${node.rowIndex}`);
			e.dataTransfer.dropEffect = "move";
		}
	}

	function handleDragEnd(e: DragEvent) {
		e.stopPropagation();
		endDrag();
	}

	// Rows of the same card take a dragged subtask. A nested row sits inside
	// its parent's zone and wins over it (SPEC 0062).
	const rowZone: DropZoneAdapter = {
		accepts: () =>
			!readonly &&
			$subtaskDraggingStore?.taskId === task.id &&
			$subtaskDraggingStore.draggedRowIndex !== node.rowIndex,
		over: (point, zone) => showDropIndicator(point, zone),
		leave: () => {
			isDraggedOver = false;
			dropBefore = false;
			dropAfter = false;
		},
		drop: () => handleDrop(),
	};

	function showDropIndicator(point: DropPoint, zone: HTMLElement) {
		isDraggedOver = true;

		const rect = zone.getBoundingClientRect();
		const relativeY = point.y - rect.top;
		dropBefore = relativeY < rect.height / 2;
		dropAfter = !dropBefore;

		const mouseX = point.x - rect.left;
		const hoveredRowDepth = depth;
		const maxDepth = dropBefore ? hoveredRowDepth : hoveredRowDepth + 1;
		// Depth steps are 26px from the left padding, which is wider when the
		// card shows drag grips (SPEC 0062); measure it from this row's marker.
		const marker = rowEl?.querySelector(":scope > .task-line-row > .task-line-marker");
		const markerLeft = marker ? marker.getBoundingClientRect().left - rect.left - depth * 26 : 16;
		dragIndicatorDepth = Math.min(maxDepth, Math.max(1, Math.floor((mouseX - markerLeft - 4) / 26)));
	}

	function handleDrop() {
		if (!taskActions || !$subtaskDraggingStore || $subtaskDraggingStore.taskId !== task.id) return;
		isDraggedOver = false;

		const draggedRowIndex = $subtaskDraggingStore.draggedRowIndex;
		subtaskDraggingStore.set(null);

		const position = dropBefore ? "before" : "after";
		taskActions.moveSourceBlockRow(
			task.id,
			draggedRowIndex,
			node.rowIndex,
			position,
			dragIndicatorDepth,
		).catch((error: unknown) => {
			new Notice(`Could not move subtask: ${error instanceof Error ? error.message : String(error)}`);
		});
		dropBefore = false;
		dropAfter = false;
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="source-row"
	class:is-ignored-task={node.kind === "task" && task.sourceTaskVisibility(node) === "ignored"}
	class:is-pointer={pointerLabel !== undefined}
	class:is-source-list-item={isListItem}
	class:is-dragging={isDragging}
	class:is-fading-out={fadingOut}
	class:is-dragged-over={isDraggedOver}
	class:drop-before={isDraggedOver && dropBefore}
	class:drop-after={isDraggedOver && dropAfter}
	style:--drag-indicator-depth={dragIndicatorDepth}
	bind:this={rowEl}
	use:touchDrag={readonly ? undefined : touchSource}
	use:dropZone={readonly ? undefined : rowZone}
>
	<TaskLineRow {depth} hasActions={true} dragHandle={!readonly || pointerLabel !== undefined} {dragEnabled}
		onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
		<svelte:fragment slot="marker">
			{#if !editTarget && node.kind === "task" && taskActions}
				<TaskSourceStatusButton
					{task}
					{taskActions}
					{node}
				/>
			{:else if node.kind === "task"}
				<span
					class="source-row-static-status"
					class:is-done={task.isSourceTaskStatusDone(node.status)}
					class:usesStatusMarker={node.status !== " "}
				>
					<TaskStatusMarker status={node.status} isDone={task.isSourceTaskStatusDone(node.status)} size={16} />
				</span>
			{:else if !editTarget && isListItem}
				<span class="source-row-list-marker" aria-hidden="true">{node.source?.listPrefix.trim().match(/^\d/) ? node.source.listPrefix.trim() : "•"}</span>
			{/if}
		</svelte:fragment>
		{#if editTarget && !Platform.isMobile}
			<MarkdownBodyEditor
				initialContent={editTarget.initialContent}
				selectOnMount={editTarget.selectDefault}
				onSave={save}
				onClose={() => editTarget = null}
			/>
		{:else if pointerLabel !== undefined}
			<div class="source-row-pointer">
				<div class="source-row-preview markdown-rendered is-readonly" bind:this={previewContainerEl}></div>
				<span class="source-row-pointer-chip">→ {pointerLabel}</span>
			</div>
		{:else if readonly}
			<div class="source-row-preview markdown-rendered is-readonly" bind:this={previewContainerEl}></div>
		{:else}
			<div
				role="button"
				tabindex="0"
				class="source-row-preview markdown-rendered"
				bind:this={previewContainerEl}
				on:mouseup={handleFocus}
				on:keydown={handlePreviewKeydown}
			></div>
		{/if}
		<svelte:fragment slot="actions">
			{#if !isSelectionMode && !editTarget && !readonly}
				<button
					type="button"
					class="delete-subtask-btn"
					aria-label="Delete subtask"
					title="Delete subtask"
					on:click|stopPropagation={handleDeleteClick}
				>
					<Icon name="lucide-x" size={14} opacity={0.6} />
				</button>
			{/if}
		</svelte:fragment>
	</TaskLineRow>
	<slot />
</div>

{#if editTarget && Platform.isMobile}
	<MobileEditorSheet
		title={node.kind === "task" ? "Edit subtask" : "Edit note"}
		context={task.path}
		bind:content={draftContent}
		selectContentOnMount={editTarget.selectDefault}
		onSave={() => save(draftContent)}
		onClose={() => editTarget = null}
	/>
{/if}

<style lang="scss">
	.source-row {
		--source-row-line-height: 1.3;
		position: relative;

		&.is-dragging {
			opacity: 0.4;
		}

		&.is-fading-out {
			opacity: 0;
			pointer-events: none;
			/* Timings come from the card (task.svelte), which also removes the row. */
			transition: opacity var(--subtask-fade-duration, 350ms) cubic-bezier(0.215, 0.61, 0.355, 1)
				var(--subtask-fade-hold, 0ms);
		}

		&.drop-before::before,
		&.drop-after::before {
			content: "";
			position: absolute;
			left: calc(var(--task-line-base-padding-left, 20px) + (var(--drag-indicator-depth, 0) * var(--task-line-indent-step, 26px)));
			right: 8px;
			height: 2px;
			background: var(--interactive-accent);
			pointer-events: none;
		}

		&.drop-before::after,
		&.drop-after::after {
			content: "";
			position: absolute;
			left: calc(var(--task-line-base-padding-left, 20px) + (var(--drag-indicator-depth, 0) * var(--task-line-indent-step, 26px)) - 8px);
			width: 10px;
			height: 10px;
			border-radius: 999px;
			background: var(--interactive-accent);
			pointer-events: none;
		}

		&.drop-before::before {
			top: -1px;
		}

		&.drop-before::after {
			top: -5px;
		}

		&.drop-after::before {
			bottom: -1px;
		}

		&.drop-after::after {
			bottom: -5px;
		}
	}

	.delete-subtask-btn {
		display: flex;
		justify-content: center;
		align-items: center;
		width: 20px;
		height: 20px;
		padding: 0;
		border: none;
		background: transparent;
		cursor: pointer;
		color: var(--text-muted);
		opacity: 0;
		transition: opacity 0.15s ease, color 0.15s ease;
		box-shadow: none;

		&:hover {
			color: var(--text-error, var(--text-accent));
			background: transparent;
			box-shadow: none;
		}
	}

	.source-row:hover .delete-subtask-btn {
		opacity: 0.8;
	}

	.delete-subtask-btn:hover {
		opacity: 1 !important;
	}

	.source-row-preview {
		display: block;
		width: 100%;
		height: auto;
		min-height: var(--task-line-row-height, 1.5rem);
		appearance: none;
		padding: 0;
		border: none;
		background: transparent;
		box-shadow: none;
		color: var(--text-normal);
		font: inherit;
		line-height: var(--source-row-line-height);
		text-align: left;
		white-space: normal;
		overflow-wrap: anywhere;
		cursor: text;

		&:hover,
		&:active {
			background: transparent;
			box-shadow: none;
		}

		&:focus-visible {
			outline: 2px solid var(--background-modifier-border-focus);
			outline-offset: 2px;
		}
	}

	.source-row-preview.is-readonly {
		cursor: inherit;
	}

	.source-row-static-status {
		display: flex;
		justify-content: center;
		align-items: center;
		width: 20px;
		height: 20px;

		&.usesStatusMarker {
			color: var(--text-normal);
		}

		&.is-done :global(svg) {
			color: var(--interactive-accent);
		}
	}

	.source-row-list-marker {
		display: inline-block;
		min-width: 20px;
		text-align: center;
		color: var(--text-muted);
	}

	.is-ignored-task .source-row-preview {
		color: var(--text-normal);
	}

	.source-row.is-pointer {
		opacity: 0.55;
	}

	.source-row-pointer {
		display: flex;
		align-items: flex-start;
		gap: var(--size-2-2);

		.source-row-preview {
			flex: 1 1 auto;
			min-width: 0;
		}
	}

	.source-row-pointer-chip {
		flex: none;
		padding: 0 var(--size-2-2);
		border-radius: var(--radius-s);
		background: var(--background-modifier-hover);
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
		line-height: var(--task-line-row-height, 1.5rem);
		white-space: nowrap;
	}
</style>
