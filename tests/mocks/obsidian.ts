/**
 * Minimal in-process mock of the Obsidian API for headless unit tests.
 *
 * This file is aliased to the `obsidian` package specifier (see
 * scripts/run-unit-tests.mjs) so that every `import ... from "obsidian"` in the
 * source tree resolves to a single shared instance of this module. Keeping a
 * single instance matters: the `requestUrl` handler registry and `Notice`
 * capture below must be the same object the code-under-test talks to.
 *
 * Only the surface actually exercised by src/ is stubbed with real behaviour
 * (`requestUrl`, `normalizePath`, `Notice`, `Platform`, `apiVersion`,
 * `requireApiVersion`, `getLanguage`). Everything else (`Modal`, `Setting`,
 * etc.) is a bare class so the transitive UI imports bundle and are never
 * actually constructed by unit tests.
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

/** Register a catch-all handler consulted only when no explicit handler matches. */
export function __setDefaultRequestUrlHandler(handler: RequestUrlHandler): void {
	fallbackHandlers.unshift({ predicate: () => true, handler });
}

/** Remove all requestUrl handlers (call in each test's setup/teardown). */
export function __resetRequestUrl(): void {
	handlers.length = 0;
	fallbackHandlers.length = 0;
}

/** Build a synthetic RequestUrlResponse (string body is kept verbatim + JSON-parsed). */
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
		if (predicate(options.url)) {
			return await handler(options);
		}
	}
	for (const { predicate, handler } of fallbackHandlers) {
		if (predicate(options.url)) {
			return await handler(options);
		}
	}
	throw new Error(`No requestUrl handler registered for ${options.url}`);
}

/** Faithful port of Obsidian's normalizePath (does not strip `..`). */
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
		__notices.push({ message, timeout });
	}

	hide(): void {}

	setMessage(): void {}
}

export function __resetNotices(): void {
	__notices.length = 0;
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

export let apiVersion = "1.13.4";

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

// --- Stubs used only to satisfy transitive UI imports --------------------

export class Plugin {
	app: unknown;
	manifest: unknown;

	constructor(app: unknown, manifest: unknown) {
		this.app = app;
		this.manifest = manifest;
	}

	addCommand(): void {}
	addRibbonIcon(): void {}
	addSettingTab(): void {}
	registerEvent(): void {}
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

	constructor(app: unknown) {
		this.app = app;
	}

	open(): void {}
	close(): void {}
	onOpen(): void {}
	onClose(): void {}
}

export interface CapturedButton {
	text: string;
	onClick?: (event: Event) => void;
}

/** Every standalone ButtonComponent created since the last __resetSettingComponents(). */
export const __buttonComponents: CapturedButton[] = [];

export class ButtonComponent {
	private readonly captured: CapturedButton = { text: "" };

	constructor(_el: unknown) {
		__buttonComponents.push(this.captured);
	}
	setClass(): this {
		return this;
	}
	setButtonText(text: string): this {
		this.captured.text = text;
		return this;
	}
	setCta(): this {
		return this;
	}
	onClick(handler: (event: Event) => void): this {
		this.captured.onClick = handler;
		return this;
	}
}

export interface CapturedToggle {
	value: boolean;
	onChange?: (value: boolean) => void | Promise<void>;
}

export interface CapturedText {
	value: string;
	placeholder: string;
	inputEl: { type: string; min: string; validity: { badInput: boolean }; addEventListener: () => void; addClass: () => void };
	onChange?: (value: string) => void | Promise<void>;
}

export interface CapturedSetting {
	name: string;
	toggles: CapturedToggle[];
	texts: CapturedText[];
}

export const __settingComponents: CapturedSetting[] = [];

/** Headings of every SettingGroup created since the last reset. */
export const __settingGroupHeadings: string[] = [];

export function __resetSettingComponents(): void {
	__settingComponents.length = 0;
	__settingGroupHeadings.length = 0;
	__buttonComponents.length = 0;
}

export class ToggleComponent {
	private readonly captured: CapturedToggle = { value: false };

	constructor(captured?: CapturedToggle) {
		if (captured) this.captured = captured;
	}

	setValue(value: boolean): this {
		this.captured.value = value;
		return this;
	}

	onChange(handler: (value: boolean) => void | Promise<void>): this {
		this.captured.onChange = handler;
		return this;
	}
}

export class Setting {
	private readonly captured: CapturedSetting = { name: "", toggles: [], texts: [] };

	constructor(_el: unknown) {
		__settingComponents.push(this.captured);
	}

	setName(name: string): this {
		this.captured.name = name;
		return this;
	}
	setDesc(): this {
		return this;
	}
	addToggle(callback: (component: ToggleComponent) => void): this {
		const toggle: CapturedToggle = { value: false };
		this.captured.toggles.push(toggle);
		callback(new ToggleComponent(toggle));
		return this;
	}
	addText(callback: (component: TextComponent) => void): this {
		const text = newCapturedText();
		this.captured.texts.push(text);
		callback(new TextComponent(text));
		return this;
	}
	addButton(): this {
		return this;
	}
	setHeading(): this {
		return this;
	}
}

export class SecretComponent {}
export class SettingGroup {
	constructor(_el: unknown) {}
	setHeading(heading: string): this {
		__settingGroupHeadings.push(heading);
		return this;
	}
	addSearch(): this {
		return this;
	}
	addSetting(): this {
		return this;
	}
}
export class PluginSettingTab {}
export class SuggestModal<T> {
	app: unknown;
	limit = 100;
	title = "";
	placeholder = "";
	instructions: unknown[] = [];

	constructor(app: unknown) {
		this.app = app;
	}

	setTitle(title: string): this {
		this.title = title;
		return this;
	}

	setPlaceholder(placeholder: string): this {
		this.placeholder = placeholder;
		return this;
	}

	setInstructions(instructions: unknown[]): this {
		this.instructions = instructions;
		return this;
	}
}
export class FuzzySuggestModal<T> {
	app: unknown;
	scope: { register: (..._args: unknown[]) => void };

	constructor(app: unknown) {
		this.app = app;
		this.scope = { register: () => {} };
	}
}
function newCapturedText(): CapturedText {
	return {
		value: "",
		placeholder: "",
		inputEl: { type: "text", min: "", validity: { badInput: false }, addEventListener: () => {}, addClass: () => {} },
	};
}

export class TextComponent {
	readonly inputEl: CapturedText["inputEl"];
	private readonly captured: CapturedText;

	constructor(captured: CapturedText = newCapturedText()) {
		this.captured = captured;
		this.inputEl = captured.inputEl;
	}

	setPlaceholder(placeholder: string): this {
		this.captured.placeholder = placeholder;
		return this;
	}

	setValue(value: string): this {
		this.captured.value = value;
		return this;
	}

	onChange(handler: (value: string) => void | Promise<void>): this {
		this.captured.onChange = handler;
		return this;
	}
}

export class SearchComponent {}

export class TFile {}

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

export function addIcon(): void {}

// --- Polyfills Obsidian provides but plain Node does not -------------------

// BRAT (and Obsidian itself) call `.contains()` on arrays and strings. Add the
// aliases Obsidian ships so the source functions behave identically in Node.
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
