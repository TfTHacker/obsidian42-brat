import { strict as assert } from "node:assert";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import {
	createGitHubResourceLink,
	createLink,
	isNonBratPluginIdCollision,
	isSafeVaultFolderName,
} from "../../src/utils/utils";

// createGitHubResourceLink/createLink use the DOM (DocumentFragment, document),
// so provide a jsdom document before they are exercised.
const dom = new JSDOM("<!doctype html><html><body></body></html>");
(globalThis as { document: Document }).document =
	dom.window.document as unknown as Document;
(globalThis as { DocumentFragment: typeof DocumentFragment }).DocumentFragment =
	dom.window.DocumentFragment;

// Obsidian installs createEl/activeDocument as globals; provide the same here so
// code that uses them (as the recommended lint rules require) runs headless.
(globalThis as { activeDocument?: Document }).activeDocument = dom.window.document as unknown as Document;
(globalThis as { createEl?: (tag: string) => HTMLElement }).createEl = (tag: string) =>
	dom.window.document.createElement(tag) as unknown as HTMLElement;
(globalThis as { createFragment?: (build?: (fragment: DocumentFragment) => void) => DocumentFragment }).createFragment = (
	build?: (fragment: DocumentFragment) => void,
) => {
	const fragment = dom.window.document.createDocumentFragment() as unknown as DocumentFragment;
	build?.(fragment);
	return fragment;
};

test("isSafeVaultFolderName accepts plain folder names", () => {
	assert.equal(isSafeVaultFolderName("dataview"), true);
	assert.equal(isSafeVaultFolderName("my-plugin 1.0_x"), true);
	assert.equal(isSafeVaultFolderName("A.B-C_1 2"), true);
	assert.equal(isSafeVaultFolderName("a".repeat(100)), true);
});

test("isSafeVaultFolderName rejects traversal and separators", () => {
	assert.equal(isSafeVaultFolderName(""), false);
	assert.equal(isSafeVaultFolderName("."), false);
	assert.equal(isSafeVaultFolderName(".."), false);
	assert.equal(isSafeVaultFolderName("../evil"), false);
	assert.equal(isSafeVaultFolderName("a/b"), false);
	assert.equal(isSafeVaultFolderName("a\\b"), false);
	assert.equal(isSafeVaultFolderName("a..b"), false);
	assert.equal(isSafeVaultFolderName("a".repeat(101)), false);
	assert.equal(isSafeVaultFolderName("héllo"), false);
});

test("isNonBratPluginIdCollision", () => {
	assert.equal(
		isNonBratPluginIdCollision({
			pluginId: "dataview",
			repositoryPath: "a/b",
			installedPluginIds: ["dataview"],
			bratTrackedRepos: [],
		}),
		true,
	);
	assert.equal(
		isNonBratPluginIdCollision({
			pluginId: "dataview",
			repositoryPath: "a/b",
			installedPluginIds: ["dataview"],
			bratTrackedRepos: ["a/b"],
		}),
		false,
	);
	assert.equal(
		isNonBratPluginIdCollision({
			pluginId: "x",
			repositoryPath: "a/b",
			installedPluginIds: ["dataview"],
			bratTrackedRepos: [],
		}),
		false,
	);
});

test("createGitHubResourceLink builds a github link fragment", () => {
	const frag = createGitHubResourceLink("owner/repo", " (info)");
	const anchor = frag.querySelector("a");
	assert.equal(anchor?.href, "https://github.com/owner/repo");
	assert.equal(anchor?.textContent, "owner/repo");
	assert.equal(anchor?.target, "_blank");
	assert.ok(frag.textContent?.includes("(info)"));
});

test("createLink builds a link with optional surrounding text", () => {
	const frag = createLink({
		prependText: "before ",
		url: "https://example.com/x",
		text: "link text",
		appendText: " after",
	});
	const anchor = frag.querySelector("a");
	assert.equal(anchor?.href, "https://example.com/x");
	assert.equal(anchor?.textContent, "link text");
	assert.ok(frag.textContent?.includes("before"));
	assert.ok(frag.textContent?.includes("after"));

	const bare = createLink({ url: "https://example.com/y", text: "only" });
	assert.equal(bare.querySelector("a")?.textContent, "only");
});
