import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import {
	__resetSettingComponents,
	__setApiVersion,
	__settingComponents,
	type ExtraButtonComponent,
	Setting as ObsidianSetting,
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
	"preferStableThemeCss",
	"selectLatestPluginVersionByDefault",
	"stableReleasesOnly",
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

test("plugin and theme list searches remain available below the former API gate", () => {
	__setApiVersion("1.12.0");
	const lists = definitionsFor(makePlugin()).filter((definition) => definition.type === "list");

	assert.equal(lists.length, 2);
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
	const renderers = (definitionsFor(plugin)[0].items ?? []).flatMap((item) => (item.render ? [item.render] : []));
	assert.equal(renderers.length, 1);

	renderers[0](new ObsidianSetting(null) as unknown as Setting, {} as SettingGroup);
	const field = __settingComponents.flatMap((setting) => setting.texts)[0];
	assert.equal(field?.value, "3");
	await field?.onChange?.("10");
	assert.equal(plugin.settings.minimumReleaseAgeDays, 10);
});
