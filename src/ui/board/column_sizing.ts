import type { ColumnSizing } from "../settings/settings_store";

/**
 * Table column sizing (SPEC 0066). Fixed tracks are one card wide; Fill
 * stretches them to share the board's width, never below card width.
 */

/** A folded column's width. `DesktopMatrixGrid` sets `--axis-folded-width` from it. */
export const AXIS_FOLDED_WIDTH = 28;
/** A cell's side padding and border: the card is `cardWidth − CELL_INSET` wide. */
export const CELL_INSET = 34;
/** Gap between cards in a cell (`--size-4-2`). */
export const CELL_CARD_GAP = 8;

export interface ColumnTrackInput {
	sizing: ColumnSizing | undefined;
	/** Card width after the narrow-window clamp. */
	cardWidth: number;
	/** Measured board width; 0 when not measured yet. */
	viewportWidth: number;
	/** Visual columns that are not folded. */
	expandedCount: number;
	/** Folded visual columns, each `AXIS_FOLDED_WIDTH` wide. */
	foldedCount: number;
	/** The grid's outer border, counted on both sides. */
	borderWidth: number;
}

export interface ColumnTracks {
	trackWidth: number;
	/** Cards per row in each cell; matches the cell grid's `auto-fill` count. */
	cardsPerRow: number;
	/** Fill only: every expanded column fits the board at card width. */
	fits: boolean;
}

export function resolveColumnTrackWidth(input: ColumnTrackInput): ColumnTracks {
	const { sizing, cardWidth, viewportWidth, expandedCount, foldedCount, borderWidth } = input;
	if (sizing !== "fill" || viewportWidth <= 0 || expandedCount <= 0) {
		return { trackWidth: cardWidth, cardsPerRow: 1, fits: false };
	}
	const available = viewportWidth - 2 * borderWidth - foldedCount * AXIS_FOLDED_WIDTH;
	const trackWidth = Math.max(cardWidth, Math.floor(available / expandedCount));
	return {
		trackWidth,
		cardsPerRow: cardsPerRow(trackWidth, cardWidth),
		fits: expandedCount * cardWidth <= available,
	};
}

function cardsPerRow(trackWidth: number, cardWidth: number): number {
	const slot = cardWidth - CELL_INSET + CELL_CARD_GAP;
	if (slot <= 0) return 1;
	return Math.max(1, Math.floor((trackWidth - CELL_INSET + CELL_CARD_GAP) / slot));
}
