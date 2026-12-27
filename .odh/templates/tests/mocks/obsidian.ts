// @odh:template tests/mocks/obsidian.ts v1
/**
 * Minimal in-process mock of the Obsidian API for headless unit tests.
 *
 * Aliased to the bare `obsidian` specifier by scripts/run-unit-tests.mjs, so
 * every `import ... from "obsidian"` in the source tree resolves to ONE shared
 * instance of this module. Keep it that way: the requestUrl registry and the
 * Notice capture only work when both sides hold the same object.
 *
 * Policy: implement real behaviour for the few APIs that logic depends on
 * (`requestUrl`, `normalizePath`, `Notice`, `Platform`, `apiVersion`,
 * `requireApiVersion`, `getLanguage`). Everything else is a bare class so that
 * transitive UI imports bundle and are never actually exercised by unit tests.
 * If a test needs real UI behaviour, that behaviour belongs in the e2e layer.
 *
 * Helpers marked `__` are test-only; import them from "obsidian" in tests.
 */

export interface RequestUrlParam {
	url: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string;
	throw?: boolean;
	contentType?: string;
}

export interface RequestUrlResponse {
	status: number;
	headers: Record<string, string>;
	text: string;
	json: unknown;
	arrayBuffer?: ArrayBuffer;
}

export type RequestUrlHandler = (
	options: RequestUrlParam,
) => RequestUrlResponse | Promise<RequestUrlResponse>;

interface RegisteredHandler {
	predicate: (url: string) => boolean;
	handler: RequestUrlHandler;
}

const handlers: RegisteredHandler[] = [];
const fallbackHandlers: RegisteredHandler[] = [];

/** Register a requestUrl handler whose predicate matches the request URL. */
export function __registerRequestUrlHandler(
	predicate: (url: string) => boolean,
	handler: RequestUrlHandler,
): void {
	handlers.unshift({ predicate, handler });
}

/** Catch-all handler consulted only when no explicit handler matches. */
export function __setDefaultRequestUrlHandler(handler: RequestUrlHandler): void {
	fallbackHandlers.unshift({ predicate: () => true, handler });
}

/** Remove all requestUrl handlers (call in each test's setup/teardown). */
export function __resetRequestUrl(): void {
	handlers.length = 0;
	fallbackHandlers.length = 0;
}

/** Build a synthetic RequestUrlResponse. A string body is kept verbatim. */
export function __makeResponse(
	status: number,
	body: string | object,
	headers: Record<string, string> = {},
): RequestUrlResponse {
	const text = typeof body === "string" ? body : JSON.stringify(body);
	let json: unknown;
	try {
		json = typeof body === "string" ? JSON.parse(body) : body;
	} catch {
		json = text;
	}
	return { status, headers, text, json };
}

export async function requestUrl(
	urlOrOptions: string | RequestUrlParam,
): Promise<RequestUrlResponse> {
	const options: RequestUrlParam =
		typeof urlOrOptions === "string" ? { url: urlOrOptions } : urlOrOptions;
	for (const { predicate, handler } of handlers) {
		if (predicate(options.url)) return await handler(options);
	}
	for (const { predicate, handler } of fallbackHandlers) {
		if (predicate(options.url)) return await handler(options);
	}
	// Loud by design: an un-stubbed network call in a unit test is a test bug,
	// not something to swallow.
	throw new Error(`No requestUrl handler registered for ${options.url}`);
}

/** Faithful port of Obsidian's normalizePath (note: it does NOT strip ".."). */
export function normalizePath(path: string): string {
	let p = path.replace(/\\/g, "/");
	p = p.replace(/\/+/g, "/");
	p = p.replace(/\/$/, "");
	if (p !== "/") p = p.replace(/^\//, "");
	return p;
}

// --- Notice capture -------------------------------------------------------

export interface CapturedNotice {
	message: string;
	timeout?: number;
}

export const __notices: CapturedNotice[] = [];

export class Notice {
	messageEl: { oncontextmenu: ((event: MouseEvent) => void) | null };

	constructor(message: string, timeout?: number) {
		this.messageEl = { oncontextmenu: null };
		__notices.push({ message: String(message), timeout });
	}

	hide(): void {}
	setMessage(): void {}
}

export function __resetNotices(): void {
	__notices.length = 0;
}

/** True when a captured Notice contains `needle`. */
export function __hasNotice(needle: string): boolean {
	return __notices.some((notice) => notice.message.includes(needle));
}

// --- Platform -------------------------------------------------------------

export const Platform = {
	isMobile: false,
	isDesktop: true,
	isMacOS: true,
	isWindows: false,
	isLinux: false,
	isAndroidApp: false,
	isIosApp: false,
	isMobileApp: false,
	isDesktopApp: false,
	isSafari: false,
};

// --- API version ----------------------------------------------------------

export let apiVersion = "1.11.4";

export function __setApiVersion(version: string): void {
	apiVersion = version;
}

function versionParts(v: string): number[] {
	return String(v)
		.replace(/^v/, "")
		.split(".")
		.map((n) => Number.parseInt(n, 10) || 0);
}

export function requireApiVersion(version: string): boolean {
	const a = versionParts(apiVersion);
	const b = versionParts(version);
	const len = Math.max(a.length, b.length);
	for (let i = 0; i < len; i++) {
		const av = a[i] ?? 0;
		const bv = b[i] ?? 0;
		if (av > bv) return true;
		if (av < bv) return false;
	}
	return true;
}

export function getLanguage(): string {
	return "en";
}

// --- Bare stubs: exist so imports bundle, never driven by unit tests ------

export class Component {
	onload(): void {}
	onunload(): void {}
	load(): void {}
	unload(): void {}
}

export class Events {
	on(): { e: unknown } {
		return { e: null };
	}
	off(): void {}
	trigger(): void {}
}

export class Plugin extends Component {
	app: unknown;
	manifest: unknown;

	constructor(app: unknown, manifest: unknown) {
		super();
		this.app = app;
		this.manifest = manifest;
	}

	addCommand(): void {}
	addRibbonIcon(): void {}
	addStatusBarItem(): { remove(): void } {
		return { remove() {} };
	}
	addSettingTab(): void {}
	registerEvent(): void {}
	registerDomEvent(): void {}
	registerInterval(): number {
		return 0;
	}
	registerObsidianProtocolHandler(): void {}
	async loadData(): Promise<unknown> {
		return null;
	}
	async saveData(): Promise<void> {}
}

export class Modal {
	app: unknown;
	containerEl: unknown;

	constructor(app: unknown) {
		this.app = app;
		this.containerEl = {};
	}

	open(): void {}
	close(): void {}
	onOpen(): void {}
	onClose(): void {}
}

export class ButtonComponent {
	constructor(_el: unknown) {}
	setClass(): this {
		return this;
	}
	setButtonText(): this {
		return this;
	}
	setIcon(): this {
		return this;
	}
	setTooltip(): this {
		return this;
	}
	setCta(): this {
		return this;
	}
	setWarning(): this {
		return this;
	}
	setDestructive(): this {
		return this;
	}
	setDisabled(): this {
		return this;
	}
	onClick(): this {
		return this;
	}
}

export class TextComponent {
	constructor(_el: unknown) {}
	setValue(): this {
		return this;
	}
	setPlaceholder(): this {
		return this;
	}
	setDisabled(): this {
		return this;
	}
	onChange(): this {
		return this;
	}
}

export class TextAreaComponent extends TextComponent {}
export class DropdownComponent extends TextComponent {}
export class ExtraButtonComponent extends ButtonComponent {}

export class Setting {
	settingEl: unknown;

	constructor(_el: unknown) {
		this.settingEl = {};
	}
	setName(): this {
		return this;
	}
	setDesc(): this {
		return this;
	}
	setClass(): this {
		return this;
	}
	addToggle(): this {
		return this;
	}
	addButton(): this {
		return this;
	}
	addText(): this {
		return this;
	}
	addTextArea(): this {
		return this;
	}
	addDropdown(): this {
		return this;
	}
	addExtraButton(): this {
		return this;
	}
	setHeading(): this {
		return this;
	}
}

export class SecretComponent {
	constructor(_app: unknown, _el: unknown) {}
	setValue(): this {
		return this;
	}
	onChange(): this {
		return this;
	}
}

export class SettingGroup {
	constructor(_el: unknown) {}
	setHeading(): this {
		return this;
	}
	addSetting(): this {
		return this;
	}
	addClass(): this {
		return this;
	}
}

export class PluginSettingTab {
	app: unknown;
	plugin: unknown;
	containerEl: unknown;

	constructor(app: unknown, plugin: unknown) {
		this.app = app;
		this.plugin = plugin;
		this.containerEl = {};
	}

	display(): void {}
	hide(): void {}
}

export class SuggestModal<T> extends Modal {
	getSuggestions(_query: string): T[] {
		return [];
	}
	renderSuggestion(_item: T, _el: unknown): void {}
	onChooseSuggestion(_item: T, _evt: unknown): void {}
}

export class FuzzySuggestModal<T> extends SuggestModal<T> {
	scope: { register: (..._args: unknown[]) => void };

	constructor(app: unknown) {
		super(app);
		this.scope = { register: () => {} };
	}
	getItems(): T[] {
		return [];
	}
}

export class AbstractInputSuggest<T> {
	constructor(_app: unknown, _inputEl: unknown) {}
	setValue(): void {}
	close(): void {}
}

export class TAbstractFile {
	path = "";
	name = "";
	parent: unknown = null;
}

export class TFile extends TAbstractFile {
	basename = "";
	extension = "";
	stat = { ctime: 0, mtime: 0, size: 0 };
}

export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];
}

export class ItemView extends Component {
	leaf: unknown;

	constructor(leaf: unknown) {
		super();
		this.leaf = leaf;
	}

	getViewType(): string {
		return "";
	}
	getDisplayText(): string {
		return "";
	}
}

export class MarkdownView extends ItemView {}

export class MenuItem {
	setTitle(): this {
		return this;
	}
	setIcon(): this {
		return this;
	}
	onClick(): this {
		return this;
	}
}

export class Menu {
	addItem(cb?: (item: MenuItem) => void): this {
		cb?.(new MenuItem());
		return this;
	}
	addSeparator(): this {
		return this;
	}
	showAtMouseEvent(): void {}
	showAtPosition(): void {}
}

export function addIcon(): void {}
export function setIcon(): void {}
export function htmlToMarkdown(html: string): string {
	return html;
}
export function markdownToHtml(markdown: string): string {
	return markdown;
}
export function debounce<T extends (...args: never[]) => unknown>(fn: T): T {
	return fn;
}

export const moment = {
	unix(_seconds: number) {
		return {
			format(_fmt?: string): string {
				return "1970-01-01 00:00";
			},
			toString(): string {
				return "1970-01-01 00:00";
			},
		};
	},
};

// --- Polyfills Obsidian provides but plain Node does not ------------------
// Obsidian ships `.contains()` on Array and String; plugin code relies on it.

interface ContainsPolyfill {
	contains(item: unknown): boolean;
}

const arrayProto = Array.prototype as unknown as ContainsPolyfill;
if (typeof arrayProto.contains !== "function") {
	(arrayProto as unknown as { contains(item: unknown): boolean }).contains =
		function (this: unknown[], item: unknown): boolean {
			return this.includes(item);
		};
}

const stringProto = String.prototype as unknown as ContainsPolyfill;
if (typeof stringProto.contains !== "function") {
	(stringProto as unknown as { contains(search: unknown): boolean }).contains =
		function (this: string, search: string): boolean {
			return this.includes(search);
		};
}
