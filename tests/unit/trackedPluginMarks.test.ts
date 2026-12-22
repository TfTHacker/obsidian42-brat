import { strict as assert } from "node:assert";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import type { App } from "obsidian";
import BratPlugin from "../../src/main";
import type { PluginVersion } from "../../src/settings";
import TrackedPluginMarks from "../../src/ui/trackedPluginMarks";

const MARK = "brat-tracked-plugin";

// The sidebar is real DOM so the MutationObserver sees Obsidian adding entries.
const dom = new JSDOM("<!doctype html><html><body></body></html>");
(globalThis as { MutationObserver: typeof MutationObserver }).MutationObserver = dom.window.MutationObserver;
// Obsidian adds these helpers to every element
Object.assign(dom.window.HTMLElement.prototype, {
	toggleClass(this: HTMLElement, cls: string, value: boolean): void {
		this.classList.toggle(cls, value);
	},
	removeClass(this: HTMLElement, cls: string): void {
		this.classList.remove(cls);
	},
});

function makeSidebar(ids: string[]): HTMLElement {
	const container = dom.window.document.createElement("div");
	for (const id of ids) addEntry(container, id);
	return container;
}

function addEntry(container: HTMLElement, id: string): HTMLElement {
	const entry = dom.window.document.createElement("div");
	entry.dataset.settingId = id;
	container.appendChild(entry);
	return entry;
}

function marked(container: HTMLElement): string[] {
	return Array.from(container.querySelectorAll<HTMLElement>(`.${MARK}`)).map((entry) => entry.dataset.settingId ?? "");
}

function makeMarks(
	container: HTMLElement | undefined,
	tracked: PluginVersion[],
): { marks: TrackedPluginMarks; settings: { pluginSubListFrozenVersion: PluginVersion[] } } {
	const settings = { pluginSubListFrozenVersion: tracked };
	const plugin = { settings, app: { setting: { communityPluginTabContainer: container } } } as unknown as BratPlugin;
	return { marks: new TrackedPluginMarks(plugin), settings };
}

/** MutationObserver callbacks run as a microtask after the DOM change */
const flushObserver = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("start marks only the plugins whose id BRAT stored for a tracked repository", () => {
	const container = makeSidebar(["dataview", "beta-plugin", "other"]);
	const { marks } = makeMarks(container, [
		{ repo: "owner/beta", version: "latest", pluginId: "beta-plugin" },
		{ repo: "owner/old", version: "latest" },
	]);
	marks.start();
	assert.deepEqual(marked(container), ["beta-plugin"]);
});

test("refresh moves the mark when the stored plugin ids change", () => {
	const container = makeSidebar(["first", "second"]);
	const { marks, settings } = makeMarks(container, [{ repo: "owner/a", version: "latest", pluginId: "first" }]);
	marks.start();
	settings.pluginSubListFrozenVersion = [{ repo: "owner/a", version: "latest", pluginId: "second" }];
	marks.refresh();
	assert.deepEqual(marked(container), ["second"]);
});

test("an entry Obsidian adds after start is marked, as when a plugin is enabled again", async () => {
	const container = makeSidebar(["other"]);
	const { marks } = makeMarks(container, [{ repo: "owner/a", version: "latest", pluginId: "beta-plugin" }]);
	marks.start();
	const entry = addEntry(container, "beta-plugin");
	await flushObserver();
	assert.equal(entry.classList.contains(MARK), true);
	marks.stop();
});

test("stop removes every mark and stops reacting to new entries and late saves", async () => {
	const container = makeSidebar(["beta-plugin", "other"]);
	const { marks } = makeMarks(container, [{ repo: "owner/a", version: "latest", pluginId: "beta-plugin" }]);
	marks.start();
	assert.deepEqual(marked(container), ["beta-plugin"]);
	marks.stop();
	assert.deepEqual(marked(container), []);
	addEntry(container, "beta-plugin");
	await flushObserver();
	marks.refresh();
	marks.start();
	assert.deepEqual(marked(container), []);
});

test("nothing is marked and nothing throws when Obsidian has no sidebar container", () => {
	const { marks } = makeMarks(undefined, [{ repo: "owner/a", version: "latest", pluginId: "beta-plugin" }]);
	assert.doesNotThrow(() => {
		marks.start();
		marks.refresh();
		marks.stop();
	});
});

test("BRAT refreshes the marks when it saves settings or reloads them from disk, and clears them on unload", async () => {
	const container = makeSidebar(["beta-plugin", "other"]);
	const app = {
		setting: { communityPluginTabContainer: container },
		plugins: { manifests: {}, plugins: {} },
	} as unknown as App;
	const plugin = new BratPlugin(app, {} as never);
	await plugin.loadSettings();
	plugin.saveData = async () => {};

	plugin.settings.pluginSubListFrozenVersion = [{ repo: "owner/a", version: "latest", pluginId: "beta-plugin" }];
	await plugin.saveSettings();
	assert.deepEqual(marked(container), ["beta-plugin"]);

	plugin.loadData = async () => ({
		pluginSubListFrozenVersion: [{ repo: "owner/a", version: "latest", pluginId: "other" }],
	});
	await plugin.onExternalSettingsChange();
	assert.deepEqual(marked(container), ["other"]);

	const globals = globalThis as unknown as { window?: object };
	const hadWindow = "window" in globals;
	globals.window ??= {};
	try {
		plugin.onunload();
	} finally {
		if (!hadWindow) delete globals.window;
	}
	assert.deepEqual(marked(container), []);
});
