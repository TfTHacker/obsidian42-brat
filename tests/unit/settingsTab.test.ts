import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import {
	__resetSettingComponents,
	__setApiVersion,
	__settingComponents,
	type ExtraButtonComponent,
	type Setting,
	type SettingGroup,
} from "obsidian";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";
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
});

const GENERAL_SETTING_KEYS = [
	"enableAfterInstall",
	"updateAtStartup",
	"updateThemesAtStartup",
	"updateSnippetsAtStartup",
	"preferStableThemeCss",
	"selectLatestPluginVersionByDefault",
	"allowIncompatiblePlugins",
];

interface Definition {
	type?: string;
	name?: string;
	items?: Definition[];
	control?: { type: string; key?: string };
	search?: {
		match: (definition: { name?: string; desc?: string; aliases?: string[] }, query: string) => boolean;
	};
	render?: (setting: Setting, group: SettingGroup) => void | (() => void);
}

class FakeButton {
	icon = "";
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
	setButtonText(): this {
		return this;
	}
	onClick(): this {
		return this;
	}
}

class FakeSetting {
	readonly settingEl = { addClass: () => {} };
	readonly buttons: FakeButton[] = [];

	setName(): this {
		return this;
	}
	setDesc(): this {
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

afterEach(() => {
	__setApiVersion("1.13.4");
	__resetSettingComponents();
});

test("declarative general settings keep every general toggle including stable-theme preference", () => {
	const definitions = definitionsFor(makePlugin());
	const keys = (definitions[0].items ?? []).flatMap((item) => item.control?.key ? [item.control.key] : []);

	assert.deepEqual(keys, GENERAL_SETTING_KEYS);
});

test("plugin, theme and snippet list searches remain available below the former API gate", () => {
	__setApiVersion("1.12.0");
	const lists = definitionsFor(makePlugin()).filter((definition) => definition.type === "list");

	assert.equal(lists.length, 3);
	for (const list of lists) {
		assert.ok(list.search, "every settings list must expose search on the new baseline");
		assert.equal(list.search.match({ name: "Owner/Example" }, " example "), true);
		assert.equal(list.search.match({ name: "Owner/Example" }, "missing"), false);
	}
});

test("missing-secret and removal plugin buttons use destructive styling", () => {
	const plugin = makePlugin();
	plugin.settings.pluginList = ["owner/example"];
	plugin.settings.pluginSubListFrozenVersion = [{ repo: "owner/example", version: "latest", tokenName: "brat-missing" }];
	const list = definitionsFor(plugin).find((definition) => definition.type === "list");
	const repositoryItem = list?.items?.find((item) => item.name === "owner/example");
	assert.ok(repositoryItem?.render, "tracked repository must have a declarative renderer");

	const setting = new FakeSetting();
	repositoryItem.render(setting as unknown as Setting, {} as SettingGroup);
	assert.deepEqual(setting.buttons.map((button) => button.icon), ["sync", "edit", "cross"]);
	for (const button of setting.buttons) {
		assert.equal(button.destructiveCalls, 1, `${button.icon} must use setDestructive()`);
		assert.equal(button.warningCalls, 0, `${button.icon} must not use legacy setWarning()`);
	}
});

test("theme removal uses destructive styling", () => {
	const plugin = makePlugin();
	plugin.settings.themesList = [{ repo: "owner/theme", lastUpdate: "checksum" }];
	const lists = definitionsFor(plugin).filter((definition) => definition.type === "list");
	const themeItem = lists[1].items?.find((item) => item.name === "owner/theme");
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
	const lists = definitionsFor(plugin).filter((definition) => definition.type === "list");
	const snippetItem = lists[2].items?.find((item) => item.name === "owner/snippets/css/a.css");
	assert.ok(snippetItem?.render, "tracked snippet must have a declarative renderer");

	const setting = new FakeSetting();
	snippetItem.render(setting as unknown as Setting, {} as SettingGroup);
	assert.deepEqual(setting.buttons.map((button) => button.icon), ["cross"]);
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
