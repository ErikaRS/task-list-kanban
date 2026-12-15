import { Setting, TFile, type App } from "obsidian";
import { z } from "zod";
import {
	defaultSettings,
	ScopeOption,
	type SettingValues,
} from "./settings_store";
import {
	createPathScope,
	setPathScopeActive,
	type PathScopeV2,
} from "../tasks/path_scope";
import { FolderSuggest, PathSuggest, TaskSourcePathSuggest } from "./suggest";
import {
	createStringListEditor,
	normalizePathInput,
	type OverrideChipDecorator,
} from "./setting_controls";

const ScopeOptionSchema = z.enum(ScopeOption);

export interface ScopeSettingsEditorHost {
	readonly app: App;
	readonly settings: SettingValues;
	readonly boardFolderPath: string | null;
	isGlobalDefaultsMode(): boolean;
	onScopeChanged(): void;
	onExcludePathsChanged(): void;
	decorateOverrideChip: OverrideChipDecorator;
}

/**
 * Editor for the Scope section of board/default settings: task source mode,
 * Selected paths (`PathScopeV2`), legacy Selected folders, and Excluded paths.
 */
export class ScopeSettingsEditor {
	private pathScope: PathScopeV2 | undefined;
	private pathScopeErrorEl: HTMLElement | null = null;

	constructor(
		private readonly host: ScopeSettingsEditorHost,
		initialPathScope?: PathScopeV2,
	) {
		this.pathScope = initialPathScope;
		this.seedEmptyPathScopeFromSelectedFolders();
	}

	getPathScope(): PathScopeV2 | undefined {
		return this.pathScope;
	}

	resetDomRefs(): void {
		this.pathScopeErrorEl = null;
	}

	getValidationError(): string | null {
		return !this.host.isGlobalDefaultsMode() &&
			this.host.settings.scope === ScopeOption.SelectedPaths &&
			!(this.pathScope?.includeBoardFolder || (this.pathScope?.paths.length ?? 0) > 0)
			? "Selected paths must include at least one file or folder."
			: null;
	}

	updateValidationError(): string | null {
		const error = this.getValidationError();
		if (this.pathScopeErrorEl) {
			this.pathScopeErrorEl.setText(error ?? "");
			this.pathScopeErrorEl.style.visibility = error ? "visible" : "hidden";
		}
		return error;
	}

	/**
	 * Early Selected-paths builds could persist an empty sidecar alongside a
	 * retained legacy folder list. Treat that combination as uninitialised so
	 * switching to (or reopening) Selected paths keeps the user's sources.
	 */
	private seedEmptyPathScopeFromSelectedFolders(): void {
		const folders = this.host.settings.scopeFolders ?? [];
		if (this.host.isGlobalDefaultsMode() || this.host.settings.scope !== ScopeOption.SelectedPaths) {
			return;
		}
		if (this.pathScope?.paths.length) {
			this.pathScope = this.moveBoardFolderToToggle(this.pathScope);
			return;
		}
		if (folders.length === 0) return;
		const seeded = this.createPathScopeFromFolderEntries(
			folders,
			this.pathScope?.includeBoardFolder ?? false,
		);
		if (!seeded) return;
		this.pathScope = seeded;
	}

	private convertSelectedFoldersToPathScope(
		folders: readonly string[],
	): PathScopeV2 | undefined {
		return this.createPathScopeFromFolderEntries(folders, true) ?? undefined;
	}

	private createPathScopeFromFolderEntries(
		folders: readonly string[],
		includeBoardFolder: boolean,
	): PathScopeV2 | null {
		const paths = this.withoutBoardFolder(folders);
		return createPathScope(
			paths,
			includeBoardFolder || paths.length !== folders.length,
		);
	}

	private withoutBoardFolder(paths: readonly string[]): string[] {
		if (!this.host.boardFolderPath) return [...paths];
		const normalizedBoardFolder = normalizePathInput(this.host.boardFolderPath);
		return paths.filter((path) => normalizePathInput(path) !== normalizedBoardFolder);
	}

	/** The current board folder is represented exclusively by its toggle. */
	private moveBoardFolderToToggle(pathScope: PathScopeV2): PathScopeV2 {
		const pathsWithoutBoardFolder = this.withoutBoardFolder(pathScope.paths);
		if (pathsWithoutBoardFolder.length === pathScope.paths.length) {
			return pathScope;
		}
		return {
			...pathScope,
			paths: pathsWithoutBoardFolder,
			includeBoardFolder: true,
			compatibilityProjection: {
				...pathScope.compatibilityProjection,
				scopeFolders: this.withoutBoardFolder(pathScope.compatibilityProjection.scopeFolders),
			},
		};
	}

	render(scopeSection: HTMLDivElement): void {
		const { app, settings, boardFolderPath } = this.host;
		const scopeContainer = scopeSection.createDiv();

		let folderListContainer: HTMLDivElement | null = null;
		let pathListContainer: HTMLDivElement | null = null;
		let pathListEditor: { refresh: () => void } | undefined;
		let includeBoardToggle: { setValue(value: boolean): unknown } | undefined;

		const updateFolderListVisibility = () => {
			if (!folderListContainer) return;
			folderListContainer.style.display =
				settings.scope === ScopeOption.SelectedFolders
					? "block"
					: "none";
			if (pathListContainer) {
				pathListContainer.style.display =
					settings.scope === ScopeOption.SelectedPaths ? "block" : "none";
			}
		};

		new Setting(scopeContainer)
			.setName("Task source")
			.setDesc("Choose where this board searches for tasks.")
			.addDropdown((dropdown) => {
				dropdown.addOption(ScopeOption.Folder, "Just board folder");
				dropdown.addOption(ScopeOption.Everywhere, "Every folder");
				if (!this.host.isGlobalDefaultsMode()) {
					dropdown.addOption(ScopeOption.SelectedPaths, "Selected paths");
				}
				if (settings.scope === ScopeOption.SelectedFolders) {
					dropdown.addOption(ScopeOption.SelectedFolders, "Selected folders (legacy)");
				}
				dropdown.setValue(settings.scope);
				dropdown.onChange((value) => {
					const validatedValue = ScopeOptionSchema.safeParse(value);
					const previousScope = settings.scope;
					const savedSelectedFolders = settings.scopeFolders ?? [];
					settings.scope = validatedValue.success
						? validatedValue.data
						: defaultSettings.scope;
					if (settings.scope === ScopeOption.SelectedPaths) {
						// Choosing Selected paths from the legacy mode is an explicit
						// conversion. Its folder list wins over any retained path scope.
						const selectedPathScope = previousScope === ScopeOption.SelectedFolders
							? this.convertSelectedFoldersToPathScope(savedSelectedFolders)
							: this.pathScope;
						if (!selectedPathScope) {
							this.seedEmptyPathScopeFromSelectedFolders();
						}
						this.pathScope = selectedPathScope
							?? this.pathScope
							?? this.createPathScopeFromFolderEntries(savedSelectedFolders, false)
							?? undefined;
					} else if (this.pathScope) {
						this.pathScope = setPathScopeActive(
							this.pathScope,
							false,
							settings.scope,
							settings.scopeFolders ?? [],
						) ?? this.pathScope;
					}
					updateFolderListVisibility();
					includeBoardToggle?.setValue(this.pathScope?.includeBoardFolder ?? false);
					pathListEditor?.refresh();
					this.host.onScopeChanged();
				});
			})
			.then((setting) => this.host.decorateOverrideChip(setting.nameEl, ["scope"]));

		if (this.host.isGlobalDefaultsMode()) {
			scopeContainer.createEl("p", {
				text: "Selected folder paths stay board-local. The global default only chooses the scope mode.",
				cls: "setting-item-description",
			});
		} else {
			// Selected folders list UI
			folderListContainer = scopeContainer.createDiv({
				cls: "settings-list-indent settings-list-block",
			});
			createStringListEditor(app, folderListContainer, {
				placeholder: "e.g., projects/active",
				normalize: normalizePathInput,
				// The board's own folder is already included implicitly.
				reject: (value) => value === boardFolderPath,
				getItems: () => settings.scopeFolders ?? [],
				setItems: (items) => {
					settings.scopeFolders = items;
				},
				renderItems: () =>
					(settings.scopeFolders ?? []).filter(
						(folder) => folder !== boardFolderPath,
					),
				createSuggest: (inputEl, commit) => {
					new FolderSuggest(app, inputEl, commit);
				},
				onChanged: () => this.host.onScopeChanged(),
				removeStyle: "icon",
				warnWhenMissingFromVault: true,
				pinnedRow: boardFolderPath
					? { label: boardFolderPath, badge: " (this board)" }
					: undefined,
			});
			updateFolderListVisibility();

			pathListContainer = scopeContainer.createDiv({
				cls: "settings-list-indent settings-list-block",
			});
			const includeBoardSetting = new Setting(pathListContainer)
				.setName("Include this board's folder")
				.setDesc("Tasks beside this board are included unless an excluded path removes them.");
			includeBoardSetting.addToggle((toggle) => {
				includeBoardToggle = toggle;
				toggle.setValue(this.pathScope?.includeBoardFolder ?? false).onChange((value) => {
					const current = this.pathScope ?? createPathScope([], false);
					this.pathScope = current
						? {
							...current,
							paths: this.withoutBoardFolder(current.paths),
							includeBoardFolder: value,
							compatibilityProjection: {
								...current.compatibilityProjection,
								scopeFolders: this.withoutBoardFolder(
									current.compatibilityProjection.scopeFolders,
								),
							},
						}
						: undefined;
					pathListEditor?.refresh();
					this.host.onScopeChanged();
				});
			});
			pathListEditor = createStringListEditor(app, pathListContainer, {
				placeholder: "e.g., daily/{{YYYY-MM-DD}}.md or projects/active",
				normalize: normalizePathInput,
				reject: (value) => {
					if (value === boardFolderPath) return true;
					const target = app.vault.getAbstractFileByPath(value);
					if (target instanceof TFile && target.extension !== "md") return true;
					return createPathScope(
						[...(this.pathScope?.paths ?? []), value],
						this.pathScope?.includeBoardFolder ?? false,
					) === null;
				},
				rejectionMessage:
					"Enter a vault-relative Markdown path or folder. Use the board-folder toggle for this board's folder.",
				getItems: () => this.pathScope?.paths ?? [],
				setItems: (items) => {
					const existing = this.pathScope;
					this.pathScope = createPathScope(
						this.withoutBoardFolder(items),
						existing?.includeBoardFolder ?? false,
					) ?? existing;
				},
				createSuggest: (inputEl, commit) => {
					new TaskSourcePathSuggest(app, inputEl, commit);
				},
				onChanged: () => this.host.onScopeChanged(),
				removeStyle: "icon",
				warnWhenMissingFromVault: true,
				pinnedRow: () =>
					this.pathScope?.includeBoardFolder && boardFolderPath
						? { label: boardFolderPath, badge: " (this board)" }
						: undefined,
			});
			this.pathScopeErrorEl = pathListContainer.createDiv({
				cls: "setting-error-message",
			});
			this.pathScopeErrorEl.setCssStyles({
				color: "var(--text-error)",
				fontSize: "var(--font-smallest)",
				fontStyle: "italic",
				marginTop: "4px",
				minHeight: "1.2em",
				visibility: "hidden",
			});
			this.updateValidationError();
			updateFolderListVisibility();
		}

		// --- Excluded paths UI ---
		const excludeContainer = scopeSection.createDiv({ cls: "settings-subsection" });

		new Setting(excludeContainer)
			.setName("Excluded paths")
			.setDesc(
				"Folders and files the board skips after included folders are chosen."
			)
			.then((setting) => this.host.decorateOverrideChip(setting.nameEl, ["excludePaths"]));

		const excludeInputContainer = excludeContainer.createDiv({ cls: "settings-list-indent" });
		createStringListEditor(app, excludeInputContainer, {
			placeholder: "e.g., templates or notes/scratch.md",
			normalize: normalizePathInput,
			// The board's own folder can't be excluded directly.
			reject: (value) => value === boardFolderPath,
			getItems: () => settings.excludePaths ?? [],
			setItems: (items) => {
				settings.excludePaths = items;
			},
			createSuggest: (inputEl, commit) => {
				new PathSuggest(app, inputEl, commit);
			},
			onChanged: () => this.host.onExcludePathsChanged(),
			removeStyle: "icon",
			warnWhenMissingFromVault: true,
		});
	}
}
