<script lang="ts">
	import { onMount } from "svelte";
	import { Notice, TFile, type App } from "obsidian";
	import Icon from "../components/icon.svelte";
	import type { BoardSettingsStore } from "../settings/settings_store";
	import type { Task } from "../tasks/task";
	import {
		migrateSourceFileSelectionPaths,
		openedMarkdownPaths,
		openSourceFiles,
		sourcePathsFromTasks,
		type SourceFileOpenMode,
	} from "../tasks/source_file_opener";

	export let app: App;
	export let filteredTasks: Task[];
	export let settingsStore: BoardSettingsStore;
	export let requestSave: () => void;
	export let isMobileBoardLayout = false;
	export let mobilePanelStyle = "";
	export let dashboardOpen = false;
	export let expanded = false;
	export let onToggle: () => void;

	let sourceFilesOpening = false;
	let workspaceRevision = 0;

	onMount(() => {
		const renameRef = app.vault.on("rename", (file, oldPath) => {
			const next = migrateSourceFileSelectionPaths(
				$settingsStore.openSourceFileSelection,
				oldPath,
				file.path,
			);
			if (next) setSourceFileSelection(next);
		});
		const workspaceRef = app.workspace.on("layout-change", () => {
			workspaceRevision += 1;
		});
		return () => {
			app.vault.offref(renameRef);
			app.workspace.offref(workspaceRef);
		};
	});

	$: sourceFilePaths = sourcePathsFromTasks(filteredTasks).filter((path) =>
		app.vault.getAbstractFileByPath(path) instanceof TFile,
	);
	$: sourceFileSelection = $settingsStore.openSourceFileSelection ?? {};
	$: sourceFileOpenMode = ($settingsStore.openSourceFileOpenMode ?? "all") as SourceFileOpenMode;
	$: selectedSourceFilePaths = sourceFilePaths.filter((path) => sourceFileSelection[path] !== false);
	$: workspaceRevision, currentlyOpenMarkdownPaths = expanded
		? openedMarkdownPaths(app.workspace)
		: new Set<string>();
	$: eligibleSelectedSourceFileCount = sourceFileOpenMode === "unopened"
		? selectedSourceFilePaths.filter((path) => !currentlyOpenMarkdownPaths.has(path)).length
		: selectedSourceFilePaths.length;

	let currentlyOpenMarkdownPaths = new Set<string>();

	function pluraliseFile(count: number): string {
		return `${count} file${count === 1 ? "" : "s"}`;
	}

	function setSourceFileSelection(next: Record<string, boolean>) {
		settingsStore.update((settings) => ({
			...settings,
			openSourceFileSelection: next,
		}));
		requestSave();
	}

	function setSourceFileChecked(path: string, checked: boolean) {
		setSourceFileSelection({ ...sourceFileSelection, [path]: checked });
	}

	function selectAllSourceFiles(checked: boolean) {
		setSourceFileSelection({
			...sourceFileSelection,
			...Object.fromEntries(sourceFilePaths.map((path) => [path, checked])),
		});
	}

	function setSourceFileOpenMode(mode: SourceFileOpenMode) {
		settingsStore.update((settings) => ({ ...settings, openSourceFileOpenMode: mode }));
		requestSave();
	}

	function toggleSkipAlreadyOpenSourceFiles() {
		setSourceFileOpenMode(sourceFileOpenMode === "unopened" ? "all" : "unopened");
	}

	function handleSkipAlreadyOpenSourceFilesKeydown(event: KeyboardEvent) {
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		toggleSkipAlreadyOpenSourceFiles();
	}

	function sourceFileNotice(result: Awaited<ReturnType<typeof openSourceFiles>>) {
		const parts: string[] = [];
		if (result.openedPaths.length > 0) parts.push(`Opened ${pluraliseFile(result.openedPaths.length)}`);
		if (result.skippedAlreadyOpenPaths.length > 0) parts.push(`${pluraliseFile(result.skippedAlreadyOpenPaths.length)} already open`);
		if (result.unavailablePaths.length > 0) parts.push(`${pluraliseFile(result.unavailablePaths.length)} no longer available`);
		if (result.failedPaths.length > 0) parts.push(`failed to open ${pluraliseFile(result.failedPaths.length)}`);
		return parts.join("; ") + ".";
	}

	async function openChosenSourceFiles(paths: string[]) {
		if (sourceFilesOpening || dashboardOpen) return;
		sourceFilesOpening = true;
		try {
			const result = await openSourceFiles({
				vault: app.vault,
				workspace: app.workspace,
				paths,
				mode: sourceFileOpenMode,
			});
			if (
				result.skippedAlreadyOpenPaths.length > 0 ||
				result.unavailablePaths.length > 0 ||
				result.failedPaths.length > 0 ||
				result.openedPaths.length === 0
			) {
				new Notice(sourceFileNotice(result));
			}
		} finally {
			sourceFilesOpening = false;
		}
	}

	function openSelectedSourceFiles() {
		expanded = false;
		void openChosenSourceFiles([...selectedSourceFilePaths]);
	}
</script>

<div class="source-file-split-button">
	<button
		type="button"
		class="source-file-open-button"
		disabled={!isMobileBoardLayout && (sourceFilesOpening || selectedSourceFilePaths.length === 0)}
		aria-expanded={isMobileBoardLayout ? expanded : undefined}
		title={isMobileBoardLayout ? "Open source file options" : sourceFileOpenMode === "all"
			? "Open selected source files in new tabs"
			: "Open selected source files not already open"}
		aria-label={isMobileBoardLayout ? "Open source file options" : sourceFileOpenMode === "all"
			? "Open selected source files in new tabs"
			: "Open selected source files not already open"}
		on:click={() => isMobileBoardLayout ? onToggle() : openSelectedSourceFiles()}
	>
		<Icon name="folder-open" size={isMobileBoardLayout ? 20 : 16} />
		<span class="source-file-control-label">Open files</span>
	</button>
	{#if !isMobileBoardLayout}
		<button
			type="button"
			class="source-file-chevron"
			disabled={sourceFilesOpening || sourceFilePaths.length === 0}
			aria-label="Choose source files to open"
			aria-expanded={expanded}
			on:click={onToggle}
		>
			<Icon name={expanded ? "chevron-up" : "chevron-down"} size={15} />
		</button>
	{/if}
</div>
{#if expanded}
	{#if isMobileBoardLayout}<button type="button" class="mobile-panel-backdrop" tabindex="-1" aria-label="Close source file options" on:click={() => expanded = false}></button>{/if}
	<div class="source-file-popover" role="dialog" aria-modal={isMobileBoardLayout ? "true" : undefined} aria-label="Open matching source files" style={isMobileBoardLayout ? mobilePanelStyle : ""}>
		{#if isMobileBoardLayout}<div class="mobile-panel-heading"><strong>Open matching source files</strong><button type="button" on:click={() => expanded = false}>Done</button></div>{/if}
		{#if !isMobileBoardLayout}<div class="source-file-popover-heading">Open matching source files</div>{/if}
		<div class="source-file-popover-count">
			{pluraliseFile(sourceFilePaths.length)} match the current filter
		</div>
		<div class="source-file-bulk-actions">
			<button type="button" on:click={() => selectAllSourceFiles(true)}>Select all</button>
			<button type="button" on:click={() => selectAllSourceFiles(false)}>Select none</button>
		</div>
		<div class="source-file-open-mode">
			<span>Skip files already open</span>
			<div
				class="checkbox-container source-file-skip-toggle"
				class:is-enabled={sourceFileOpenMode === "unopened"}
				role="switch"
				tabindex="0"
				aria-label="Skip files already open"
				aria-checked={sourceFileOpenMode === "unopened"}
				on:click={toggleSkipAlreadyOpenSourceFiles}
				on:keydown={handleSkipAlreadyOpenSourceFilesKeydown}
			></div>
		</div>
		<div class="source-file-list">
			{#each sourceFilePaths as path (path)}
				<label class="source-file-choice">
					<input
						type="checkbox"
						checked={sourceFileSelection[path] !== false}
						on:change={(event) => setSourceFileChecked(path, event.currentTarget.checked)}
					/>
					<span>{path}</span>
				</label>
			{/each}
		</div>
		<div class="source-file-popover-footer">
			{#if sourceFileOpenMode === "unopened" && selectedSourceFilePaths.length > 0 && eligibleSelectedSourceFileCount === 0}
				<span class="source-file-empty-note">All selected files are already open.</span>
			{/if}
			<button
				type="button"
				class="mod-cta"
				disabled={sourceFilesOpening || eligibleSelectedSourceFileCount === 0}
				on:click={openSelectedSourceFiles}
			>
				{sourceFileOpenMode === "unopened"
					? `Open ${pluraliseFile(eligibleSelectedSourceFileCount).replace("file", "unopened file")}`
					: `Open ${pluraliseFile(selectedSourceFilePaths.length)}`}
			</button>
		</div>
	</div>
{/if}
