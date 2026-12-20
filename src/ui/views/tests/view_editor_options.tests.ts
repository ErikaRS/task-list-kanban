import { describe, expect, it } from "vitest";
import { ColumnOrderMode } from "../../../parsing/properties/comparators";
import {
	SORT_FILE_VALUE,
	SORT_MANUAL_VALUE,
	SORT_TASK_NAME_VALUE,
	SORT_UNCHANGED_VALUE,
	nextAvailableSortCriterion,
	propertyKeyFromOptionValue,
	propertyOptionValue,
	sortCriterionFromOptionValue,
	sortOptionValueForCriterion,
	sortSelectValueFor,
	sortSelectionFromValue,
} from "../view_editor_options";

describe("view editor option values", () => {
	it("round-trips property keys through option values", () => {
		expect(propertyKeyFromOptionValue(propertyOptionValue("due"))).toBe("due");
		expect(propertyKeyFromOptionValue(SORT_FILE_VALUE)).toBeUndefined();
		expect(propertyKeyFromOptionValue("none")).toBeUndefined();
	});

	it("maps every order mode to its select value", () => {
		expect(sortSelectValueFor(ColumnOrderMode.FileOrder, null)).toBe(SORT_FILE_VALUE);
		expect(sortSelectValueFor(ColumnOrderMode.TaskName, null)).toBe(SORT_TASK_NAME_VALUE);
		expect(sortSelectValueFor(ColumnOrderMode.Manual, null)).toBe(SORT_MANUAL_VALUE);
		expect(sortSelectValueFor(ColumnOrderMode.Property, "priority")).toBe(
			propertyOptionValue("priority"),
		);
	});

	it("falls back to file order for a property sort without a property", () => {
		expect(sortSelectValueFor(ColumnOrderMode.Property, null)).toBe(SORT_FILE_VALUE);
		expect(sortSelectValueFor(ColumnOrderMode.Property, undefined)).toBe(SORT_FILE_VALUE);
	});

	it("decodes select values back into sort selections", () => {
		expect(sortSelectionFromValue(SORT_FILE_VALUE)).toEqual({
			mode: ColumnOrderMode.FileOrder,
		});
		expect(sortSelectionFromValue(SORT_TASK_NAME_VALUE)).toEqual({
			mode: ColumnOrderMode.TaskName,
		});
		expect(sortSelectionFromValue(SORT_MANUAL_VALUE)).toEqual({
			mode: ColumnOrderMode.Manual,
		});
		expect(sortSelectionFromValue(propertyOptionValue("due"))).toEqual({
			mode: ColumnOrderMode.Property,
			property: "due",
		});
	});

	it("leaves the property slot absent for non-property selections", () => {
		expect(sortSelectionFromValue(SORT_TASK_NAME_VALUE)).not.toHaveProperty("property");
	});

	it("round-trips sort criteria and finds the next unused non-File criterion", () => {
		expect(sortCriterionFromOptionValue(SORT_UNCHANGED_VALUE)).toBeNull();
		expect(sortCriterionFromOptionValue(SORT_MANUAL_VALUE, "desc")).toEqual({
			mode: ColumnOrderMode.Manual,
			direction: "asc",
		});
		const propCriterion = sortCriterionFromOptionValue(propertyOptionValue("due"), "desc")!;
		expect(propCriterion).toEqual({
			mode: ColumnOrderMode.Property,
			property: "due",
			direction: "desc",
		});
		expect(sortOptionValueForCriterion(propCriterion)).toBe("prop:due");

		// File order and empty lists never offer a next criterion.
		expect(nextAvailableSortCriterion([], [{ key: "due", label: "Due" }])).toBeNull();
		expect(
			nextAvailableSortCriterion(
				[{ mode: ColumnOrderMode.FileOrder, direction: "asc" }],
				[{ key: "due", label: "Due" }],
			),
		).toBeNull();

		// Prefers unused properties, then TaskName, then Manual, then null.
		expect(
			nextAvailableSortCriterion(
				[{ mode: ColumnOrderMode.Property, property: "status", direction: "asc" }],
				[{ key: "status", label: "Status" }, { key: "priority", label: "Priority" }],
			),
		).toEqual({ mode: ColumnOrderMode.Property, property: "priority", direction: "asc" });
		expect(
			nextAvailableSortCriterion([{ mode: ColumnOrderMode.Manual, direction: "asc" }], []),
		).toEqual({ mode: ColumnOrderMode.TaskName, direction: "asc" });
		expect(
			nextAvailableSortCriterion(
				[
					{ mode: ColumnOrderMode.Manual, direction: "asc" },
					{ mode: ColumnOrderMode.TaskName, direction: "desc" },
				],
				[],
			),
		).toBeNull();
	});
});
