<script lang="ts">
	import Icon from "./icon.svelte";
	import {
		ColumnOrderMode,
		isDirectionalSortMode,
		normalizeSortOrders,
		sortCriterionKey,
		type SortOrderCriterion,
	} from "../../parsing/properties/comparators";
	import {
		SORT_FILE_VALUE,
		SORT_MANUAL_VALUE,
		SORT_TASK_NAME_VALUE,
		SORT_UNCHANGED_VALUE,
		nextAvailableSortCriterion,
		propertyOptionValue,
		sortCriterionFromOptionValue,
		sortOptionValueForCriterion,
		type SortKeyOption,
	} from "../views/view_editor_options";

	export let orders: SortOrderCriterion[] = [];
	export let availableSortKeys: SortKeyOption[] = [];
	/** When true (Global Saved Views), an empty list represents "Leave unchanged". */
	export let allowEmpty = false;
	export let onChange: (next: SortOrderCriterion[]) => void = () => {};

	$: effectiveOrders = allowEmpty
		? orders
		: normalizeSortOrders(orders);

	$: nextCriterion = nextAvailableSortCriterion(effectiveOrders, availableSortKeys);
	$: canAdd = nextCriterion !== null;
	$: availableKeySet = new Set(availableSortKeys.map((item) => item.key));

	function usedKeysExcluding(rowIndex: number): Set<string> {
		const used = new Set<string>();
		for (let i = 0; i < effectiveOrders.length; i++) {
			if (i === rowIndex) continue;
			const key = sortCriterionKey(effectiveOrders[i]!);
			if (key) used.add(key);
		}
		return used;
	}

	function emit(next: SortOrderCriterion[]) {
		const resolved = allowEmpty && next.length === 0 ? [] : normalizeSortOrders(next);
		orders = resolved;
		onChange(resolved);
	}

	function handleUnchangedSelect(value: string) {
		const criterion = sortCriterionFromOptionValue(value, "asc");
		if (!criterion) {
			emit([]);
			return;
		}
		emit([criterion]);
	}

	function handleRowSelect(index: number, value: string) {
		if (allowEmpty && value === SORT_UNCHANGED_VALUE) {
			emit([]);
			return;
		}
		const current = effectiveOrders[index];
		const nextCriterionForRow = sortCriterionFromOptionValue(
			value,
			current && isDirectionalSortMode(current.mode) ? current.direction : "asc",
		);
		if (!nextCriterionForRow) {
			emit([]);
			return;
		}
		if (nextCriterionForRow.mode === ColumnOrderMode.FileOrder) {
			emit([nextCriterionForRow]);
			return;
		}
		const next = [...effectiveOrders];
		next[index] = nextCriterionForRow;
		emit(next);
	}

	function handleToggleDirection(index: number) {
		const current = effectiveOrders[index];
		if (!current || !isDirectionalSortMode(current.mode)) return;
		const next = [...effectiveOrders];
		next[index] = {
			...current,
			direction: current.direction === "asc" ? "desc" : "asc",
		};
		emit(next);
	}

	function handleMove(index: number, delta: -1 | 1) {
		const target = index + delta;
		if (target < 0 || target >= effectiveOrders.length) return;
		const next = [...effectiveOrders];
		const [moved] = next.splice(index, 1);
		if (!moved) return;
		next.splice(target, 0, moved);
		emit(next);
	}

	function handleRemove(index: number) {
		if (allowEmpty && effectiveOrders.length <= 1) {
			emit([]);
			return;
		}
		if (effectiveOrders.length <= 1) return;
		const next = effectiveOrders.filter((_, i) => i !== index);
		emit(next);
	}

	function handleAdd() {
		if (!nextCriterion) return;
		emit([...effectiveOrders, nextCriterion]);
	}
</script>

<div class="sort-order-editor" role="group" aria-label="Sort orders">
	{#if allowEmpty && effectiveOrders.length === 0}
		<div class="sort-order-row">
			<select
				class="dropdown sort-order-select"
				value={SORT_UNCHANGED_VALUE}
				aria-label="Sort tasks"
				on:change={(e) => handleUnchangedSelect(e.currentTarget.value)}
			>
				<option value={SORT_UNCHANGED_VALUE}>Leave unchanged</option>
				<option value={SORT_FILE_VALUE}>File order</option>
				<option value={SORT_TASK_NAME_VALUE}>Task name</option>
				<option value={SORT_MANUAL_VALUE}>Manual</option>
				{#if availableSortKeys.length > 0}
					<optgroup label="Properties">
						{#each availableSortKeys as sortKey (sortKey.key)}
							<option value={propertyOptionValue(sortKey.key)}>{sortKey.label}</option>
						{/each}
					</optgroup>
				{/if}
			</select>
		</div>
	{:else}
		{#each effectiveOrders as order, index (index)}
			{@const usedElsewhere = usedKeysExcluding(index)}
			{@const selectValue = sortOptionValueForCriterion(order)}
			{@const directional = isDirectionalSortMode(order.mode)}
			{@const unknownProperty = order.mode === ColumnOrderMode.Property && order.property && !availableKeySet.has(order.property)
				? order.property
				: null}
			<div class="sort-order-row">
				{#if index > 0}
					<span class="sort-order-then" aria-hidden="true">Then</span>
				{/if}
				<select
					class="dropdown sort-order-select"
					value={selectValue}
					aria-label={index === 0 ? "Sort tasks" : `Then sort by (level ${index + 1})`}
					on:change={(e) => handleRowSelect(index, e.currentTarget.value)}
				>
					{#if allowEmpty && index === 0}
						<option value={SORT_UNCHANGED_VALUE}>Leave unchanged</option>
					{/if}
					{#if index === 0}
						<option value={SORT_FILE_VALUE}>File order</option>
					{/if}
					<option value={SORT_TASK_NAME_VALUE} disabled={usedElsewhere.has("task-name")}>
						Task name
					</option>
					<option value={SORT_MANUAL_VALUE} disabled={usedElsewhere.has("manual")}>
						Manual
					</option>
					{#if unknownProperty}
						<option value={propertyOptionValue(unknownProperty)}>
							{unknownProperty}
						</option>
					{/if}
					{#if availableSortKeys.length > 0}
						<optgroup label="Properties">
							{#each availableSortKeys as sortKey (sortKey.key)}
								<option
									value={propertyOptionValue(sortKey.key)}
									disabled={usedElsewhere.has(`prop:${sortKey.key}`)}
								>
									{sortKey.label}
								</option>
							{/each}
						</optgroup>
					{/if}
				</select>

				{#if directional}
					<button
						type="button"
						class="sort-order-icon-button"
						on:click={() => handleToggleDirection(index)}
						aria-label={effectiveOrders.length > 1
							? `Toggle sort direction for level ${index + 1}`
							: "Toggle sort direction"}
						title={order.direction === "asc" ? "Ascending" : "Descending"}
					>
						<Icon
							name={order.direction === "asc"
								? "arrow-up-narrow-wide"
								: "arrow-down-wide-narrow"}
							size={16}
						/>
					</button>
				{/if}

				{#if effectiveOrders.length > 1}
					<button
						type="button"
						class="sort-order-icon-button"
						disabled={index === 0}
						on:click={() => handleMove(index, -1)}
						aria-label={`Move sort level ${index + 1} up`}
						title="Move up"
					>
						<Icon name="chevron-up" size={14} />
					</button>
					<button
						type="button"
						class="sort-order-icon-button"
						disabled={index === effectiveOrders.length - 1}
						on:click={() => handleMove(index, 1)}
						aria-label={`Move sort level ${index + 1} down`}
						title="Move down"
					>
						<Icon name="chevron-down" size={14} />
					</button>
				{/if}

				{#if effectiveOrders.length > 1 || allowEmpty}
					<button
						type="button"
						class="sort-order-icon-button sort-order-remove"
						on:click={() => handleRemove(index)}
						aria-label={effectiveOrders.length > 1
							? `Remove sort level ${index + 1}`
							: "Clear sort"}
						title={effectiveOrders.length > 1 ? "Remove sort level" : "Leave unchanged"}
					>
						<Icon name="x" size={14} />
					</button>
				{/if}
			</div>
		{/each}

		{#if canAdd}
			<button
				type="button"
				class="sort-order-add-button"
				on:click={handleAdd}
			>
				<Icon name="plus" size={13} />
				<span>Add sort</span>
			</button>
		{/if}
	{/if}
</div>

<style lang="scss">
	.sort-order-editor {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--size-2-1);
		width: 100%;
		min-width: 0;
	}

	.sort-order-row {
		display: flex;
		align-items: center;
		gap: var(--size-2-1);
		width: min(100%, 440px);
		min-height: var(--view-editor-control-height, 34px);
		min-width: 0;
	}

	.sort-order-then {
		flex: 0 0 auto;
		color: var(--text-faint);
		font-size: var(--font-ui-smaller);
		line-height: 1;
		padding-right: var(--size-2-1);
	}

	.sort-order-select {
		flex: 1 1 160px;
		min-width: 0;
		max-width: 360px;
		height: var(--view-editor-control-height, 34px);
		min-height: 0;
		box-sizing: border-box;
		padding: 0 var(--size-4-4) 0 0;
		line-height: var(--view-editor-control-height, 34px);
		background: transparent;
		border: none;
		border-bottom: 1px solid var(--background-modifier-border);
		border-radius: 0;
		box-shadow: none;
		font-size: var(--font-ui-small);

		&:hover {
			background-color: transparent;
			box-shadow: none;
		}

		&:focus,
		&:focus-visible {
			border-bottom-color: var(--interactive-accent);
			box-shadow: none;
			outline: none;
		}
	}

	.sort-order-icon-button {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		box-sizing: border-box;
		margin: 0;
		padding: 0;
		border: none;
		border-radius: 999px;
		background: transparent;
		box-shadow: none;
		color: var(--text-muted);
		cursor: pointer;

		&:hover:not(:disabled) {
			color: var(--text-normal);
			background: var(--background-modifier-hover);
		}

		&:disabled {
			cursor: default;
			opacity: 0.35;
		}

		&:focus-visible {
			outline: 2px solid var(--background-modifier-border-focus);
			outline-offset: 1px;
		}
	}

	.sort-order-add-button {
		display: inline-flex;
		align-items: center;
		gap: var(--size-2-1);
		margin: var(--size-2-1) 0 0 0;
		padding: var(--size-2-1) var(--size-2-3);
		border: 1px solid var(--background-modifier-border);
		border-radius: 999px;
		background: transparent;
		box-shadow: none;
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
		line-height: 1.2;
		cursor: pointer;

		&:hover {
			color: var(--text-normal);
			background: var(--background-modifier-hover);
		}

		&:focus-visible {
			outline: 2px solid var(--background-modifier-border-focus);
			outline-offset: 1px;
		}
	}
</style>
