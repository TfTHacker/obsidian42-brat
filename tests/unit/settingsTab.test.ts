import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import {
	__resetSettingComponents,
	__setApiVersion,
	__settingComponents,
	__settingGroupHeadings,
	type ExtraButtonComponent,
	Setting as ObsidianSetting,
	type Setting,
	type SettingGroup,
} from "obsidian";
import type BratPlugin from "../../src/main";
import { de } from "../../src/i18n/locales/de";
import { en } from "../../src/i18n/locales/en";
import { ja } from "../../src/i18n/locales/ja";
import { zhCn } from "../../src/i18n/locales/zh-cn";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";
import AddNewPluginModal from "../../src/ui/AddNewPluginModal";
import AddNewSnippet from "../../src/ui/AddNewSnippet";
import AddNewTheme from "../../src/ui/AddNewTheme";
import { BratSettingsTab } from "../../src/ui/SettingsTab";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
(globalThis as { document: Document }).document = dom.window.document as unknown as Document;
(globalThis as { DocumentFragment: typeof DocumentFragment }).DocumentFragment = dom.window.DocumentFragment;
Object.assign(dom.window.DocumentFragment.prototype, {
	createDiv(this: DocumentFragment, options?: { text?: string; cls?: string; title?: string }): HTMLDivElement {
		const div = this.ownerDocument.createElement("div");
		if (options?.text !== undefined) div.textContent = options.text;
		if (options?.cls) div.className = options.cls;
		if (options?.title) div.title = options.title;
		this.appendChild(div);
		return div;
	},
	createEl(this: DocumentFragment, tag: string, options?: { text?: string; href?: string }): HTMLElement {
		const el = this.ownerDocument.createElement(tag);
		if (options?.text !== undefined) el.textContent = options.text;
		if (options?.href) el.setAttribute("href", options.href);
		this.appendChild(el);
		return el;
	},
});
Object.assign(dom.window.HTMLElement.prototype, {
	createSpan(this: HTMLElement, options?: { text?: string }): HTMLSpanElement {
		const span = this.ownerDocument.createElement("span");
		if (options?.text !== undefined) span.textContent = options.text;
		this.appendChild(span);
		return span;
	},
	createEl(this: HTMLElement, tag: string, options?: { text?: string; href?: string }): HTMLElement {
		const el = this.ownerDocument.createElement(tag);
		if (options?.text !== undefined) el.textContent = options.text;
		if (options?.href) el.setAttribute("href", options.href);
		this.appendChild(el);
		return el;
	},
	appendText(this: HTMLElement, text: string): void {
		this.appendChild(this.ownerDocument.createTextNode(text));
	},
});

const PLUGINS_PAGE = "Plugins";
const THEMES_PAGE = "Themes";
const SNIPPETS_PAGE = "CSS snippet list";
const PAGE_NAMES = [PLUGINS_PAGE, THEMES_PAGE, SNIPPETS_PAGE, "Monitoring"];
const LEGACY_GROUP_HEADINGS = ["GitHub Personal Access Token", ...PAGE_NAMES];

const GENERAL_SETTING_KEYS = [
	"enableAfterInstall",
	"selectLatestPluginVersionByDefault",
	"updateAtStartup",
	"updateThemesAtStartup",
	"updateSnippetsAtStartup",
	"preferStableThemeCss",
	"stableReleasesOnly",
	"allowIncompatiblePlugins",
];

interface Definition {
	type?: string;
	name?: string;
	heading?: string;
	desc?: string;
	items?: Definition[];
	searchable?: boolean;
	addItem?: unknown;
	displayValue?: string | (() => string);
	status?: "warning" | null | (() => "warning" | null);
	control?: { type: string; key?: string };
	search?: {
		match: (definition: { name?: string; desc?: string; aliases?: string[] }, query: string) => boolean;
	};
	render?: (setting: Setting, group: SettingGroup) => void | (() => void);
}

class FakeButton {
	icon = "";
	text = "";
	click: () => void = () => {};
	destructiveCalls = 0;
	warningCalls = 0;
	buttonEl = { textContent: "" };

	setIcon(icon: string): this {
		this.icon = icon;
		return this;
	}
	setTooltip(): this {
		return this;
	}
	setDestructive(): this {
		this.destructiveCalls++;
		return this;
	}
	setWarning(): this {
		this.warningCalls++;
		return this;
	}
	setDisabled(): this {
		return this;
	}
	setButtonText(text: string): this {
		this.text = text;
		return this;
	}
	setCta(): this {
		return this;
	}
	onClick(handler: () => void): this {
		this.click = handler;
		return this;
	}
}

class FakeSetting {
	desc = "";
	readonly settingEl = { addClass: () => {} };
	readonly buttons: FakeButton[] = [];

	setName(): this {
		return this;
	}
	setDesc(desc: string | DocumentFragment): this {
		this.desc = typeof desc === "string" ? desc : (desc.textContent ?? "");
		return this;
	}
	addExtraButton(): this {
		return this;
	}
	addButton(callback: (button: ExtraButtonComponent) => void): this {
		const button = new FakeButton();
		this.buttons.push(button);
		callback(button as unknown as ExtraButtonComponent);
		return this;
	}
}

function makePlugin(): BratPlugin {
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	return {
		settings,
		app: {
			secretStorage: { getSecret: () => "" },
			setting: { close: () => {}, updatePluginSection: () => {} },
			plugins: { manifests: {} },
			customCss: { themes: {} },
		},
		betaPlugins: {
			displayAddNewPluginModal: () => {},
			updatePlugin: async () => false,
			deletePlugin: () => {},
		},
		saveSettings: async () => {},
	} as unknown as BratPlugin;
}

function definitionsFor(plugin: BratPlugin): Definition[] {
	const tab = new BratSettingsTab(plugin.app, plugin);
	return tab.getSettingDefinitions() as unknown as Definition[];
}

function pageNamed(definitions: Definition[], name: string): Definition {
	const page = definitions.find((definition) => definition.type === "page" && definition.name === name);
	assert.ok(page, `settings must have a "${name}" page`);
	return page;
}

function listOn(definitions: Definition[], pageName: string): Definition {
	const list = pageNamed(definitions, pageName).items?.find((item) => item.type === "list");
	assert.ok(list, `"${pageName}" must contain its list`);
	return list;
}

function valueOf<T>(value: T | (() => T)): T {
	return typeof value === "function" ? (value as () => T)() : value;
}

function renderAddRow(list: Definition): FakeSetting {
	const setting = new FakeSetting();
	list.items?.[0].render?.(setting as unknown as Setting, {} as SettingGroup);
	return setting;
}

afterEach(() => {
	__setApiVersion("1.13.4");
	__resetSettingComponents();
});

test("every locale names the plugin and theme pages without the beta prefix", () => {
	const headings = {
		en: [en.settings.betaPluginList.heading, en.settings.betaThemeList.heading],
		de: [de.settings.betaPluginList.heading, de.settings.betaThemeList.heading],
		ja: [ja.settings.betaPluginList.heading, ja.settings.betaThemeList.heading],
		"zh-cn": [zhCn.settings.betaPluginList.heading, zhCn.settings.betaThemeList.heading],
	};

	assert.deepEqual(headings, {
		en: ["Plugins", "Themes"],
		de: ["Plugins", "Themes"],
		ja: ["プラグイン", "テーマ"],
		"zh-cn": ["插件", "主题"],
	});
});

test("declarative general settings keep every general toggle on the root page", () => {
	const definitions = definitionsFor(makePlugin());
	const keys = definitions.flatMap((item) => (item.control?.key ? [item.control.key] : []));

	assert.deepEqual(keys, GENERAL_SETTING_KEYS);
});

test("the GitHub token sits on the root page below the general settings", () => {
	const definitions = definitionsFor(makePlugin());
	assert.equal(
		definitions.some((definition) => definition.type === "page" && definition.name === "GitHub Personal Access Token"),
		false,
		"the token must not be a page of its own",
	);
	const group = definitions.find((definition) => definition.type === "group");
	assert.equal(group?.heading, "GitHub Personal Access Token");
	assert.equal(group?.items?.[0].name, "Personal access token");
});

test("plugin, theme and snippet list searches remain available below the former API gate", () => {
	__setApiVersion("1.12.0");
	const plugin = makePlugin();
	plugin.settings.pluginList = ["owner/example"];
	plugin.settings.themesList = [{ repo: "owner/theme", lastUpdate: "checksum" }];
	plugin.settings.snippetsList = [{ repo: "owner/snippets", path: "css/a.css", checksums: [] }];
	const definitions = definitionsFor(plugin);

	for (const list of [listOn(definitions, PLUGINS_PAGE), listOn(definitions, THEMES_PAGE), listOn(definitions, SNIPPETS_PAGE)]) {
		assert.ok(list.search, "every settings list must expose search on the new baseline");
		assert.equal(list.search.match({ name: "Owner/Example" }, " example "), true);
		assert.equal(list.search.match({ name: "Owner/Example" }, "missing"), false);
	}
});

test("missing-secret and removal plugin buttons use destructive styling", () => {
	const plugin = makePlugin();
	plugin.settings.pluginList = ["owner/example"];
	plugin.settings.pluginSubListFrozenVersion = [{ repo: "owner/example", version: "latest", tokenName: "brat-missing" }];
	const list = listOn(definitionsFor(plugin), PLUGINS_PAGE);
	const repositoryItem = list.items?.find((item) => item.name === "owner/example");
	assert.ok(repositoryItem?.render, "tracked repository must have a declarative renderer");

	const setting = new FakeSetting();
	repositoryItem.render(setting as unknown as Setting, {} as SettingGroup);
	assert.deepEqual(
		setting.buttons.map((button) => button.icon),
		["sync", "pause", "edit", "cross"],
	);
	const pauseButton = setting.buttons.find((button) => button.icon === "pause");
	assert.equal(pauseButton?.destructiveCalls, 0, "pause must not use destructive styling");
	for (const button of setting.buttons.filter((candidate) => candidate !== pauseButton)) {
		assert.equal(button.destructiveCalls, 1, `${button.icon} must use setDestructive()`);
		assert.equal(button.warningCalls, 0, `${button.icon} must not use legacy setWarning()`);
	}
});

test("theme removal uses destructive styling", () => {
	const plugin = makePlugin();
	plugin.settings.themesList = [{ repo: "owner/theme", lastUpdate: "checksum" }];
	const themeItem = listOn(definitionsFor(plugin), THEMES_PAGE).items?.find((item) => item.name === "owner/theme");
	assert.ok(themeItem?.render, "tracked theme must have a declarative renderer");

	const setting = new FakeSetting();
	themeItem.render(setting as unknown as Setting, {} as SettingGroup);
	const removeButton = setting.buttons.find((button) => button.icon === "cross");
	assert.ok(removeButton, "theme must have a removal button");
	assert.equal(removeButton.destructiveCalls, 1);
	assert.equal(removeButton.warningCalls, 0);
});

test("snippet list shows each tracked snippet with a removal button", () => {
	const plugin = makePlugin();
	plugin.settings.snippetsList = [{ repo: "owner/snippets", path: "css/a.css", checksums: [] }];
	const snippetItem = listOn(definitionsFor(plugin), SNIPPETS_PAGE).items?.find((item) => item.name === "owner/snippets/css/a.css");
	assert.ok(snippetItem?.render, "tracked snippet must have a declarative renderer");

	const setting = new FakeSetting();
	snippetItem.render(setting as unknown as Setting, {} as SettingGroup);
	assert.deepEqual(
		setting.buttons.map((button) => button.icon),
		["cross"],
	);
	assert.equal(setting.buttons[0].destructiveCalls, 1);
	assert.equal(setting.buttons[0].warningCalls, 0);
});

test("theme rows show the installed version, followed by the theme's own settings", () => {
	const plugin = makePlugin();
	plugin.app.customCss.themes = { Example: { version: "2.0.1" } } as unknown as typeof plugin.app.customCss.themes;
	plugin.settings.themesList = [
		{ repo: "owner/installed", lastUpdate: "1", themeName: "Example" },
		{ repo: "owner/aged", lastUpdate: "1", themeName: "Example", minimumReleaseAgeDays: 3 },
		{ repo: "owner/removed", lastUpdate: "1", themeName: "Removed" },
		{ repo: "owner/older-entry", lastUpdate: "1" },
	];
	const items = listOn(definitionsFor(plugin), THEMES_PAGE).items ?? [];
	const row = (name: string): string => {
		const item = items.find((definition) => definition.name === name);
		assert.ok(item?.render, `${name} must have a declarative renderer`);
		const setting = new FakeSetting();
		item.render(setting as unknown as Setting, {} as SettingGroup);
		assert.equal(setting.desc, item.desc, "the row and its search text must agree");
		return setting.desc;
	};

	assert.equal(row("owner/installed"), "Installed: 2.0.1");
	assert.match(row("owner/aged"), /^Installed: 2\.0\.1 .*3/);
	assert.equal(row("owner/removed"), "Installed: not found");
	assert.equal(row("owner/older-entry"), "Installed: unknown");
});

test("legacy display exposes the same general toggles as declarative settings", async () => {
	const plugin = makePlugin();
	const tab = new BratSettingsTab(plugin.app, plugin);
	(tab as unknown as { containerEl: unknown }).containerEl = { empty: () => {}, addClass: () => {} };

	tab.display();
	const toggles = __settingComponents.flatMap((setting) => setting.toggles);
	const changedKeys: string[] = [];
	for (const toggle of toggles) {
		assert.ok(toggle.onChange, "displayed toggle must register an onChange handler");
		const before = { ...plugin.settings };
		await toggle.onChange(!toggle.value);
		const changed = Object.keys(before).filter((key) => before[key as keyof Settings] !== plugin.settings[key as keyof Settings]);
		assert.equal(changed.length, 1, "each toggle must update exactly one setting");
		changedKeys.push(changed[0]);
	}

	assert.deepEqual(changedKeys, GENERAL_SETTING_KEYS);
});

test("settings open on the general toggles, followed by a short list of pages", () => {
	const plugin = makePlugin();
	plugin.settings.pluginList = Array.from({ length: 30 }, (_, index) => `owner/plugin-${index}`);
	const definitions = definitionsFor(plugin);

	const pageTypes = definitions.slice(0, GENERAL_SETTING_KEYS.length).map((definition) => definition.control?.type);
	assert.deepEqual(
		pageTypes,
		GENERAL_SETTING_KEYS.map(() => "toggle"),
		"general toggles must be the first rows",
	);
	assert.deepEqual(
		definitions.filter((definition) => definition.type === "page").map((definition) => definition.name),
		PAGE_NAMES,
	);
	assert.equal(
		definitions.some((definition) => definition.type === "page" && definition.name === "General"),
		false,
		"General is the root content, not a page",
	);
});

test("every setting is a searchable item on exactly one page", () => {
	const plugin = makePlugin();
	plugin.settings.pluginList = ["owner/example"];
	plugin.settings.themesList = [{ repo: "owner/theme", lastUpdate: "checksum" }];
	const definitions = definitionsFor(plugin);
	const searchableNames = (items: Definition[] = []): string[] =>
		items.flatMap((item) => (item.items ? searchableNames(item.items) : item.searchable === false ? [] : [item.name ?? ""]));

	const rootNames = searchableNames(definitions.filter((definition) => definition.type !== "page"));
	assert.equal(
		rootNames.length,
		GENERAL_SETTING_KEYS.length + 2,
		"root carries the general settings, the release age field and the token row",
	);
	const countPerPage = PAGE_NAMES.map((name) => searchableNames(pageNamed(definitions, name).items).length);
	assert.deepEqual(countPerPage, [1, 1, 0, 6]);
	const names = searchableNames(definitions);
	assert.ok(
		names.every((name) => name !== ""),
		"an unnamed item cannot be found by search",
	);
	assert.equal(new Set(names).size, names.length);
});

test("plugin, theme and snippet page entries show how many are tracked, without rebuilding the definitions", () => {
	const plugin = makePlugin();
	const definitions = definitionsFor(plugin);
	const counts = () => [PLUGINS_PAGE, THEMES_PAGE, SNIPPETS_PAGE].map((name) => valueOf(pageNamed(definitions, name).displayValue));

	assert.deepEqual(counts(), ["0", "0", "0"]);
	plugin.settings.pluginList = ["owner/one", "owner/two"];
	plugin.settings.themesList = [{ repo: "owner/theme", lastUpdate: "checksum" }];
	plugin.settings.snippetsList = [{ repo: "owner/snippets", path: "css/a.css", checksums: [] }];
	assert.deepEqual(counts(), ["2", "1", "1"]);
});

test("plugin page entry warns only while a tracked plugin's token secret is missing", () => {
	const plugin = makePlugin();
	let secret = "";
	(plugin.app as unknown as { secretStorage: { getSecret: () => string } }).secretStorage.getSecret = () => secret;
	plugin.settings.pluginList = ["owner/public", "owner/private"];
	plugin.settings.pluginSubListFrozenVersion = [{ repo: "owner/public", version: "latest" }];
	const status = () => valueOf(pageNamed(definitionsFor(plugin), PLUGINS_PAGE).status);

	assert.equal(status(), null, "a plugin without a token needs no secret");

	plugin.settings.pluginSubListFrozenVersion.push({ repo: "owner/private", version: "latest", tokenName: "brat-private" });
	assert.equal(status(), "warning");

	secret = "token";
	assert.equal(status(), null, "the warning must clear once the secret exists");

	secret = "";
	plugin.settings.pluginList = ["owner/public"];
	assert.equal(status(), null, "leftover version data of an untracked plugin must not warn");
});

test("each list starts with a labelled add button instead of the list's plus icon", () => {
	const plugin = makePlugin();
	const opened: string[] = [];
	plugin.betaPlugins.displayAddNewPluginModal = () => void opened.push("plugin");
	const originalThemeOpen = AddNewTheme.prototype.open;
	const originalSnippetOpen = AddNewSnippet.prototype.open;
	AddNewTheme.prototype.open = () => void opened.push("theme");
	AddNewSnippet.prototype.open = () => void opened.push("snippet");
	try {
		const definitions = definitionsFor(plugin);
		for (const [pageName, label] of [
			[PLUGINS_PAGE, "Add beta plugin"],
			[THEMES_PAGE, "Add beta theme"],
			[SNIPPETS_PAGE, "Add CSS snippet"],
		]) {
			const list = listOn(definitions, pageName);
			assert.equal(list.addItem, undefined, "the add action must not be offered twice");
			assert.equal(list.items?.[0].searchable, false, "filtering must not hide the add button");
			const row = renderAddRow(list);
			assert.deepEqual(
				row.buttons.map((button) => button.text),
				[label],
			);
			row.buttons[0].click();
		}
	} finally {
		AddNewTheme.prototype.open = originalThemeOpen;
		AddNewSnippet.prototype.open = originalSnippetOpen;
	}
	assert.deepEqual(opened, ["plugin", "theme", "snippet"]);
});

test("an empty list says so and has no filter", () => {
	const plugin = makePlugin();
	const emptyLists = definitionsFor(plugin);
	assert.equal(renderAddRow(listOn(emptyLists, PLUGINS_PAGE)).desc, "No beta plugins added yet.");
	assert.equal(renderAddRow(listOn(emptyLists, THEMES_PAGE)).desc, "No beta themes added yet.");
	assert.equal(renderAddRow(listOn(emptyLists, SNIPPETS_PAGE)).desc, "No CSS snippets added yet.");
	assert.equal(listOn(emptyLists, PLUGINS_PAGE).search, undefined);
	assert.equal(listOn(emptyLists, THEMES_PAGE).search, undefined);
	assert.equal(listOn(emptyLists, SNIPPETS_PAGE).search, undefined);

	plugin.settings.pluginList = ["owner/example"];
	const row = renderAddRow(listOn(definitionsFor(plugin), PLUGINS_PAGE));
	assert.match(row.desc, /Learn more$/);
	assert.doesNotMatch(row.desc, /No beta plugins/);
});

test("closing an add dialog refreshes the settings and keeps the page it was opened from", () => {
	const plugin = makePlugin();
	const calls: string[] = [];
	const setting = {
		activeTab: null as { id: string } | null,
		open: () => void calls.push("open"),
		openTabById: (id: string) => void calls.push(`openTabById:${id}`),
	};
	(plugin as unknown as { APP_ID: string }).APP_ID = "obsidian42-brat";
	(plugin.app as unknown as { setting: unknown }).setting = setting;
	(plugin as unknown as { settingsTab: unknown }).settingsTab = { update: () => void calls.push("update") };
	const dialogs = [new AddNewPluginModal(plugin, plugin.betaPlugins, true), new AddNewTheme(plugin, true)];

	for (const dialog of dialogs) {
		calls.length = 0;
		setting.activeTab = { id: "obsidian42-brat" };
		dialog.onClose();
		assert.deepEqual(calls, ["update", "open"], "openTabById() would go back to the first settings page");

		calls.length = 0;
		setting.activeTab = null;
		dialog.onClose();
		assert.deepEqual(calls, ["update", "open", "openTabById:obsidian42-brat"]);
	}
});

test("adding a theme from its page leaves the settings open underneath", () => {
	const plugin = makePlugin();
	let closed = 0;
	(plugin.app as unknown as { setting: { close: () => void } }).setting.close = () => void closed++;
	const originalOpen = AddNewTheme.prototype.open;
	AddNewTheme.prototype.open = () => {};
	try {
		renderAddRow(listOn(definitionsFor(plugin), THEMES_PAGE)).buttons[0].click();
	} finally {
		AddNewTheme.prototype.open = originalOpen;
	}
	assert.equal(closed, 0);
});

test("legacy display still shows every section on one page", () => {
	const plugin = makePlugin();
	const tab = new BratSettingsTab(plugin.app, plugin);
	(tab as unknown as { containerEl: unknown }).containerEl = { empty: () => {}, addClass: () => {} };

	tab.display();
	// The general toggles have no heading here; their own test above covers them.
	assert.deepEqual(__settingGroupHeadings, LEGACY_GROUP_HEADINGS);
});

test("adding or editing from a list page updates that list", () => {
	const plugin = makePlugin();
	plugin.settings.pluginList = ["owner/example"];
	const tab = new BratSettingsTab(plugin.app, plugin);
	let updates = 0;
	tab.update = () => void updates++;
	const definitions = tab.getSettingDefinitions() as unknown as Definition[];
	const submit: ((() => void) | undefined)[] = [];
	plugin.betaPlugins.displayAddNewPluginModal = (...args) => void submit.push(args[5]);
	const originalOpen = AddNewTheme.prototype.open;
	AddNewTheme.prototype.open = function (this: AddNewTheme) {
		submit.push(this.onSubmitted);
	};
	try {
		renderAddRow(listOn(definitions, PLUGINS_PAGE)).buttons[0].click();
		renderAddRow(listOn(definitions, THEMES_PAGE)).buttons[0].click();
		const row = new FakeSetting();
		listOn(definitions, PLUGINS_PAGE).items?.[1].render?.(row as unknown as Setting, {} as SettingGroup);
		row.buttons.find((button) => button.icon === "edit")?.click();
	} finally {
		AddNewTheme.prototype.open = originalOpen;
	}

	assert.equal(submit.length, 3);
	for (const onSubmitted of submit) onSubmitted?.();
	assert.equal(updates, 3);
});

test("legacy display saves valid minimum release ages and ignores invalid input", async () => {
	const plugin = makePlugin();
	const tab = new BratSettingsTab(plugin.app, plugin);
	(tab as unknown as { containerEl: unknown }).containerEl = { empty: () => {}, addClass: () => {} };

	tab.display();
	const fields = __settingComponents.flatMap((setting) => setting.texts);
	assert.equal(fields.length, 1, "the general settings have one minimum release age field");
	const field = fields[0];
	assert.equal(field.inputEl.type, "number");
	assert.equal(field.value, "0");
	assert.ok(field.onChange);

	await field.onChange("7");
	assert.equal(plugin.settings.minimumReleaseAgeDays, 7);
	await field.onChange("0.5");
	assert.equal(plugin.settings.minimumReleaseAgeDays, 0.5);
	await field.onChange("-1");
	assert.equal(plugin.settings.minimumReleaseAgeDays, 0.5);
	field.inputEl.validity.badInput = true;
	await field.onChange("");
	assert.equal(plugin.settings.minimumReleaseAgeDays, 0.5);
	field.inputEl.validity.badInput = false;
	await field.onChange("");
	assert.equal(plugin.settings.minimumReleaseAgeDays, 0);
});

test("declarative general settings render the minimum release age field", async () => {
	const plugin = makePlugin();
	plugin.settings.minimumReleaseAgeDays = 3;
	const renderers = definitionsFor(plugin).flatMap((item) => (!item.type && item.render ? [item.render] : []));
	assert.equal(renderers.length, 1);

	renderers[0](new ObsidianSetting(null) as unknown as Setting, {} as SettingGroup);
	const field = __settingComponents.flatMap((setting) => setting.texts)[0];
	assert.equal(field?.value, "3");
	await field?.onChange?.("10");
	assert.equal(plugin.settings.minimumReleaseAgeDays, 10);
});

function withInstalled(plugin: BratPlugin, manifests: Record<string, unknown>): void {
	(plugin.app as unknown as { plugins: { manifests: Record<string, unknown> } }).plugins = { manifests };
}

function renderPluginRow(plugin: BratPlugin, repository: string): FakeSetting {
	const list = listOn(definitionsFor(plugin), PLUGINS_PAGE);
	const item = list.items?.find((entry) => entry.name === repository);
	assert.ok(item?.render, "tracked repository must have a declarative renderer");
	const setting = new FakeSetting();
	item.render(setting as unknown as Setting, {} as SettingGroup);
	return setting;
}

test("tracked plugin rows show the installed version in the list description", () => {
	const plugin = makePlugin();
	plugin.settings.pluginList = ["owner/example"];
	plugin.settings.pluginSubListFrozenVersion = [{ repo: "owner/example", version: "latest", pluginId: "example-plugin" }];
	withInstalled(plugin, {
		"example-plugin": { id: "example-plugin", name: "Example", version: "1.2.3", minAppVersion: "1.0.0" },
	});

	const item = listOn(definitionsFor(plugin), PLUGINS_PAGE).items?.find((entry) => entry.name === "owner/example");
	assert.ok(item?.desc?.includes("Installed: 1.2.3"), "search text must include the installed version");
});

test("rendered plugin rows carry the installed version and warn on a frozen mismatch", () => {
	const plugin = makePlugin();
	plugin.settings.pluginList = ["owner/example"];
	plugin.settings.pluginSubListFrozenVersion = [{ repo: "owner/example", version: "1.2.0", pluginId: "example-plugin" }];
	withInstalled(plugin, {
		"example-plugin": { id: "example-plugin", name: "Example", version: "1.3.0", minAppVersion: "1.0.0" },
	});

	const row = renderPluginRow(plugin, "owner/example");
	assert.ok(row.desc.includes("Tracked version: 1.2.0 (frozen) · Installed: 1.3.0"));
});

test("a tracked plugin without a stored id renders the unknown state without throwing", () => {
	const plugin = makePlugin();
	plugin.settings.pluginList = ["owner/legacy"];
	withInstalled(plugin, { "example-plugin": { id: "example-plugin", name: "Example", version: "1.2.3", minAppVersion: "1.0.0" } });

	const item = listOn(definitionsFor(plugin), PLUGINS_PAGE).items?.find((entry) => entry.name === "owner/legacy");
	assert.ok(item?.desc?.includes("Installed: unknown"));
});
