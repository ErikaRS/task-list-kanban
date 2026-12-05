/**
 * A task card is draggable only while neither of its editors is active.
 *
 * Native drag events from selected editor text bubble to the card, so this
 * guard must also be checked by the card's dragstart handler—not just exposed
 * through the `draggable` attribute.
 */
export function canStartTaskDrag({
	isEditing,
	isMobileEditing,
}: {
	isEditing: boolean;
	isMobileEditing: boolean;
}): boolean {
	return !isEditing && !isMobileEditing;
}

/**
 * Whether the whole card or subtask row is the native drag source. With a
 * mouse only the grip drags (SPEC 0062 Phase 1); mobile keeps whole-row native
 * drag until the touch-drag controller (Phase 2) replaces it.
 */
export function dragsFromWholeRow(isMobile: boolean): boolean {
	return isMobile;
}

/**
 * A drag that starts on the grip shows the whole card or row under the
 * pointer, held where it was grabbed, so it looks like dragging the card.
 */
export function setRowDragImage(e: DragEvent, rowEl: HTMLElement | undefined): void {
	if (!e.dataTransfer || !rowEl || e.currentTarget === rowEl) return;
	const rect = rowEl.getBoundingClientRect();
	e.dataTransfer.setDragImage(rowEl, e.clientX - rect.left, e.clientY - rect.top);
}

/**
 * True when the document has a non-empty text selection that starts or ends
 * inside `el`. A mouseup that finishes selecting card text must not open the
 * editor, so the text can be copied (SPEC 0062).
 */
export function hasTextSelectionWithin(el: Element | undefined): boolean {
	const selection = el?.ownerDocument.getSelection();
	if (!el || !selection || selection.isCollapsed || selection.toString() === "") return false;
	return (
		(selection.anchorNode !== null && el.contains(selection.anchorNode)) ||
		(selection.focusNode !== null && el.contains(selection.focusNode))
	);
}
