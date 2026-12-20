import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
	__makeResponse,
	__registerRequestUrlHandler,
	__resetRequestUrl,
} from "obsidian";
import {
	checksumForString,
	fetchReleaseVersions,
	grabReleaseFromRepository,
	scrubRepositoryUrl,
	TokenErrorType,
	validateGitHubToken,
	type Release,
} from "../../src/features/githubUtils";

function release(
	tag_name: string,
	prerelease: boolean,
	assets: { name: string; url: string; browser_download_url: string }[],
	published_at: string,
): Release {
	return {
		url: `https://api.github.com/repos/o/r/releases/tags/${tag_name}`,
		tag_name,
		name: tag_name,
		published_at,
		prerelease,
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		assets: assets as any,
	};
}

const manifestAsset = {
	name: "manifest.json",
	url: "",
	browser_download_url: "",
};

test("scrubRepositoryUrl strips protocol, trailing slash and .git", () => {
	assert.equal(scrubRepositoryUrl("https://github.com/owner/repo"), "owner/repo");
	assert.equal(scrubRepositoryUrl("https://github.com/owner/repo/"), "owner/repo");
	assert.equal(scrubRepositoryUrl("https://github.com/owner/repo.git"), "owner/repo");
	assert.equal(
		scrubRepositoryUrl("https://GITHUB.com/Owner/Repo.git"),
		"Owner/Repo",
	);
	assert.equal(
		scrubRepositoryUrl("https://gitlab.com/owner/repo"),
		"https://gitlab.com/owner/repo",
	);
});

test("grabReleaseFromRepository selects latest stable, skipping prereleases", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u === "https://api.github.com/repos/o/r/releases",
		() =>
			__makeResponse(200, [
				release("1.0.0", false, [manifestAsset], "2020-01-01T00:00:00Z"),
				release("1.1.0", true, [manifestAsset], "2020-01-02T00:00:00Z"),
				release("0.9.0", false, [manifestAsset], "2020-01-03T00:00:00Z"),
			]),
	);
	const result = await grabReleaseFromRepository("o/r");
	assert.equal(result?.tag_name, "1.0.0");
});

test("grabReleaseFromRepository honors includePrereleases", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u === "https://api.github.com/repos/o/r/releases",
		() =>
			__makeResponse(200, [
				release("1.0.0", false, [manifestAsset], "2020-01-01T00:00:00Z"),
				release("1.1.0", true, [manifestAsset], "2020-01-02T00:00:00Z"),
			]),
	);
	const result = await grabReleaseFromRepository("o/r", undefined, true);
	assert.equal(result?.tag_name, "1.1.0");
});

test("explicit tag path returns the single (possibly manifest-less) release unchanged", async () => {
	__resetRequestUrl();
	const requested: string[] = [];
	__registerRequestUrlHandler(
		(u: string) => {
			requested.push(u);
			return u.includes("/releases/tags/1.4.0");
		},
		() =>
			__makeResponse(
				200,
				// prerelease must be false so the stable filter keeps it; a
				// requested tag is returned even with no manifest.json asset (PR #227).
				release("1.4.0", false, [] /* no manifest.json */, "2020-01-01T00:00:00Z"),
			),
	);
	// A requested tag must not be filtered out for lacking a manifest.json (PR #227).
	const result = await grabReleaseFromRepository("o/r", "1.4.0");
	assert.equal(result?.tag_name, "1.4.0");
	assert.ok(requested[0].endsWith("/releases/tags/1.4.0"));
});

test("latest selection skips releases without a manifest.json asset", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u === "https://api.github.com/repos/o/r/releases",
		() =>
			__makeResponse(200, [
				release("2.0.0", false, [], "2020-01-02T00:00:00Z"),
				release("1.0.0", false, [manifestAsset], "2020-01-01T00:00:00Z"),
			]),
	);
	const result = await grabReleaseFromRepository("o/r");
	assert.equal(result?.tag_name, "1.0.0");
});

test("semver sorting handles leading 'v'", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u === "https://api.github.com/repos/o/r/releases",
		() =>
			__makeResponse(200, [
				release("v2.0.0", false, [manifestAsset], "2020-01-01T00:00:00Z"),
				release("1.5.0", false, [manifestAsset], "2020-01-02T00:00:00Z"),
			]),
	);
	const result = await grabReleaseFromRepository("o/r");
	assert.equal(result?.tag_name, "v2.0.0");
});

test("non-semver tags fall back to published_at ordering", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u === "https://api.github.com/repos/o/r/releases",
		() =>
			__makeResponse(200, [
				release("Some Release", false, [manifestAsset], "2020-01-01T00:00:00Z"),
				release("Another Name", false, [manifestAsset], "2020-03-01T00:00:00Z"),
			]),
	);
	const result = await grabReleaseFromRepository("o/r");
	assert.equal(result?.tag_name, "Another Name");
});

test("fetchReleaseVersions requests per_page=100 and parses the list", async () => {
	__resetRequestUrl();
	let capturedUrl = "";
	__registerRequestUrlHandler(
		(u: string) => {
			capturedUrl = u;
			return true;
		},
		() =>
			__makeResponse(200, [
				{ tag_name: "1.0.0", prerelease: false },
				{ tag_name: "2.0.0-beta.1", prerelease: true },
			]),
	);
	const versions = await fetchReleaseVersions("o/r", false);
	assert.ok(capturedUrl.includes("per_page=100"));
	assert.ok(capturedUrl.includes("/repos/o/r/releases"));
	assert.deepEqual(versions, [
		{ version: "1.0.0", prerelease: false },
		{ version: "2.0.0-beta.1", prerelease: true },
	]);
});

test("fetchReleaseVersions returns null for a non-array payload", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		() => true,
		() => __makeResponse(200, { not: "an array" }),
	);
	const versions = await fetchReleaseVersions("o/r", false);
	assert.equal(versions, null);
});

test("validateGitHubToken rejects an invalid prefix without a network call", async () => {
	__resetRequestUrl();
	const info = await validateGitHubToken("abc123not-a-token");
	assert.equal(info.validToken, false);
	assert.equal(info.error.type, TokenErrorType.INVALID_PREFIX);
});

test("validateGitHubToken rejects a valid prefix with invalid format", async () => {
	__resetRequestUrl();
	const info = await validateGitHubToken("ghp_short");
	assert.equal(info.validToken, false);
	assert.equal(info.error.type, TokenErrorType.INVALID_FORMAT);
});

test("checksumForString sums character codes deterministically", () => {
	// UTF-16 code units are summed and returned as a base-10 string.
	const cases = [
		{ input: "", expected: "0" },
		{ input: "abc", expected: "294" },
		{ input: "abd", expected: "295" },
		{ input: "body{color:red}", expected: "1594" },
		{ input: "body{color:blue}", expected: "1703" },
	];

	for (const { input, expected } of cases) {
		assert.equal(checksumForString(input), expected);
	}
});
