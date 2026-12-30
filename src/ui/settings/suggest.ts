import { formatHeading } from "../../parsing/headings";
import { parseMarkdownSource } from "../tasks/markdown_source";
import { AbstractInputSuggest, App, getAllTags, TAbstractFile, TFile, TFolder } from "obsidian";

abstract class BaseInputSuggest<T> extends AbstractInputSuggest<T> {
	constructor(
		app: App,
		private readonly inputEl: HTMLInputElement,
		private readonly onSelectCallback?: () => void,
	) {
		super(app, inputEl);
	}

	protected abstract getText(item: T): string;

	renderSuggestion(item: T, el: HTMLElement): void {
		el.setText(this.getText(item));
	}

	selectSuggestion(item: T): void {
		this.setValue(this.getText(item));
		this.inputEl.dispatchEvent(new Event("input"));
		this.onSelectCallback?.();
		this.close();
	}
}

abstract class VaultPathSuggest<T extends TAbstractFile> extends BaseInputSuggest<T> {
	protected getText(item: T): string {
		return item.path;
	}
}

export class FolderSuggest extends VaultPathSuggest<TFolder> {
	getSuggestions(query: string): TFolder[] {
		const lowerQuery = query.toLowerCase();
		return this.app.vault.getAllLoadedFiles().filter(
			(f): f is TFolder =>
				f instanceof TFolder && f.path !== "/" && f.path.toLowerCase().includes(lowerQuery),
		);
	}
}

export class PathSuggest extends VaultPathSuggest<TAbstractFile> {
	getSuggestions(query: string): TAbstractFile[] {
		const lowerQuery = query.toLowerCase();
		return this.app.vault.getAllLoadedFiles().filter(
			(file) => file.path !== "/" && file.path.toLowerCase().includes(lowerQuery),
		);
	}
}

/** Folder paths plus Markdown files, suitable for task-source selection. */
export class TaskSourcePathSuggest extends VaultPathSuggest<TAbstractFile> {
	getSuggestions(query: string): TAbstractFile[] {
		const lowerQuery = query.toLowerCase();
		return this.app.vault.getAllLoadedFiles().filter(
			(file) =>
				file.path !== "/" &&
				file.path.toLowerCase().includes(lowerQuery) &&
				(file instanceof TFolder || (file instanceof TFile && file.extension === "md")),
		);
	}
}

export class FileSuggest extends VaultPathSuggest<TFile> {
	getSuggestions(query: string): TFile[] {
		const lowerQuery = query.toLowerCase();
		return this.app.vault.getFiles().filter((file) => file.path.toLowerCase().includes(lowerQuery));
	}
}

export class MarkdownFileSuggest extends VaultPathSuggest<TFile> {
	getSuggestions(query: string): TFile[] {
		const lowerQuery = query.toLowerCase();
		return this.app.vault.getMarkdownFiles().filter((file) => file.path.toLowerCase().includes(lowerQuery));
	}
}

export class TagSuggest extends BaseInputSuggest<string> {
	protected getText(tag: string): string {
		return tag;
	}

	getSuggestions(query: string): string[] {
		const tags = new Set(
			this.app.vault.getMarkdownFiles().flatMap((file) => {
				const cache = this.app.metadataCache.getFileCache(file);
				return cache ? getAllTags(cache) ?? [] : [];
			}),
		);
		const lowerQuery = query.toLowerCase();
		return [...tags]
			.map((t) => t.replace(/^#/, ""))
			.filter((tag) => tag.toLowerCase().includes(lowerQuery));
	}
}

export class HeadingSuggest extends BaseInputSuggest<string> {
	constructor(app: App, input: HTMLInputElement, private readonly getPath: () => string) { super(app, input); }
	protected getText(value: string): string { return value; }
	async getSuggestions(query: string): Promise<string[]> {
		const file = this.app.vault.getAbstractFileByPath(this.getPath());
		if (!(file instanceof TFile)) return [];
		const contents = await this.app.vault.cachedRead(file);
		return [...new Set(parseMarkdownSource(contents).flatMap(source => source.heading && !/[\r\n]/.test(source.heading.text)
			? [formatHeading(source.heading)] : []))].filter(value => value.toLowerCase().includes(query.toLowerCase()));
	}
}
