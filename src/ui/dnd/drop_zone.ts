/**
 * Shared drop targets for mouse and touch dragging (SPEC 0062).
 *
 * Each target registers an adapter with `use:dropZone`. Native HTML5 drag
 * events call it with the pointer position; the touch-drag controller calls it
 * from its own hit test through `findDropZone`. Either way a drop runs the same
 * code, so mouse and touch drops can't drift apart.
 */

export interface DropPoint {
	x: number;
	y: number;
}

export interface DropZoneAdapter {
	/** Whether the current drag (from the drag stores) can drop here. */
	accepts(point: DropPoint, zone: HTMLElement): boolean;
	/** The drag is over this zone: show the highlight or insertion marker. */
	over(point: DropPoint, zone: HTMLElement): void;
	/** The drag left this zone, or ended elsewhere. */
	leave(): void;
	drop(point: DropPoint, zone: HTMLElement): void | Promise<void>;
}

const zones = new WeakMap<Element, ResolvedDropZone>();

const pointOf = (e: DragEvent): DropPoint => ({ x: e.clientX, y: e.clientY });

/**
 * Registers `node` as a drop target. Pass `undefined` for a read-only target
 * (embedded boards): it registers nothing and handles no events.
 */
export function dropZone(node: HTMLElement, adapter: DropZoneAdapter | undefined) {
	let current = adapter;
	const register = () => {
		if (current) zones.set(node, { zone: node, adapter: current });
		else zones.delete(node);
	};
	register();

	// Accepting zones claim the event, so outer zones don't also handle it:
	// a manual-reorder slot before its cell, a subtask row before its card.
	function onDragOver(e: DragEvent) {
		if (!current?.accepts(pointOf(e), node)) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
		current.over(pointOf(e), node);
	}

	function onDragLeave(e: DragEvent) {
		// Moving onto a child isn't leaving the zone.
		if (e.relatedTarget instanceof Node && node.contains(e.relatedTarget)) return;
		current?.leave();
	}

	function onDrop(e: DragEvent) {
		if (!current?.accepts(pointOf(e), node)) return;
		e.preventDefault();
		e.stopPropagation();
		void current.drop(pointOf(e), node);
	}

	node.addEventListener("dragover", onDragOver);
	node.addEventListener("dragleave", onDragLeave);
	node.addEventListener("drop", onDrop);

	return {
		update(next: DropZoneAdapter | undefined) {
			current = next;
			register();
		},
		destroy() {
			zones.delete(node);
			node.removeEventListener("dragover", onDragOver);
			node.removeEventListener("dragleave", onDragLeave);
			node.removeEventListener("drop", onDrop);
		},
	};
}

export interface ResolvedDropZone {
	zone: HTMLElement;
	adapter: DropZoneAdapter;
}

/**
 * The innermost zone at or above `target` that accepts the drop, mirroring how
 * native drag events bubble until an accepting zone claims them.
 */
export function findDropZone(target: Element | null, point: DropPoint): ResolvedDropZone | null {
	for (let el = target; el; el = el.parentElement) {
		const registered = zones.get(el);
		if (registered?.adapter.accepts(point, registered.zone)) return registered;
	}
	return null;
}
