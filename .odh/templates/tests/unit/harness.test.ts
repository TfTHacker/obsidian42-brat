// @odh:template tests/unit/harness.test.ts v1
/**
 * Harness smoke test — the first green in this repo.
 *
 * It asserts the *harness*, not the plugin: if this file fails, the unit layer
 * is broken (mock not aliased, bundling wrong, no shared module instance), and
 * every other failure in the suite is noise. Keep it; add plugin tests beside it.
 *
 * Everything here goes through the same `obsidian` specifier the plugin imports,
 * which is what proves the alias works.
 */
import { strict as assert } from "node:assert";
import { test, beforeEach } from "node:test";
import {
	Notice,
	Platform,
	__hasNotice,
	__makeResponse,
	__notices,
	__registerRequestUrlHandler,
	__resetNotices,
	__resetRequestUrl,
	__setApiVersion,
	normalizePath,
	requestUrl,
	requireApiVersion,
} from "obsidian";

beforeEach(() => {
	__resetRequestUrl();
	__resetNotices();
	__setApiVersion("1.11.4");
});

test("requestUrl dispatches to the registered handler", async () => {
	__registerRequestUrlHandler(
		(url) => url.includes("/releases"),
		() => __makeResponse(200, [{ tag_name: "1.0.0" }]),
	);
	const response = await requestUrl({ url: "https://api.github.com/repos/o/r/releases" });
	assert.equal(response.status, 200);
	assert.deepEqual(response.json, [{ tag_name: "1.0.0" }]);
});

test("requestUrl throws when a test forgets to stub the network", async () => {
	await assert.rejects(() => requestUrl("https://example.com/"), /No requestUrl handler registered/);
});

test("Notice capture records message and timeout", () => {
	new Notice("Saved", 2000);
	assert.equal(__notices.length, 1);
	assert.equal(__notices[0].message, "Saved");
	assert.equal(__notices[0].timeout, 2000);
	assert.ok(__hasNotice("Saved"));
	assert.equal(__hasNotice("nope"), false);
});

test("normalizePath mirrors Obsidian and does not strip parent segments", () => {
	assert.equal(normalizePath("/a//b/"), "a/b");
	assert.equal(normalizePath("a\\b"), "a/b");
	assert.equal(normalizePath("../a"), "../a");
});

test("requireApiVersion compares versions", () => {
	assert.equal(requireApiVersion("1.11.4"), true);
	assert.equal(requireApiVersion("1.12.0"), false);
	__setApiVersion("1.13.4");
	assert.equal(requireApiVersion("1.13.0"), true);
});

test("Obsidian's .contains() aliases exist in plain Node", () => {
	// Casts keep this file typecheck-clean: the polyfill is runtime-only and
	// deliberately not declared globally (a mock must not leak types into src/).
	const list = ["a", "b"] as unknown as { contains(item: string): boolean };
	assert.equal(list.contains("b"), true);
	const text = "hello" as unknown as { contains(search: string): boolean };
	assert.equal(text.contains("ell"), true);
});

test("Platform reports a desktop runtime", () => {
	assert.equal(Platform.isDesktop, true);
	assert.equal(Platform.isMobile, false);
});
