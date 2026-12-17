// Board snapshot: a board's resolved settings and parsed tasks, read without
// a TextFileView, tasks store, or task actions (SPEC 0057).
//
// Two consumers share this so they cannot disagree on what a board contains:
// the dashboard's per-board counts (`board_stats.ts`) and the read-only
// embedded board (`createBoardSnapshotCache`). The live board parses through the
// tasks store (`tasks/store.ts`) with the same `updateMapsFromFile`; any new
// input to that parser must be passed from both places.
import type { TFile } from "obsidian";
import { readable } from "svelte/store";
import {
	parseSettingsOverrides,
	resolveSettings,
	ScopeOption,
	type SettingValues,
} from "../settings/settings_store";
import {
	inheritedSettingsFromGlobalSettings,
	type GlobalSettings,
} from "../settings/global_settings";
import { PARSE_SETTING_KEYS } from "../settings/setting_descriptors";
import {
	getProtectedBoardFolderPath,
	resolveScopeFilter,
	shouldIncludeFilePath,
} from "../tasks/scope";
import { pathScopeMatchesLegacy, type PathScopeV2 } from "../tasks/path_scope";
import { getMarkerSettings, updateMapsFromFile, type Metadata } from "../tasks/tasks";
import type { FileTaskForestCache } from "../tasks/file_forest_cache";
import type { Task } from "../tasks/task";
import { hasDateColumns } from "../columns/definitions";
import { formatUtcDayKey, localCalendarDay } from "../filters/date_filter";

/**
 * What a snapshot needs from the app, narrowed so tests can fake it with
 * plain objects. Everything except `cachedRead` must stay free of file
 * reads: settings come from the metadata cache and mtimes from `TFile.stat`,
 * so resolving scope and the cache key costs stats, not I/O.
 */
export interface BoardSnapshotHost {
	getMarkdownFiles(): TFile[];
	/** Optional O(1) lookup by vault path; falls back to scanning `getMarkdownFiles()`. */
	getFileByPath?(path: string): TFile | undefined;
	cachedRead(file: TFile): Promise<string>;
	/** The board's `kanban_plugin` frontmatter payload (may be empty/invalid). */
	getBoardSettingsPayload(file: TFile): string;
	/** Canonical Selected-paths sidecar, if this board has one. */
	getBoardPathScope?(file: TFile): PathScopeV2 | undefined;
	getGlobalSettings(): GlobalSettings;
	/** Optional shared per-file `TaskForest` cache across boards and views. */
	readonly forestCache?: FileTaskForestCache;
}

/** A board's resolved settings and the files its scope selects. No reads. */
export interface BoardScope {
	boardFile: TFile;
	settings: SettingValues;
	inScopeFiles: TFile[];
}

export interface BoardSnapshot extends BoardScope {
	tasks: Task[];
	/** Changes whenever the parsed tasks could change; see `boardParseKey`. */
	cacheKey: string;
}

// The resolved settings that can change which tasks a board parses: file
// selection (scope/excludes) and task parsing (columns, markers, schema,
// subtasks). Derived from `SETTING_DESCRIPTORS` so new parse settings stay
// in sync automatically.
export { PARSE_SETTING_KEYS };

/**
 * Resolves a board's settings the way a live KanbanView does — builtin
 * defaults ⊕ global defaults ⊕ the board's sparse overrides, with the
 * overrides read from cached frontmatter — plus Selected-paths scope, and
 * selects the in-scope files. Returns undefined when the board file is gone.
 */
export function resolveBoardScope(
	host: BoardSnapshotHost,
	boardPath: string,
	now: Date,
): BoardScope | undefined {
	const files = host.getFileByPath ? undefined : host.getMarkdownFiles();
	const boardFile = host.getFileByPath
		? host.getFileByPath(boardPath)
		: files!.find((file) => file.path === boardPath);
	if (!boardFile) {
		return undefined;
	}
	const markdownFiles = files ?? host.getMarkdownFiles();

	let settings = resolveSettings(
		parseSettingsOverrides(host.getBoardSettingsPayload(boardFile)),
		inheritedSettingsFromGlobalSettings(host.getGlobalSettings()),
	);
	const candidatePathScope = host.getBoardPathScope?.(boardFile);
	const pathScope = candidatePathScope?.active && pathScopeMatchesLegacy(
		candidatePathScope,
		settings.scope,
		settings.scopeFolders ?? [],
	)
		? candidatePathScope
		: undefined;
	if (pathScope) {
		settings = { ...settings, scope: ScopeOption.SelectedPaths };
	}
	const boardFolder = boardFile.parent?.path ?? null;
	const scopeFilter = resolveScopeFilter(
		settings.scope,
		settings.scopeFolders,
		boardFolder,
		pathScope,
		now,
	);
	const excludePaths = settings.excludePaths ?? [];
	const excludeFilter = excludePaths.length > 0 ? excludePaths : null;
	const inScopeFiles = markdownFiles.filter((file) =>
		shouldIncludeFilePath(
			file.path,
			scopeFilter,
			excludeFilter,
			getProtectedBoardFolderPath(settings.scope, boardFolder),
		),
	);

	return { boardFile, settings, inScopeFiles };
}

/**
 * Cheap to compute (no reads): any change that could alter the parsed
 * tasks — parse settings, scope, a file edit, a file add/remove — changes
 * the key, and an unchanged key means the previous parse is still valid.
 * `extra` lets a caller fold in inputs of its own (labels, the day).
 */
export function boardParseKey(
	settings: SettingValues,
	inScopeFiles: readonly TFile[],
	extra?: Record<string, unknown>,
): string {
	const relevantSettings: Partial<Record<keyof SettingValues, unknown>> = {};
	for (const key of PARSE_SETTING_KEYS) {
		relevantSettings[key] = settings[key];
	}
	const files = inScopeFiles
		.map((file) => [file.path, file.stat.mtime] as const)
		.sort((a, b) => a[0].localeCompare(b[0]));
	return JSON.stringify({ settings: relevantSettings, files, ...extra });
}

const PARSE_CONCURRENCY = 12;

/** Parses every in-scope file through the live board's parser with bounded read concurrency. */
export async function parseBoardTasks(
	host: Pick<BoardSnapshotHost, "cachedRead" | "forestCache">,
	settings: SettingValues,
	inScopeFiles: readonly TFile[],
	today?: Date,
): Promise<Task[]> {
	const columnDefinitionsStore = readable(settings.columns);
	const markerSettings = getMarkerSettings(settings);
	const tasksByTaskId = new Map<string, Task>();
	const metadataByTaskId = new Map<string, Metadata>();
	const taskIdsByFileHandle = new Map<TFile, Set<string>>();

	for (let start = 0; start < inScopeFiles.length; start += PARSE_CONCURRENCY) {
		const batch = inScopeFiles.slice(start, start + PARSE_CONCURRENCY);
		const contentsByFile = new Map<TFile, string>();
		const readErrors = new Map<TFile, Error>();
		await Promise.all(
			batch.map(async (file) => {
				try {
					contentsByFile.set(file, await host.cachedRead(file));
				} catch (error) {
					readErrors.set(file, error instanceof Error ? error : new Error(String(error)));
				}
			}),
		);
		for (const fileHandle of batch) {
			await updateMapsFromFile({
				fileHandle,
				tasksByTaskId,
				metadataByTaskId,
				taskIdsByFileHandle,
				vault: {
					read: (file) => {
						const readError = readErrors.get(file);
						return readError
							? Promise.reject(readError)
							: Promise.resolve(contentsByFile.get(file) ?? "");
					},
				},
				columnDefinitionsStore,
				forestCache: host.forestCache,
				today,
				...markerSettings,
			});
		}
	}

	return [...tasksByTaskId.values()];
}

export interface BoardSnapshotCache {
	/**
	 * The board's current snapshot. Settings and scope are always resolved
	 * afresh (no reads); tasks are re-parsed only when the parse key changed
	 * since the cached parse. Concurrent loads of one board share a parse.
	 */
	load(boardPath: string, now: Date): Promise<BoardSnapshot | undefined>;
	clear(): void;
}

/**
 * Plugin-wide snapshot cache for embedded boards, so several embeds of the
 * same board share one parse. Bounded to the most recently loaded boards.
 */
export function createBoardSnapshotCache(
	host: BoardSnapshotHost,
	maxBoards = 16,
): BoardSnapshotCache {
	const entries = new Map<string, { key: string; tasks: Promise<Task[]> }>();

	return {
		async load(boardPath, now) {
			const scope = resolveBoardScope(host, boardPath, now);
			if (!scope) {
				entries.delete(boardPath);
				return undefined;
			}
			const today = localCalendarDay(now);
			const key = boardParseKey(
				scope.settings,
				scope.inScopeFiles,
				hasDateColumns(scope.settings.columns) ? { day: formatUtcDayKey(today) } : undefined,
			);
			let entry = entries.get(boardPath);
			if (!entry || entry.key !== key) {
				const tasks = parseBoardTasks(host, scope.settings, scope.inScopeFiles, today);
				entry = { key, tasks };
				// A failed parse must not stay cached.
				tasks.catch(() => {
					if (entries.get(boardPath) === entry) entries.delete(boardPath);
				});
			}
			// Re-insert to mark as most recently used.
			entries.delete(boardPath);
			entries.set(boardPath, entry);
			while (entries.size > maxBoards) {
				const oldest = entries.keys().next().value as string;
				entries.delete(oldest);
			}
			return { ...scope, tasks: await entry.tasks, cacheKey: key };
		},
		clear() {
			entries.clear();
		},
	};
}
