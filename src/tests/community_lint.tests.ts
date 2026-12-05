import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Guard the two scanner/local mismatches reported for release 2.26.0.
// These exercise the real lint configs and compiler, not copies of their rules.
describe("community lint coverage", () => {
	it("rejects a redundant assertion after assigning an indexed matrix row", async () => {
		const eslint = new ESLint({ overrideConfigFile: resolve("eslint.scanner.mjs") });
		const [result] = await eslint.lintText(`
			export function makeCells(primaryId: string, secondaryId: string) {
				const cells: Record<string, Record<string, number>> = {};
				cells[primaryId] = {};
				cells[primaryId]![secondaryId] = 1;
				return cells;
			}
		`, { filePath: resolve("src/ui/board/board_matrix.ts") });

		expect(result?.messages).toEqual([
			expect.objectContaining({ ruleId: "@typescript-eslint/no-unnecessary-type-assertion" }),
		]);
	});

	it("fails the CSS CLI on compatibility warnings at the directory's Electron target", () => {
		const result = spawnSync(process.execPath, [
			resolve("node_modules/stylelint/bin/stylelint.mjs"),
			"--stdin", "--stdin-filename", "styles.css", "--formatter", "json", "--max-warnings", "0",
		], {
			input: ".source-row-preview > p { text-indent: 0; }\n",
			encoding: "utf8",
		});

		// Stylelint appends a max-warnings summary after the JSON line.
		const [lintResult] = JSON.parse((result.stderr || result.stdout).split("\n")[0] ?? "");
		expect(lintResult.warnings).toEqual([
			expect.objectContaining({ rule: "plugin/no-unsupported-browser-features", severity: "warning" }),
		]);
		expect(result.status).toBe(2);
	});
});
