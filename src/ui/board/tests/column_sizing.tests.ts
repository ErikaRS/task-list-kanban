import { describe, expect, it } from "vitest";
import { AXIS_FOLDED_WIDTH, resolveColumnTrackWidth, type ColumnTrackInput } from "../column_sizing";

// The SPEC 0066 example: a board about 1380px wide, Card width 300.
const base: ColumnTrackInput = {
	sizing: "fill", cardWidth: 300, viewportWidth: 1380, expandedCount: 2, foldedCount: 0, borderWidth: 1,
};

describe("resolveColumnTrackWidth", () => {
	it("keeps card width in Fixed, and when unset", () => {
		const fixed = { trackWidth: 300, cardsPerRow: 1, fits: false };
		expect(resolveColumnTrackWidth({ ...base, sizing: "fixed" })).toEqual(fixed);
		expect(resolveColumnTrackWidth({ ...base, sizing: undefined })).toEqual(fixed);
	});

	it("shares the board between expanded columns and wraps cards", () => {
		expect(resolveColumnTrackWidth(base)).toEqual({ trackWidth: 689, cardsPerRow: 2, fits: true });
		expect(resolveColumnTrackWidth({ ...base, cardWidth: 220 }))
			.toEqual({ trackWidth: 689, cardsPerRow: 3, fits: true });
		expect(resolveColumnTrackWidth({ ...base, expandedCount: 4 }))
			.toEqual({ trackWidth: 344, cardsPerRow: 1, fits: true });
	});

	it("never goes below card width when the columns don't fit", () => {
		expect(resolveColumnTrackWidth({ ...base, expandedCount: 6 }))
			.toEqual({ trackWidth: 300, cardsPerRow: 1, fits: false });
	});

	it("leaves folded columns out of the share", () => {
		expect(AXIS_FOLDED_WIDTH).toBe(28);
		expect(resolveColumnTrackWidth({ ...base, expandedCount: 4, foldedCount: 2 }).trackWidth).toBe(330);
	});

	it("falls back to card width before the board is measured or with nothing expanded", () => {
		expect(resolveColumnTrackWidth({ ...base, viewportWidth: 0 }).trackWidth).toBe(300);
		expect(resolveColumnTrackWidth({ ...base, expandedCount: 0, foldedCount: 3 }).trackWidth).toBe(300);
	});
});
