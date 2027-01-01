import { strict as assert } from "node:assert";
import { beforeEach, test } from "node:test";
import {
	__makeResponse,
	__notices,
	__registerRequestUrlHandler,
	__resetNotices,
	__resetRequestUrl,
	Notice,
	type RequestUrlParam,
} from "obsidian";
import { checksumForString } from "../../src/features/githubUtils";
import { themeSave, themesCheckAndUpdates } from "../../src/features/themes";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type Settings, type ThemeInforamtion } from "../../src/settings";

interface ThemeFixture {
	repo: string;
	name: string;
	css: string;
}

interface ThemePluginFixture {
	plugin: BratPlugin;
	settings: Settings;
	files: Map<string, string>;
	logs: { text: string; verbose: boolean }[];
	saveSettingsCalls: () => number;
	setThemeCalls: () => number;
	filesAtReadThemes: string[][];
}

function makeThemePlugin(themesList: ThemeInforamtion[], failThemeName?: string): ThemePluginFixture {
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	settings.notificationsEnabled = false;
	settings.preferStableThemeCss = true;
	settings.themesList = themesList;
	const files = new Map<string, string>();
	const logs: { text: string; verbose: boolean }[] = [];
	let saveSettingsCalls = 0;
	let setThemeCalls = 0;
	const filesAtReadThemes: string[][] = [];
	const adapter = {
		exists: async () => false,
		mkdir: async () => {},
		write: async (path: string, data: string) => {
			if (failThemeName && path.startsWith(`.obsidian/themes/${failThemeName}/`)) {
				throw new Error(`Cannot write ${failThemeName}`);
			}
			files.set(path, data);
		},
	};
	const plugin = {
		settings,
		app: {
			vault: { configDir: ".obsidian", adapter },
			customCss: {
				setTheme: () => {
					setThemeCalls += 1;
				},
				readThemes: async () => {
					filesAtReadThemes.push([...files.keys()]);
				},
			},
		},
		log: async (text: string, verbose = false) => {
			logs.push({ text, verbose });
		},
		saveSettings: async () => {
			saveSettingsCalls += 1;
		},
	} as unknown as BratPlugin;
	return {
		plugin,
		settings,
		files,
		logs,
		saveSettingsCalls: () => saveSettingsCalls,
		setThemeCalls: () => setThemeCalls,
		filesAtReadThemes,
	};
}

function registerOnline(requests: string[], status = 200): void {
	__registerRequestUrlHandler(
		(url: string) => url.includes("obsidian.md"),
		(options: RequestUrlParam) => {
			requests.push(options.url);
			return __makeResponse(status, "");
		},
	);
}

function registerThemeRequests(fixtures: ThemeFixture[]): string[] {
	const requests: string[] = [];
	registerOnline(requests);
	for (const fixture of fixtures) {
		__registerRequestUrlHandler(
			(url: string) => url === `https://raw.githubusercontent.com/${fixture.repo}/HEAD/theme.css`,
			(options: RequestUrlParam) => {
				requests.push(options.url);
				return __makeResponse(200, fixture.css);
			},
		);
		__registerRequestUrlHandler(
			(url: string) => url === `https://raw.githubusercontent.com/${fixture.repo}/HEAD/manifest.json`,
			(options: RequestUrlParam) => {
				requests.push(options.url);
				return __makeResponse(200, JSON.stringify({ name: fixture.name, version: "1.0.0" }));
			},
		);
	}
	return requests;
}

beforeEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

test("themesCheckAndUpdates returns offline without checking or saving themes", async () => {
	const requests: string[] = [];
	registerOnline(requests, 503);
	const fixture = makeThemePlugin([{ repo: "owner/theme", lastUpdate: "old" }]);

	await themesCheckAndUpdates(fixture.plugin, true);

	assert.deepEqual(requests.length, 1);
	assert.equal(fixture.files.size, 0);
	assert.deepEqual(fixture.logs, []);
	assert.deepEqual(__notices, []);
});

test("themesCheckAndUpdates skips themeSave for an unchanged checksum and logs completion", async () => {
	const theme = { repo: "owner/theme", name: "Theme", css: "body{color:red}" };
	const requests = registerThemeRequests([theme]);
	const fixture = makeThemePlugin([{ repo: theme.repo, lastUpdate: checksumForString(theme.css), themeName: theme.name }]);

	await themesCheckAndUpdates(fixture.plugin, false);

	assert.equal(fixture.files.size, 0);
	assert.equal(
		requests.some((url) => url.endsWith("/manifest.json")),
		false,
	);
	assert.equal(fixture.saveSettingsCalls(), 0);
	assert.deepEqual(
		fixture.logs.map((entry) => entry.text),
		["Checking for theme updates STARTED", "Checking for theme updates COMPLETED"],
	);
	assert.ok(fixture.logs.every((entry) => entry.verbose));
});

test("themesCheckAndUpdates updates the matching repository as an existing theme after a checksum change", async () => {
	const theme = { repo: "owner/theme", name: "Theme", css: "body{color:blue}" };
	registerThemeRequests([theme]);
	const fixture = makeThemePlugin([{ repo: theme.repo, lastUpdate: "old" }]);

	await themesCheckAndUpdates(fixture.plugin, false);

	assert.equal(fixture.files.get(".obsidian/themes/Theme/theme.css"), theme.css);
	assert.equal(fixture.files.get(".obsidian/themes/Theme/manifest.json"), JSON.stringify({ name: theme.name, version: "1.0.0" }));
	assert.equal(fixture.settings.themesList.length, 1);
	assert.equal(fixture.settings.themesList[0].repo, theme.repo);
	assert.equal(fixture.settings.themesList[0].lastUpdate, checksumForString(theme.css));
	assert.equal(fixture.settings.themesList[0].themeName, theme.name);
	assert.equal(fixture.saveSettingsCalls(), 1);
	assert.equal(fixture.setThemeCalls(), 0);
	assert.equal(fixture.logs[0].text, "Checking for theme updates STARTED");
	assert.equal(fixture.logs.at(-1)?.text, "Checking for theme updates COMPLETED");
});

test("themesCheckAndUpdates logs a failed save and continues with later themes", async () => {
	const broken = { repo: "owner/broken", name: "Broken", css: "broken{}" };
	const working = { repo: "owner/working", name: "Working", css: "working{}" };
	registerThemeRequests([broken, working]);
	const fixture = makeThemePlugin(
		[
			{ repo: broken.repo, lastUpdate: "old" },
			{ repo: working.repo, lastUpdate: "old" },
		],
		broken.name,
	);
	const errors: unknown[][] = [];
	const originalConsoleError = console.error;
	console.error = (...args: unknown[]) => {
		errors.push(args);
	};
	try {
		await themesCheckAndUpdates(fixture.plugin, false);
	} finally {
		console.error = originalConsoleError;
	}

	assert.ok(errors.some((args) => args[0] === "BRAT - theme update failed" && args[1] === broken.repo && args[2] instanceof Error));
	assert.equal(fixture.files.has(".obsidian/themes/Broken/theme.css"), false);
	assert.equal(fixture.files.get(".obsidian/themes/Working/theme.css"), working.css);
	assert.equal(fixture.settings.themesList[1].lastUpdate, checksumForString(working.css));
	assert.equal(fixture.logs.at(-1)?.text, "Checking for theme updates COMPLETED");
});

test("themesCheckAndUpdates creates and hides the progress Notice and shows a completion toast", async () => {
	registerOnline([]);
	const fixture = makeThemePlugin([]);
	fixture.settings.notificationsEnabled = true;
	const originalHide = Notice.prototype.hide;
	let hideCalls = 0;
	Notice.prototype.hide = function () {
		hideCalls += 1;
	};
	try {
		await themesCheckAndUpdates(fixture.plugin, true);
	} finally {
		Notice.prototype.hide = originalHide;
	}

	assert.deepEqual(__notices, [
		{ message: "BRAT\nChecking for theme updates STARTED", timeout: 30000 },
		{ message: "BRAT\nChecking for theme updates COMPLETED\n", timeout: 10000 },
	]);
	assert.equal(hideCalls, 1);
});

test("themesCheckAndUpdates suppresses Notices when showInfo is false", async () => {
	registerOnline([]);
	const fixture = makeThemePlugin([]);
	fixture.settings.notificationsEnabled = true;

	await themesCheckAndUpdates(fixture.plugin, false);

	assert.deepEqual(__notices, []);
	assert.deepEqual(
		fixture.logs.map((entry) => entry.text),
		["Checking for theme updates STARTED", "Checking for theme updates COMPLETED"],
	);
});

test("a remote rename cannot identify an unchanged or age-blocked legacy install", async () => {
	const theme = { repo: "owner/theme", name: "New", css: "body{color:red}" };
	const requests = registerThemeRequests([theme]);
	__registerRequestUrlHandler(
		(url: string) => url.includes("/repos/owner/theme/commits"),
		() => __makeResponse(200, [{ commit: { committer: { date: new Date().toISOString() } } }]),
	);
	for (const css of [theme.css, "old"]) {
		const lastUpdate = checksumForString(css);
		const fixture = makeThemePlugin([{ repo: theme.repo, lastUpdate, minimumReleaseAgeDays: 7 }]);
		fixture.files.set(".obsidian/themes/Old/theme.css", css);

		await themesCheckAndUpdates(fixture.plugin, false);

		assert.equal(fixture.settings.themesList[0].themeName, undefined);
		assert.equal(fixture.settings.themesList[0].lastUpdate, lastUpdate);
		assert.equal(fixture.files.size, 1);
		assert.equal(fixture.saveSettingsCalls(), 0);
		if (css === "old") assert.match(fixture.logs.at(-1)?.text ?? "", /not old enough/);
	}
	assert.equal(
		requests.some((url) => url.endsWith("/manifest.json")),
		false,
	);
});

test("a failed theme refresh still tracks the files just installed", async () => {
	const theme = { repo: "owner/theme", name: "New", css: "body{color:red}" };
	registerThemeRequests([theme]);
	const fixture = makeThemePlugin([{ repo: theme.repo, lastUpdate: "old" }]);
	fixture.plugin.app.customCss.readThemes = async () => {
		throw new Error("refresh failed");
	};

	assert.equal(await themeSave(fixture.plugin, theme.repo, false), true);
	assert.equal(fixture.settings.themesList[0].themeName, theme.name);
	assert.equal(fixture.settings.themesList[0].lastUpdate, checksumForString(theme.css));
});

test("themeSave records the theme name and has Obsidian read the new files before it returns", async () => {
	const theme = { repo: "owner/theme", name: "Theme", css: "body{color:red}" };
	registerThemeRequests([theme]);
	const fixture = makeThemePlugin([]);
	const originalWindow = globalThis.window;
	globalThis.window = { setTimeout: () => 0 } as unknown as typeof globalThis.window;
	try {
		assert.equal(await themeSave(fixture.plugin, theme.repo, true), true);
	} finally {
		globalThis.window = originalWindow;
	}

	assert.deepEqual(fixture.settings.themesList, [{ repo: theme.repo, lastUpdate: checksumForString(theme.css), themeName: theme.name }]);
	assert.deepEqual(fixture.filesAtReadThemes, [[".obsidian/themes/Theme/theme.css", ".obsidian/themes/Theme/manifest.json"]]);
});
