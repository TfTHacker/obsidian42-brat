import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import {
	__makeResponse,
	__notices,
	__resetNotices,
	__resetRequestUrl,
	__setDefaultRequestUrlHandler,
	type App,
	Modal,
	type RequestUrlParam,
} from "obsidian";
import {
	grabSnippetCssFile,
	grabSnippetList,
	parseSnippetAddress,
	type SnippetSource,
} from "../../src/features/githubUtils";
import {
	getSnippetLabel,
	getSnippetUrl,
	snippetAdd,
	snippetDelete,
	snippetsCheckAndUpdate,
} from "../../src/features/snippets";
import BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";
import { isSafeVaultFileName } from "../../src/utils/utils";

const RAW = "https://raw.githubusercontent.com/owner/repo/HEAD";
const FOLDER = ".obsidian/snippets";
const FILE = `${FOLDER}/a.css`;
const SOURCE: SnippetSource = { repo: "owner/repo", path: "a.css" };

interface Harness {
	plugin: BratPlugin;
	settings: Settings;
	files: Map<string, string>;
	folders: Set<string>;
	writes: string[];
	enabled: Record<string, boolean>;
	logs: string[];
	saveSettingsCalls: () => number;
}

/** A vault whose file names ignore upper and lower case, like macOS and Windows */
function findKey(files: Map<string, string>, path: string, caseInsensitive: boolean): string | undefined {
	if (files.has(path)) return path;
	if (!caseInsensitive) return undefined;
	return [...files.keys()].find((key) => key.toLowerCase() === path.toLowerCase());
}

function makeHarness(
	options: { files?: Record<string, string>; caseInsensitive?: boolean; failWrite?: string } = {},
): Harness {
	const files = new Map(Object.entries(options.files ?? {}));
	const caseInsensitive = options.caseInsensitive ?? false;
	const folders = new Set<string>();
	const writes: string[] = [];
	const enabled: Record<string, boolean> = {};
	const logs: string[] = [];
	let saveSettingsCalls = 0;
	const adapter = {
		exists: async (path: string) => folders.has(path) || findKey(files, path, caseInsensitive) !== undefined,
		mkdir: async (path: string) => {
			folders.add(path);
		},
		read: async (path: string) => {
			const key = findKey(files, path, caseInsensitive);
			if (key === undefined) throw new Error(`ENOENT ${path}`);
			return files.get(key) ?? "";
		},
		write: async (path: string, data: string) => {
			if (path === options.failWrite) throw new Error(`Cannot write ${path}`);
			writes.push(path);
			files.set(findKey(files, path, caseInsensitive) ?? path, data);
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
		log: async (message: string) => {
			logs.push(message);
		},
		saveSettings: async () => {
			saveSettingsCalls++;
		},
	} as unknown as BratPlugin;
	return { plugin, settings, files, folders, writes, enabled, logs, saveSettingsCalls: () => saveSettingsCalls };
}

interface WebMock {
	files: Record<string, string>;
	requests: RequestUrlParam[];
	online: boolean;
	/** Runs while a file is being downloaded, before the response arrives */
	onFetch?: (url: string) => void;
}

/** Serves raw.githubusercontent.com files from `files`, everything else is 404 */
function mockWeb(files: Record<string, string> = { [`${RAW}/a.css`]: "one" }): WebMock {
	const web: WebMock = { files, requests: [], online: true };
	__setDefaultRequestUrlHandler((request) => {
		if (request.url.startsWith("https://obsidian.md/")) {
			if (!web.online) throw new Error("offline");
			return __makeResponse(200, "");
		}
		web.requests.push(request);
		web.onFetch?.(request.url);
		if (request.url in web.files) return __makeResponse(200, web.files[request.url]);
		return __makeResponse(404, "Not Found");
	});
	return web;
}

async function sha256(text: string): Promise<string> {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function withConfirm<T>(result: boolean, run: (messages: string[]) => Promise<T>): Promise<T> {
	const messages: string[] = [];
	const originalOpen = Modal.prototype.open;
	const modalPrototype = Modal.prototype as unknown as {
		containerEl?: { addClass: (name: string) => void };
	};
	const originalContainerEl = modalPrototype.containerEl;
	modalPrototype.containerEl = { addClass: () => {} };
	Modal.prototype.open = function (this: Modal): void {
		const modal = this as unknown as {
			options: { message: string };
			isConfirmed: boolean;
			onClose: () => void;
		};
		messages.push(modal.options.message);
		modal.isConfirmed = result;
		modal.onClose();
	};
	try {
		return await run(messages);
	} finally {
		Modal.prototype.open = originalOpen;
		if (originalContainerEl === undefined) delete modalPrototype.containerEl;
		else modalPrototype.containerEl = originalContainerEl;
	}
}

function noticeText(): string {
	return __notices.map((notice) => notice.message).join("\n");
}

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

// --- Reading addresses ------------------------------------------------------

test("parseSnippetAddress accepts a repository as shorthand or link", () => {
	const repoOnly = { repo: "owner/repo", path: "" };
	assert.deepEqual(parseSnippetAddress("owner/repo"), repoOnly);
	assert.deepEqual(parseSnippetAddress("  owner/repo  "), repoOnly);
	assert.deepEqual(parseSnippetAddress("https://github.com/owner/repo"), repoOnly);
	assert.deepEqual(parseSnippetAddress("https://github.com/owner/repo/"), repoOnly);
	assert.deepEqual(parseSnippetAddress("https://github.com/owner/repo.git"), repoOnly);
	assert.deepEqual(parseSnippetAddress("www.github.com/owner/repo"), repoOnly);
	assert.deepEqual(parseSnippetAddress("HTTPS://GitHub.com/owner/repo"), repoOnly);
});

test("parseSnippetAddress reads the file path and branch from GitHub file links", () => {
	assert.deepEqual(parseSnippetAddress("owner/repo/css/a.css"), { repo: "owner/repo", path: "css/a.css" });
	assert.deepEqual(parseSnippetAddress("github.com/owner/repo/blob/main/a.css"), {
		repo: "owner/repo",
		path: "a.css",
		branch: "main",
	});
	assert.deepEqual(parseSnippetAddress("https://github.com/owner/repo/raw/dev/a.css"), {
		repo: "owner/repo",
		path: "a.css",
		branch: "dev",
	});
	assert.deepEqual(
		parseSnippetAddress("https://github.com/owner/repo/blob/main/my%20css/a.css?raw=true#L3"),
		{ repo: "owner/repo", path: "my css/a.css", branch: "main" },
		"decodes the path and drops the query and line anchor",
	);
	assert.deepEqual(parseSnippetAddress("https://github.com/owner/repo/blob/HEAD/a.css"), SOURCE, "HEAD means the default branch");
});

test("parseSnippetAddress reads raw.githubusercontent.com links including refs/heads and refs/tags", () => {
	assert.deepEqual(parseSnippetAddress("https://raw.githubusercontent.com/owner/repo/main/a.css"), {
		repo: "owner/repo",
		path: "a.css",
		branch: "main",
	});
	assert.deepEqual(parseSnippetAddress("https://raw.githubusercontent.com/owner/repo/refs/heads/dev/a.css"), {
		repo: "owner/repo",
		path: "a.css",
		branch: "dev",
	});
	assert.deepEqual(parseSnippetAddress("https://raw.githubusercontent.com/owner/repo/refs/tags/v1/a.css"), {
		repo: "owner/repo",
		path: "a.css",
		branch: "v1",
	});
	assert.deepEqual(parseSnippetAddress("https://raw.githubusercontent.com/owner/repo/HEAD/a.css"), SOURCE);
});

test("parseSnippetAddress turns a link to a folder or a non-CSS file into the repository's file list", () => {
	assert.deepEqual(parseSnippetAddress("https://github.com/owner/repo/tree/main/css"), {
		repo: "owner/repo",
		path: "",
		branch: "main",
	});
	assert.deepEqual(parseSnippetAddress("https://github.com/owner/repo/blob/main/README.md"), {
		repo: "owner/repo",
		path: "",
		branch: "main",
	});
});

test("parseSnippetAddress rejects addresses that are not a GitHub repository or CSS file", () => {
	for (const address of [
		"",
		"owner",
		"https://example.com/owner/repo/a.css",
		"https://gitlab.com/owner/repo",
		"owner/repo/a.js",
		"file:///etc/a.css",
		"https://github.com/owner/repo/blob/main/%E0%A4%A.css",
	]) {
		assert.equal(parseSnippetAddress(address), null, address);
	}
});

// --- GitHub requests -------------------------------------------------------

test("grabSnippetList lists only the .css files of the repository tree", async () => {
	const requests: RequestUrlParam[] = [];
	__setDefaultRequestUrlHandler((request) => {
		requests.push(request);
		return __makeResponse(200, {
			tree: [
				{ path: "a.css", type: "blob" },
				{ path: "folder.css", type: "tree" },
				{ path: "d/B.CSS", type: "blob" },
				{ path: "README.md", type: "blob" },
			],
		});
	});
	assert.deepEqual(await grabSnippetList({ repo: "owner/repo", path: "" }), ["a.css", "d/B.CSS"]);
	assert.equal(requests[0]?.url, "https://api.github.com/repos/owner/repo/git/trees/HEAD?recursive=1");
	assert.equal(requests[0]?.headers?.Authorization, undefined);

	await grabSnippetList({ repo: "owner/repo", path: "", branch: "feat/x" }, "secret");
	assert.equal(requests[1]?.url, "https://api.github.com/repos/owner/repo/git/trees/feat%2Fx?recursive=1");
	assert.equal(requests[1]?.headers?.Authorization, "Token secret");
});

test("grabSnippetCssFile encodes the branch and path, and returns null for a missing file", async () => {
	const web = mockWeb({ "https://raw.githubusercontent.com/owner/repo/feat%23x/my%20css/D%26D.css": "body {}" });
	assert.equal(
		await grabSnippetCssFile({ repo: "owner/repo", path: "my css/D&D.css", branch: "feat#x" }),
		"body {}",
	);
	assert.equal(await grabSnippetCssFile({ repo: "owner/repo", path: "missing.css" }), null);
	assert.equal(web.requests[1]?.url, `${RAW}/missing.css`);

	__resetRequestUrl();
	__setDefaultRequestUrlHandler(() => {
		throw new Error("network down");
	});
	assert.equal(await grabSnippetCssFile(SOURCE), null);
});

test("getSnippetLabel and getSnippetUrl name and link to the file on GitHub", () => {
	assert.equal(getSnippetLabel({ repo: "owner/repo", path: "css/a.css" }), "owner/repo/css/a.css");
	assert.equal(
		getSnippetUrl({ repo: "owner/repo", path: "my css/a#b.css" }),
		"https://github.com/owner/repo/blob/HEAD/my%20css/a%23b.css",
	);
	assert.equal(
		getSnippetUrl({ repo: "owner/repo", path: "a.css", branch: "feat/x" }),
		"https://github.com/owner/repo/blob/feat%2Fx/a.css",
	);
});

test("isSafeVaultFileName allows common snippet names and rejects paths and reserved characters", () => {
	for (const name of ["a.css", "Theme - D&D.css", "é (1).css"]) {
		assert.equal(isSafeVaultFileName(name), true, name);
	}
	for (const name of ["", ".css", ".hidden.css", "a/b.css", "a\\b.css", "..\\a.css", "a:b.css", "a?.css", "a\u0000.css", `${"x".repeat(97)}.css`]) {
		assert.equal(isSafeVaultFileName(name), false, JSON.stringify(name));
	}
});

// --- Adding ----------------------------------------------------------------

test("snippetAdd installs the file, turns it on, and tracks it with its checksum", async () => {
	mockWeb();
	const h = makeHarness();
	await withConfirm(false, async (messages) => {
		assert.equal(await snippetAdd(h.plugin, SOURCE), true);
		assert.deepEqual(messages, [], "a new file needs no confirmation");
	});
	assert.equal(h.files.get(FILE), "one");
	assert.ok(h.folders.has(FOLDER), "creates the snippets folder");
	assert.deepEqual(h.enabled, { a: true });
	assert.deepEqual(h.settings.snippetsList, [{ ...SOURCE, checksums: [await sha256("one")] }]);
	assert.equal(h.saveSettingsCalls(), 1);
	assert.match(noticeText(), /owner\/repo\/a\.css was installed and turned on/);
});

test("snippetAdd keeps the branch of the source in the tracked entry", async () => {
	mockWeb({ "https://raw.githubusercontent.com/owner/repo/dev/a.css": "dev" });
	const h = makeHarness();
	assert.equal(await snippetAdd(h.plugin, { ...SOURCE, branch: "dev" }), true);
	assert.equal(h.files.get(FILE), "dev");
	assert.equal(h.settings.snippetsList[0]?.branch, "dev");
});

test("snippetAdd refuses the same snippet twice and a second snippet with the same file name", async () => {
	const web = mockWeb();
	const h = makeHarness();
	assert.equal(await snippetAdd(h.plugin, SOURCE), true);
	const requestsAfterFirst = web.requests.length;

	assert.equal(await snippetAdd(h.plugin, SOURCE), false);
	assert.match(__notices.at(-1)?.message ?? "", /already in the list/);

	assert.equal(await snippetAdd(h.plugin, { repo: "other/repo", path: "css/A.css" }), false);
	assert.match(__notices.at(-1)?.message ?? "", /already manages a snippet named A\.css: owner\/repo\/a\.css/);

	assert.equal(web.requests.length, requestsAfterFirst, "refused snippets are not downloaded");
	assert.equal(h.settings.snippetsList.length, 1);
});

test("snippetAdd asks before replacing a different file and keeps it when declined", async () => {
	mockWeb();
	const h = makeHarness({ files: { [FILE]: "mine" } });
	await withConfirm(false, async (messages) => {
		assert.equal(await snippetAdd(h.plugin, SOURCE), false);
		assert.equal(messages.length, 1);
		assert.match(messages[0] ?? "", /already has a different snippet named a\.css/);
	});
	assert.equal(h.files.get(FILE), "mine");
	assert.deepEqual(h.settings.snippetsList, []);
	assert.deepEqual(h.enabled, {});
});

test("snippetAdd replaces a different file when confirmed", async () => {
	mockWeb();
	const h = makeHarness({ files: { [FILE]: "mine" } });
	await withConfirm(true, async (messages) => {
		assert.equal(await snippetAdd(h.plugin, SOURCE), true);
		assert.equal(messages.length, 1);
	});
	assert.equal(h.files.get(FILE), "one");
	assert.equal(h.settings.snippetsList.length, 1);
});

test("snippetAdd does not ask when the file in the vault is already identical", async () => {
	mockWeb();
	const h = makeHarness({ files: { [FILE]: "one" } });
	await withConfirm(false, async (messages) => {
		assert.equal(await snippetAdd(h.plugin, SOURCE), true);
		assert.deepEqual(messages, []);
	});
	assert.equal(h.settings.snippetsList.length, 1);
});

test("snippetAdd adds nothing when the file cannot be downloaded", async () => {
	mockWeb();
	const h = makeHarness();
	assert.equal(await snippetAdd(h.plugin, { repo: "owner/repo", path: "missing.css" }), false);
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.snippetsList, []);
	assert.equal(h.saveSettingsCalls(), 0);
	assert.match(noticeText(), /owner\/repo\/missing\.css could not be downloaded/);
});

test("snippetAdd refuses unsafe file names before downloading anything", async () => {
	const web = mockWeb({ [`${RAW}/x/..%5C..%5Ca.css`]: "bad", [`${RAW}/x/.css`]: "bad" });
	const h = makeHarness();
	assert.equal(await snippetAdd(h.plugin, { repo: "owner/repo", path: "x/..\\..\\a.css" }), false);
	assert.match(__notices.at(-1)?.message ?? "", /not allowed/);
	assert.equal(await snippetAdd(h.plugin, { repo: "owner/repo", path: "x/.css" }), false);
	assert.deepEqual(web.requests, []);
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.snippetsList, []);
});

test("snippetAdd accepts names with spaces, ampersands and accents", async () => {
	mockWeb({ [`${RAW}/D%26D%20%C3%A9.css`]: "ok" });
	const h = makeHarness();
	assert.equal(await snippetAdd(h.plugin, { repo: "owner/repo", path: "D&D é.css" }), true);
	assert.equal(h.files.get(`${FOLDER}/D&D é.css`), "ok");
	assert.deepEqual(h.enabled, { "D&D é": true });
});

test("snippetAdd turns on the existing file name when the vault ignores case", async () => {
	mockWeb();
	const h = makeHarness({ files: { [`${FOLDER}/A.css`]: "one" }, caseInsensitive: true });
	assert.equal(await snippetAdd(h.plugin, SOURCE), true);
	assert.deepEqual(h.enabled, { A: true });
	assert.deepEqual([...h.files.keys()], [`${FOLDER}/A.css`]);
});

// --- Updating --------------------------------------------------------------

async function installed(h: Harness): Promise<void> {
	assert.equal(await snippetAdd(h.plugin, SOURCE), true);
	h.writes.length = 0;
	__resetNotices();
}

test("snippetsCheckAndUpdate makes no requests when nothing is tracked", async () => {
	const web = mockWeb();
	let onlineChecks = 0;
	__setDefaultRequestUrlHandler((request) => {
		onlineChecks++;
		web.requests.push(request);
		return __makeResponse(200, "");
	});
	const h = makeHarness();
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.equal(onlineChecks, 0);
});

test("snippetsCheckAndUpdate does nothing while offline", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	web.files[`${RAW}/a.css`] = "two";
	web.online = false;
	web.requests.length = 0;
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.deepEqual(web.requests, []);
	assert.equal(h.files.get(FILE), "one");
});

test("snippetsCheckAndUpdate leaves an unchanged snippet alone", async () => {
	mockWeb();
	const h = makeHarness();
	await installed(h);
	const saves = h.saveSettingsCalls();
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.equal(h.saveSettingsCalls(), saves);
	assert.deepEqual(h.writes, []);
	assert.deepEqual(__notices, []);
});

test("snippetsCheckAndUpdate installs a new version and keeps the earlier checksums", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	web.files[`${RAW}/a.css`] = "two";
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.equal(h.files.get(FILE), "two");
	assert.deepEqual(h.settings.snippetsList[0]?.checksums, [await sha256("two"), await sha256("one")]);
	assert.match(noticeText(), /owner\/repo\/a\.css was updated/);
});

test("snippetsCheckAndUpdate keeps at most 20 checksums, newest first", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	h.settings.snippetsList[0].checksums = Array.from({ length: 20 }, (_, i) => `old${i}`);
	h.files.set(FILE, "two");
	web.files[`${RAW}/a.css`] = "two";
	await snippetsCheckAndUpdate(h.plugin, false);
	const checksums = h.settings.snippetsList[0]?.checksums ?? [];
	assert.equal(checksums.length, 20);
	assert.equal(checksums[0], await sha256("two"));
	assert.equal(checksums.includes("old19"), false);
});

test("snippetsCheckAndUpdate replaces a file that is an earlier known version", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	web.files[`${RAW}/a.css`] = "two";
	await snippetsCheckAndUpdate(h.plugin, false);
	h.files.set(FILE, "one");
	const saves = h.saveSettingsCalls();
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.equal(h.files.get(FILE), "two");
	assert.equal(h.saveSettingsCalls(), saves, "the checksum list is unchanged");
});

test("snippetsCheckAndUpdate never overwrites a file edited in the vault", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	h.files.set(FILE, "mine");

	await snippetsCheckAndUpdate(h.plugin, false);
	assert.deepEqual(__notices, [], "no message when there is nothing new");

	web.files[`${RAW}/a.css`] = "two";
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.equal(h.files.get(FILE), "mine");
	assert.deepEqual(__notices, [], "a background check stays quiet");
	assert.ok(h.logs.some((entry) => entry.includes("you changed the file")));

	await snippetsCheckAndUpdate(h.plugin, true);
	assert.equal(h.files.get(FILE), "mine");
	assert.match(noticeText(), /you changed the file in your vault/);
	assert.deepEqual(h.writes, []);
});

test("snippetsCheckAndUpdate brings back a deleted file and skips snippets that cannot be downloaded", async () => {
	mockWeb();
	const h = makeHarness();
	await installed(h);
	h.settings.snippetsList.unshift({ repo: "owner/repo", path: "gone.css", checksums: [] });
	h.files.delete(FILE);
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.equal(h.files.get(FILE), "one");
	assert.equal(h.files.has(`${FOLDER}/gone.css`), false);
	assert.ok(h.logs.some((entry) => entry.includes("owner/repo/gone.css could not be downloaded")));
});

test("snippetsCheckAndUpdate continues with the next snippet after an error", async () => {
	const web = mockWeb({ [`${RAW}/a.css`]: "one", [`${RAW}/b.css`]: "b1" });
	const h = makeHarness({ failWrite: FILE });
	h.settings.snippetsList = [
		{ repo: "owner/repo", path: "a.css", checksums: [] },
		{ repo: "owner/repo", path: "b.css", checksums: [await sha256("b0")] },
	];
	h.files.set(`${FOLDER}/b.css`, "b0");
	web.files[`${RAW}/b.css`] = "b1";
	const originalError = console.error;
	const errors: unknown[][] = [];
	console.error = (...args: unknown[]) => {
		errors.push(args);
	};
	try {
		await snippetsCheckAndUpdate(h.plugin, false);
	} finally {
		console.error = originalError;
	}
	assert.equal(h.files.get(`${FOLDER}/b.css`), "b1");
	assert.equal(errors.length, 1);
	assert.match(String(errors[0]?.[1]), /owner\/repo\/a\.css/);
});

test("snippetsCheckAndUpdate does not fetch or write an unsafe name found in the settings", async () => {
	const web = mockWeb({ [`${RAW}/x/..%5C..%5Ca.css`]: "bad" });
	const h = makeHarness();
	h.settings.snippetsList = [{ repo: "owner/repo", path: "x/..\\..\\a.css", checksums: [] }];
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.deepEqual(web.requests, []);
	assert.deepEqual(h.writes, []);
});

test("snippetsCheckAndUpdate saves into settings that were replaced during the check", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	web.files[`${RAW}/a.css`] = "two";
	const replaced = JSON.parse(JSON.stringify(h.settings)) as Settings;
	web.onFetch = () => {
		h.plugin.settings = replaced;
	};
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.equal(h.files.get(FILE), "two");
	assert.equal(replaced.snippetsList[0]?.checksums.length, 2);
});

test("snippetsCheckAndUpdate skips a snippet removed during the check", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	web.files[`${RAW}/a.css`] = "two";
	web.onFetch = () => {
		h.plugin.settings = { ...h.settings, snippetsList: [] };
	};
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.equal(h.files.get(FILE), "one");
	assert.deepEqual(h.writes, []);
});

test("snippetsCheckAndUpdate with showInfo shows progress and a final message", async () => {
	mockWeb();
	const h = makeHarness();
	await installed(h);
	await snippetsCheckAndUpdate(h.plugin, true);
	assert.match(__notices[0]?.message ?? "", /Checking CSS snippets for updates/);
	assert.match(__notices.at(-1)?.message ?? "", /All CSS snippets have been checked/);
});

test("snippetsCheckAndUpdate shows no messages when notifications are off", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	h.settings.notificationsEnabled = false;
	web.files[`${RAW}/a.css`] = "two";
	await snippetsCheckAndUpdate(h.plugin, true);
	assert.equal(h.files.get(FILE), "two");
	assert.deepEqual(__notices, []);
});

// --- Removing --------------------------------------------------------------

test("snippetDelete stops tracking the snippet but keeps its file", async () => {
	const web = mockWeb();
	const h = makeHarness();
	await installed(h);
	const saves = h.saveSettingsCalls();
	await snippetDelete(h.plugin, h.settings.snippetsList[0]);
	assert.deepEqual(h.plugin.settings.snippetsList, []);
	assert.equal(h.saveSettingsCalls(), saves + 1);
	assert.equal(h.files.get(FILE), "one");
	assert.match(noticeText(), /removed from the BRAT list/);

	web.requests.length = 0;
	await snippetsCheckAndUpdate(h.plugin, false);
	assert.deepEqual(web.requests, [], "a removed snippet is no longer checked");
});

test("snippetDelete removes the entry from settings replaced since the list was shown", async () => {
	mockWeb();
	const h = makeHarness();
	await installed(h);
	const shown = h.settings.snippetsList[0];
	h.plugin.settings = JSON.parse(JSON.stringify(h.settings)) as Settings;
	await snippetDelete(h.plugin, shown);
	assert.deepEqual(h.plugin.settings.snippetsList, []);
});

// --- Settings --------------------------------------------------------------

test("loadSettings gives older settings an empty snippet list and startup updates on", async () => {
	const plugin = new BratPlugin({} as App, {} as never);
	plugin.loadData = async () => ({ pluginList: ["owner/plugin"] });
	await plugin.loadSettings();
	assert.deepEqual(plugin.settings.snippetsList, []);
	assert.equal(plugin.settings.updateSnippetsAtStartup, true);
});
