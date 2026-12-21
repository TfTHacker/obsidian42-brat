import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { __makeResponse, __notices, __resetNotices, __resetRequestUrl, __setDefaultRequestUrlHandler, Modal } from "obsidian";
import type { SnippetSource } from "../../src/features/githubUtils";
import { snippetAdd, snippetsAdd } from "../../src/features/snippets";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";

const RAW = "https://raw.githubusercontent.com/owner/repo/HEAD";
const FOLDER = ".obsidian/snippets";

interface Harness {
	plugin: BratPlugin;
	settings: Settings;
	files: Map<string, string>;
	enabled: Record<string, boolean>;
}

function makeHarness(options: { files?: Record<string, string>; failWrite?: string } = {}): Harness {
	const files = new Map(Object.entries(options.files ?? {}));
	const enabled: Record<string, boolean> = {};
	const adapter = {
		exists: async (path: string) => path === FOLDER || files.has(path),
		mkdir: async () => {},
		read: async (path: string) => files.get(path) ?? "",
		write: async (path: string, data: string) => {
			if (path === options.failWrite) throw new Error("disk full");
			files.set(path, data);
		},
		list: async (folder: string) => ({
			files: [...files.keys()].filter((path) => path.startsWith(`${folder}/`)),
			folders: [],
		}),
	};
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	const plugin = {
		settings,
		app: {
			vault: { configDir: ".obsidian", adapter },
			customCss: {
				setCssEnabledStatus: (name: string, value: boolean) => {
					enabled[name] = value;
				},
			},
		},
		log: async () => {},
		saveSettings: async () => {},
	} as unknown as BratPlugin;
	return { plugin, settings, files, enabled };
}

/** Serves each path in `paths` as `css <path>`, everything else is 404 */
function mockRepository(paths: string[]): void {
	const files = new Map(paths.map((path) => [`${RAW}/${path.split("/").map(encodeURIComponent).join("/")}`, `css ${path}`]));
	__setDefaultRequestUrlHandler((request) => {
		const css = files.get(request.url);
		return css === undefined ? __makeResponse(404, "Not Found") : __makeResponse(200, css);
	});
}

const source = (path: string): SnippetSource => ({ repo: "owner/repo", path });

async function withConfirm<T>(result: boolean, run: () => Promise<T>): Promise<T> {
	const originalOpen = Modal.prototype.open;
	const modalPrototype = Modal.prototype as unknown as {
		containerEl?: { addClass: (name: string) => void };
	};
	const originalContainerEl = modalPrototype.containerEl;
	modalPrototype.containerEl = { addClass: () => {} };
	Modal.prototype.open = function (this: Modal): void {
		const modal = this as unknown as { isConfirmed: boolean; onClose: () => void };
		modal.isConfirmed = result;
		modal.onClose();
	};
	try {
		return await run();
	} finally {
		Modal.prototype.open = originalOpen;
		if (originalContainerEl === undefined) delete modalPrototype.containerEl;
		else modalPrototype.containerEl = originalContainerEl;
	}
}

async function quietly<T>(run: () => Promise<T>): Promise<{ result: T; errors: unknown[][] }> {
	const originalError = console.error;
	const errors: unknown[][] = [];
	console.error = (...args: unknown[]) => {
		errors.push(args);
	};
	try {
		return { result: await run(), errors };
	} finally {
		console.error = originalError;
	}
}

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

test("snippetsAdd installs every selected snippet and reports them in one message", async () => {
	mockRepository(["a.css", "css/b.css"]);
	const h = makeHarness();
	assert.equal(await snippetsAdd(h.plugin, [source("a.css"), source("css/b.css")]), true);
	assert.equal(h.files.get(`${FOLDER}/a.css`), "css a.css");
	assert.equal(h.files.get(`${FOLDER}/b.css`), "css css/b.css");
	assert.deepEqual(h.enabled, { a: true, b: true });
	assert.deepEqual(h.settings.snippetsList.map((snippet) => snippet.path).sort(), ["a.css", "css/b.css"]);

	assert.equal(__notices.length, 2, "a progress notice and one summary");
	assert.match(__notices[0]?.message ?? "", /Installing CSS snippets/);
	assert.equal(__notices[0]?.timeout, 0, "the progress notice stays until it is hidden");
	assert.equal(__notices[1]?.message, "BRAT\nCSS snippets installed and turned on: 2 of 2\n");
	assert.equal(__notices[1]?.timeout, 10000);
});

test("snippetsAdd continues after a failure and lists the problems in the summary", async () => {
	mockRepository(["a.css", "b.css", "other/a.css"]);
	const h = makeHarness();
	assert.equal(
		await snippetsAdd(h.plugin, [source("a.css"), source("missing.css"), source("b.css"), source("other/a.css")]),
		true,
	);
	assert.deepEqual(h.settings.snippetsList.map((snippet) => snippet.path).sort(), ["a.css", "b.css"]);
	assert.deepEqual(h.enabled, { a: true, b: true });
	assert.equal(h.files.get(`${FOLDER}/a.css`), "css a.css", "the second a.css does not replace the first");

	assert.equal(__notices.length, 2);
	const summary = __notices[1]?.message.split("\n") ?? [];
	assert.equal(summary[1], "CSS snippets installed and turned on: 2 of 4");
	assert.equal(summary[2], "owner/repo/missing.css could not be downloaded.");
	assert.match(summary[3] ?? "", /already manages a snippet named a\.css: owner\/repo\/a\.css/);
	assert.equal(__notices[1]?.timeout, 30000, "a summary with problems stays longer");
});

test("snippetsAdd reports a write error with the snippet name and does not track it", async () => {
	mockRepository(["a.css", "b.css"]);
	const h = makeHarness({ failWrite: `${FOLDER}/b.css` });
	const { result, errors } = await quietly(() => snippetsAdd(h.plugin, [source("a.css"), source("b.css")]));
	assert.equal(result, true);
	assert.deepEqual(h.settings.snippetsList.map((snippet) => snippet.path), ["a.css"]);
	assert.match(__notices.at(-1)?.message ?? "", /: 1 of 2\nowner\/repo\/b\.css: disk full/);
	assert.equal(errors.length, 1);
});

test("snippetsAdd does not list a file the user chose to keep and returns false when nothing was installed", async () => {
	mockRepository(["a.css"]);
	const h = makeHarness({ files: { [`${FOLDER}/a.css`]: "mine" } });
	const result = await withConfirm(false, () => snippetsAdd(h.plugin, [source("a.css")]));
	assert.equal(result, false);
	assert.equal(h.files.get(`${FOLDER}/a.css`), "mine");
	assert.deepEqual(h.settings.snippetsList, []);
	assert.equal(__notices.at(-1)?.message, "BRAT\nCSS snippets installed and turned on: 0 of 1\n");
	assert.equal(__notices.at(-1)?.timeout, 10000);
});

test("snippetsAdd lists at most five problems and logs the full list", async () => {
	mockRepository([]);
	const h = makeHarness();
	const sources = Array.from({ length: 9 }, (_, i) => source(`n${i}.css`));
	const { result, errors } = await quietly(() => snippetsAdd(h.plugin, sources));
	assert.equal(result, false);
	const summary = __notices.at(-1)?.message ?? "";
	assert.equal(summary.match(/could not be downloaded/g)?.length, 5);
	assert.match(summary, /More problems: 4\. See the developer console\./);
	assert.match(summary, /n4\.css/);
	assert.doesNotMatch(summary, /n5\.css/);
	assert.equal(errors.length, 1);
	assert.equal((errors[0]?.[1] as string[]).length, 9);
});

test("snippetsAdd shows no messages when notifications are off", async () => {
	mockRepository(["a.css"]);
	const h = makeHarness();
	h.settings.notificationsEnabled = false;
	assert.equal(await snippetsAdd(h.plugin, [source("a.css"), source("missing.css")]), true);
	assert.equal(h.settings.snippetsList.length, 1);
	assert.deepEqual(__notices, []);
});

test("snippetAdd still shows one message per result and none when the user keeps their file", async () => {
	mockRepository(["a.css"]);
	const h = makeHarness({ files: { [`${FOLDER}/a.css`]: "mine" } });
	assert.equal(await withConfirm(false, () => snippetAdd(h.plugin, source("a.css"))), false);
	assert.deepEqual(__notices, []);

	assert.equal(await snippetAdd(h.plugin, source("missing.css")), false);
	assert.equal(__notices.length, 1);
	assert.match(__notices[0]?.message ?? "", /owner\/repo\/missing\.css could not be downloaded/);
});
