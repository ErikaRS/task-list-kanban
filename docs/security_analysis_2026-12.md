# Task List Kanban (TLK) — Security Analysis

> **Status (Dec 2026):**
> - ✅ **#1 (Unvalidated `column.color` CSS Injection & Outbound Requests)** — completed
> - ✅ **#2 (Recursive Embedded Board Rendering DoS)** — completed
> - ✅ **#3 (Cubic/Quadratic ReDoS in Property Parser Regexes)** — completed
> - ✅ **#4 (Vault Path & Board Rename Validation Gaps)** — completed
> - ✅ **#5 (Archive Column Missing Embed Stripping & Link Hardening)** — completed
> - ✅ **#6 (Prototype-Key Collisions & Per-Object `__proto__` Mutation)** — completed
> - ✅ **#7 (CI/CD Workflow Pinning, Permissions & Test Gate)** — completed
> - ✅ **#8 (Dependency Hygiene & Dev Advisory)** — completed
> - ✅ **#9 (`Add card` Modal Scope Precedence & Atomic Writes)** — completed

Security review of Task List Kanban (`57ef5b5`, v2.33.1) covering runtime code (`src/`), Svelte templates and CSS, Markdown rendering, frontmatter/JSON/property parsers, vault file operations, dependencies, and GitHub Actions workflows.

---

## Executive Summary & Baseline Positives

An Obsidian plugin executes inside Electron / mobile WebView with full vault read/write access and renders user-supplied Markdown, YAML frontmatter, JSON settings, and embedded code blocks. Opening a shared note or vault containing untrusted content is the primary threat boundary.

**Baseline strengths verified during this pass:**
- **No direct DOM/code-execution sinks in `src/`:** Zero uses of `{@html}`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `DOMParser`, `eval`, `new Function`, `fetch`/`XMLHttpRequest`, or `child_process` in runtime code.
- **No network or telemetry code:** The plugin makes no outbound HTTP/WebSocket requests.
- **Strong newer parsers:** `taskColors` (`src/ui/board/task_colors.ts`) and `quickAction` (`src/ui/tasks/quick_action.ts`) validate `#RRGGBB` colors, paths, markers, and tags strictly.
- **YAML bomb protection:** `yaml` v2 (`parse()`) enforces `maxAliasCount: 100` by default.
- **Atomic writes:** Primary task actions use `vault.process` with stale-content checks (`replaceSourceRanges`, `checkedTaskBlock`).

---

## Findings Summary

| # | Finding | Severity | Area |
|---|---|---|---|
| 1 | Unvalidated `column.color` enables CSS injection & unsolicited outbound requests | Medium | Settings / CSS |
| 2 | Recursive embedded board rendering DoS via task-body `task-list-kanban` blocks | Medium | Embeds / Rendering |
| 3 | Cubic (`O(N³)`) and quadratic (`O(N²)`) ReDoS in Dataview and Tasks regexes | Medium | Parsing |
| 4 | Path validation gaps in `normalizeVaultRelativePath` and `boardRenameTarget` | Medium | Vault Paths |
| 5 | Archive column skips HTML embed stripping and external link hardening | Low–Medium | Rendering |
| 6 | Prototype-key collisions & per-object `__proto__` mutation via untrusted keys | Low–Medium | Parsing / State |
| 7 | GitHub Actions workflow pinning, deprecated `@v3` actions, and missing test gate | Low | CI / Supply Chain |
| 8 | Unused dependencies (`svelte-select`, `@smui-extra/autocomplete`) & dev `semver` advisory | Low | Dependencies |
| 9 | `Add card` modal reverses `resolveSettings` precedence & uses non-atomic `vault.modify` | Low (Integrity) | Scope / Writes |

---

## Detailed Findings & Remediations

### 1. Unvalidated `column.color` Enables CSS Injection & Outbound Requests (Medium)

- **Locations:**
  - `src/ui/settings/settings_store.ts` (`columnDefinitionSchema`: `color: z.string().optional()`)
  - `src/ui/columns/definitions.ts` (`migrateColumnDefinitions` accepts any non-empty string)
  - `src/ui/settings/column_validation.ts` (`getColumnValidationError` did not validate `column.color`)
  - CSS `background:` shorthand consumers:
    - `src/ui/board/board_matrix_desktop.svelte` (`background: var(--category-color, ...)`)
    - `src/ui/components/ColumnHeader.svelte` (`background: var(--header-accent)`)
    - `src/ui/components/task.svelte` (`background: var(--task-accent)`)
    - `src/ui/board/BoardCell.svelte` (`background: var(--column-color, ...)`)
- **Risk:** Unlike `taskColors` (which enforces `/^#[0-9a-f]{6}$/i` via `taskColorHex`), an untrusted board note or embedded board can specify `color: "url(https://...)"`. Because the CSS consumers use the `background` shorthand, Chromium/Electron immediately fetches the URL (IP leakage, tracking beacon, or probing `127.0.0.1` services).
- **Remediation:**
  1. Sanitize `column.color` to valid `#RRGGBB` hex strings in `columnDefinitionSchema` and `migrateColumnDefinitions` (dropping invalid values while preserving the rest of the column).
  2. Validate `column.color` in `getColumnValidationError` so invalid values in the settings modal cannot be saved.
  3. Replace `background:` with `background-color:` on the four accent rules as defense-in-depth.

### 2. Recursive Embedded Board Rendering DoS (Medium)

- **Locations:** `src/ui/embed/embedded_board_child.ts`, `src/ui/embed/embedded_board_controller.ts`, `src/ui/components/task.svelte`, `src/ui/components/TaskSourceRow.svelte`.
- **Risk:** `embedded_board_controller.ts` checks `file.path === sourcePath`, which only blocks a board file embedding itself directly. Task cards render continuation Markdown via `MarkdownRenderer.render(..., task.path, ...)`, which runs registered code block processors. If any in-scope note has a task containing an indented `task-list-kanban` code block pointing to the board (or a mutual cycle across boards), `file.path !== sourcePath` passes and mounts nested `EmbeddedBoardChild` instances recursively until Obsidian hangs or crashes.
- **Remediation:** Refuse to mount `EmbeddedBoardChild` when `containerEl.closest(".task-list-kanban-embed, .task-list-kanban-view")` matches, rendering a static read-only error message instead.

### 3. Cubic/Quadratic ReDoS in Property Parser Regexes (Medium)

- **Locations:**
  - `src/parsing/properties/dataview_schema.ts` (`ENCLOSED_DATAVIEW_REGEX`)
  - `src/parsing/properties/tasks_schema.ts` (`RECURRENCE_REGEX`)
- **Risk:**
  - `ENCLOSED_DATAVIEW_REGEX` combined `\s*` + `([^\]]*?)` + `\s*\]` (and the `(...)` branch). On an unclosed `[a::` followed by spaces, backtracking scales as $O(N^3)$ (100 spaces = 2.1 ms, 200 = 4.0 ms, 400 = 24.2 ms; ~2,000 spaces freezes the UI thread for seconds).
  - `RECURRENCE_REGEX` combined `(.+?)` with `(?=\s*(?:<emojis>...)|$)`, scaling as $O(N^2)$ on `🔁 a<spaces>b` (2k spaces = 3.6 ms, 5k = 20.3 ms, 10k = 81.3 ms).
- **Remediation:**
  - Remove redundant whitespace quantifiers around the value capture in `ENCLOSED_DATAVIEW_REGEX` (`parseDataviewValue` already trims).
  - Parse recurrence spans by scanning to the earliest following metadata emoji (or end of line) without a backtracking `\s*` lookahead, then trimming in JS.

### 4. Vault Path & Board Rename Validation Gaps (Medium)

- **Locations:** `src/ui/tasks/path_scope.ts` (`normalizeVaultRelativePath`), `src/ui/tasks/daily_note.ts`, `src/ui/boards/board_rename.ts` (`boardRenameTarget`).
- **Risk:** `normalizeVaultRelativePath` only split on `/` and did not reject backslashes (`\`, allowing `..\` traversal on Windows), drive-letter prefixes (`C:/...`), ASCII control characters (`\0`–`\x1f`), or `.obsidian` config-directory roots. `boardRenameTarget` did not reject `.` / `..` or control characters.
- **Remediation:**
  - Harden `normalizeVaultRelativePath` to reject `\`, drive-letter prefixes, control characters, and hidden/dot segments (`.`, `..`, `.obsidian`, `.git`, etc.), and check `vault.configDir` in `createDailyNote` to guard custom non-dot config directories as well.
  - Harden `boardRenameTarget` to reject `.`, `..`, and control characters.

### 5. Archive Column Missing Embed Stripping & Link Hardening (Low–Medium)

- **Location:** `src/ui/board/archive_column.svelte`.
- **Risk:** Unlike `task.svelte` and `TaskSourceRow.svelte`, `archive_column.svelte` called `MarkdownRenderer.render` without `stripHeavyEmbeds(node)` or `wireRenderedMarkdownLinks(node, app, card.file.path)`, allowing raw HTML `<iframe>`/`<audio>`/`<video>` embeds to execute inside archive cards and omitting `rel="noopener noreferrer"` on external links.
- **Remediation:** Call `wireRenderedMarkdownLinks` and `stripHeavyEmbeds` after `MarkdownRenderer.render` resolves, and abort post-processing if the action was destroyed while rendering.

### 6. Prototype-Key Collisions & Per-Object `__proto__` Mutation (Low–Medium)

- **Locations:**
  - `src/ui/columns/definitions.ts` (`migrateColumnDefinitions`)
  - `src/ui/columns/columns.ts` (`createColumnData`, `isColumnTag`)
  - `src/ui/board/board_matrix.ts` (`tasksByPrimary`, `cells`, `manualOrder` lookup)
  - `src/ui/settings/settings_store.ts` (`manualOrderSchema` flat-migration preprocess)
  - `src/parsing/properties/normalization.ts` (`PROPERTY_KEY_ALIASES`)
  - `src/ui/filters/filter_query.ts` (`STATUS_VALUE_ALIASES`)
- **Risk:** Untrusted board JSON can supply `column.id: "__proto__"` or `"constructor"`, or legacy `manualOrder` keyed by `"__proto__"`, mutating local object prototypes (`columnPlacementTagTable`, `tasksByPrimary`, `cells`, `migrated`) or colliding with `Object.prototype` properties (`in` checks, `PROPERTY_KEY_ALIASES["constructor"]` returning `Object`).
- **Remediation:**
  - Add `"__proto__"`, `"constructor"`, and `"prototype"` to forbidden column IDs in `migrateColumnDefinitions` (regenerating a safe `column-*` ID instead).
  - Guard lookups with `Object.hasOwn(...)` or `Map` / `Object.create(null)` in `columns.ts`, `board_matrix.ts`, `settings_store.ts`, `normalization.ts`, and `filter_query.ts`.

### 7. CI/CD Supply-Chain Hardening (Low)

- **Locations:** `.github/workflows/release.yml`, `.github/workflows/communitylint.yml`, `.github/workflows/lockfile.yml`.
- **Risk:** `release.yml` holds `contents: write`, `attestations: write`, and `id-token: write`, yet ran deprecated `actions/checkout@v3` and `actions/setup-node@v3`, triggered on all tags (`*`), pinned actions to mutable major tags, and omitted `npm test` before building and attesting release artifacts. `communitylint.yml` ran `npm ci` on PRs without `--ignore-scripts`.
- **Remediation:**
  - Upgrade `release.yml` actions to `v4`, pin all workflow actions across all three files to full commit SHAs (with version comments), run `npm test` in `release.yml`, add `--ignore-scripts` to `communitylint.yml`, and guard `gh release create` with `--` before positional tag arguments.

### 8. Dependency Hygiene & Dev Advisory (Low)

- **Locations:** `package.json`, `package-lock.json`, `esbuild.config.mjs`.
- **Risk:** `svelte-select` and `@smui-extra/autocomplete` are unused in `src/` and `styles.css`; build-only `sass` and `esbuild-sass-plugin` sit in `dependencies` instead of `devDependencies`; `npm audit` flags a moderate dev-only `semver` ReDoS (`GHSA-rfgr-cjwv-66j6`).
- **Remediation:** Remove unused `svelte-select` and `@smui-extra/autocomplete` (and the dead `svelte-select` warning filter in `esbuild.config.mjs`), move `sass` and `esbuild-sass-plugin` to `devDependencies`, and resolve the `semver` advisory.

### 9. `Add card` Modal Scope Precedence & Non-Atomic Writes (Low — Data Integrity)

- **Location:** `src/ui/tasks/create_card_modal.ts`.
- **Risk:** `resolveSettings(inheritedSettingsFromGlobalSettings(globalSettings), overrides)` reversed the parameter order (`resolveSettings(overrides, inheritedSettings)`), causing global board defaults to override a board's own `scope`, `excludePaths`, and `dailyNotePath`. Submission also wrote stale `board.boardContents` via `vault.modify` instead of atomic `vault.process`.
- **Remediation:** Fix the `resolveSettings(overrides, inheritedSettingsFromGlobalSettings(globalSettings))` argument order and switch both writes in `CreateCardModal.submit()` to use `vault.process` (with `read` + `modify` fallback for test fakes), re-parsing current overrides on board-file writes rather than reusing stale `boardContents`.
