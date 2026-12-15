import type { TFile, Vault } from "obsidian";
import type { Task } from "./task";
import type { Metadata } from "./tasks";
import {
	buildOrderEntries,
	computeDropPlan,
	ensureRowBlockLink,
	removeEntry,
	taskKey,
	type ManualOrderStore,
	type PresentManualOrderKeys,
} from "./manual_order";
import { processFileRows, type PrepareFileContentsForWrite } from "./source_line_editor";

export interface ManualOrderActionsDeps {
	tasksByTaskId: Map<string, Task>;
	metadataByTaskId: Map<string, Metadata>;
	vault: Vault;
	getManualOrder: () => ManualOrderStore;
	setManualOrder: (next: ManualOrderStore) => void;
	prepareFileContentsForWrite?: PrepareFileContentsForWrite;
}

export function createManualOrderActions({
	tasksByTaskId,
	metadataByTaskId,
	vault,
	getManualOrder,
	setManualOrder,
	prepareFileContentsForWrite,
}: ManualOrderActionsDeps) {
	/**
	 * Ensures every task in `tasks` has a `^block-link` in its source file,
	 * batching all additions per file into a single atomic write. Returns a map
	 * from `task.id` to its block-link id (pre-existing or freshly generated).
	 *
	 * Does not mutate the in-memory `Task` objects: the vault modify event
	 * reparses each touched file and keeps `task.id` stable (ids hash text+path+
	 * row, none of which include the block link).
	 */
	async function assignBlockLinks(
		tasks: Task[],
	): Promise<Map<string, string>> {
		const resolved = new Map<string, string>();
		const needsAssignment: { task: Task; metadata: Metadata }[] = [];

		for (const task of tasks) {
			if (task.blockLink) {
				resolved.set(task.id, task.blockLink);
				continue;
			}
			const metadata = metadataByTaskId.get(task.id);
			if (metadata) {
				needsAssignment.push({ task, metadata });
			}
		}

		if (needsAssignment.length === 0) {
			return resolved;
		}

		const byFile = new Map<TFile, { task: Task; metadata: Metadata }[]>();
		for (const entry of needsAssignment) {
			const list = byFile.get(entry.metadata.fileHandle) ?? [];
			list.push(entry);
			byFile.set(entry.metadata.fileHandle, list);
		}

		for (const [fileHandle, entries] of byFile) {
			await processFileRows(vault, fileHandle, (rows) => {
				// Collect block links already in the file so generated ids don't collide.
				const existing = new Set<string>();
				for (const row of rows) {
					const match = row.match(/\s\^([a-zA-Z0-9-]+)\s*$/);
					if (match?.[1]) existing.add(match[1]);
				}

				let changed = false;
				for (const { task, metadata } of entries) {
					const row = rows[metadata.rowIndex];
					if (row == null) continue;
					const ensured = ensureRowBlockLink(row, existing);
					rows[metadata.rowIndex] = ensured.row;
					changed = changed || ensured.changed;
					resolved.set(task.id, ensured.blockLink);
				}
				return changed;
			}, prepareFileContentsForWrite);
		}

		return resolved;
	}

	return {
		async reorderTask(
			groupId: string,
			columnTag: string,
			displayOrderIds: string[],
			draggedId: string,
			targetIndex: number,
		) {
			const displayOrder = displayOrderIds
				.map((id) => tasksByTaskId.get(id))
				.filter((task): task is Task => !!task);

			const existingEntries = getManualOrder()[groupId]?.[columnTag] ?? [];
			const plan = computeDropPlan(displayOrder, draggedId, targetIndex, existingEntries);
			if (plan.prefixTasks.length === 0) {
				return;
			}

			const resolved = await assignBlockLinks(plan.tasksNeedingBlockLink);
			const prefixEntries = buildOrderEntries(plan.prefixTasks, (task) => {
				const link = task.blockLink ?? resolved.get(task.id);
				if (!link) {
					// Should not happen: every prefix task either had a link or was
					// just assigned one. Fall back to its id to avoid a bad key.
					return task.id;
				}
				return link;
			});

			// Keep the saved order as the base so pins hidden by a filter stay in place.
			const draggedIndex = plan.prefixTasks.findIndex((task) => task.id === draggedId);
			const draggedEntry = prefixEntries[draggedIndex]!;
			const nextEntry = prefixEntries[draggedIndex + 1];
			const existingKeys = new Set(existingEntries);
			const entries = existingEntries.filter((key) => key !== draggedEntry).concat(
				prefixEntries.filter((key) => key !== draggedEntry && !existingKeys.has(key)),
			);
			const insertionIndex = nextEntry === undefined ? entries.length : entries.indexOf(nextEntry);
			entries.splice(insertionIndex, 0, draggedEntry);

			const current = getManualOrder();
			setManualOrder({
				...current,
				[groupId]: {
					...(current[groupId] ?? {}),
					[columnTag]: entries,
				},
			});
		},

		async unpinTask(groupId: string, columnTag: string, taskId: string) {
			const task = tasksByTaskId.get(taskId);
			if (!task) return;
			const key = taskKey(task);
			if (!key) return;

			const current = getManualOrder();
			const groupEntries = current[groupId];
			const entries = groupEntries?.[columnTag];
			const next = removeEntry(entries, key);
			if (next === entries) return;

			const nextStore: ManualOrderStore = { ...current };
			const nextGroup = { ...(groupEntries ?? {}) };
			if (next.length === 0) {
				delete nextGroup[columnTag];
			} else {
				nextGroup[columnTag] = next;
			}
			if (Object.keys(nextGroup).length === 0) {
				delete nextStore[groupId];
			} else {
				nextStore[groupId] = nextGroup;
			}
			setManualOrder(nextStore);
		},

		pruneManualOrder(presentByColumn: PresentManualOrderKeys) {
			const current = getManualOrder();
			let changed = false;
			const next: ManualOrderStore = { ...current };

			for (const [groupId, entriesByColumn] of Object.entries(current)) {
				const nextGroup = { ...entriesByColumn };

				for (const [columnTag, entries] of Object.entries(entriesByColumn)) {
					const present = presentByColumn[columnTag];
					const pruned = present ? entries.filter((entry) => present.has(entry)) : [];
					if (pruned.length !== entries.length) {
						changed = true;
						if (pruned.length === 0) {
							delete nextGroup[columnTag];
						} else {
							nextGroup[columnTag] = pruned;
						}
					}
				}

				if (Object.keys(nextGroup).length === 0) {
					changed = true;
					delete next[groupId];
				} else {
					next[groupId] = nextGroup;
				}
			}

			if (changed) {
				setManualOrder(next);
			}
		},
	};
}
