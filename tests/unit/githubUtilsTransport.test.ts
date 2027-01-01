import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
	__makeResponse,
	__registerRequestUrlHandler,
	__resetRequestUrl,
	type RequestUrlParam,
} from "obsidian";
import {
	gitHubRequest,
	grabReleaseFileFromRepository,
	grabReleaseFromRepository,
	TokenErrorType,
	validateGitHubToken,
	type Release,
} from "../../src/features/githubUtils";
import {
	GHRateLimitError,
	GitHubResponseError,
} from "../../src/utils/GitHubAPIErrors";

const VALID_TOKEN = `ghp_${"a".repeat(36)}`;

function gitHubFailure(
	status: number,
	headers: Record<string, string> = {},
): Error {
	return Object.assign(new Error(`GitHub response ${status}`), {
		status,
		headers,
	});
}

function makeRelease(): Release {
	return {
		url: "https://api.github.com/repos/owner/repo/releases/1",
		tag_name: "1.0.0",
		name: "1.0.0",
		published_at: "2024-01-01T00:00:00Z",
		prerelease: false,
		assets: [
			{
				name: "manifest.json",
				url: "https://api.github.com/repos/owner/repo/releases/assets/42",
				browser_download_url:
					"https://github.com/owner/repo/releases/download/1.0.0/manifest.json",
			},
		],
	};
}

test("gitHubRequest converts a mixed-case rate-limit response to GHRateLimitError", async (t) => {
	t.mock.method(console, "error", () => {});
	__resetRequestUrl();
	const reset = Math.floor(Date.now() / 1000) + 120;
	__registerRequestUrlHandler(
		() => true,
		() => {
			throw gitHubFailure(403, {
				"X-RateLimit-Limit": "5000",
				"x-RaTeLiMiT-ReMaInInG": "0",
				"X-RATELIMIT-RESET": String(reset),
			});
		},
	);

	await assert.rejects(
		gitHubRequest({ url: "https://api.github.com/repos/owner/repo" }),
		(error: unknown) => {
			assert.ok(error instanceof GHRateLimitError);
			assert.equal(error.limit, 5000);
			assert.equal(error.remaining, 0);
			assert.equal(error.reset, reset);
			assert.equal(error.requestUrl, "https://api.github.com/repos/owner/repo");
			assert.equal(error.getMinutesToReset(), 2);
			assert.match(error.message, /Reset in 2 minutes/);
			return true;
		},
	);
});

for (const status of [401, 404, 500]) {
	test(`gitHubRequest wraps HTTP ${status} in GitHubResponseError`, async (t) => {
		t.mock.method(console, "error", () => {});
		__resetRequestUrl();
		__registerRequestUrlHandler(
			() => true,
			() => {
				throw gitHubFailure(status, { "x-test-header": "preserved" });
			},
		);

		await assert.rejects(
			gitHubRequest({ url: "https://api.github.com/repos/owner/repo" }),
			(error: unknown) => {
				assert.ok(error instanceof GitHubResponseError);
				assert.equal(error.status, status);
				assert.match(error.message, new RegExp(String(status)));
				assert.deepEqual(error.headers, { "x-test-header": "preserved" });
				return true;
			},
		);
	});
}

test("gitHubRequest forwards a Bearer authorization header and adds User-Agent", async () => {
	__resetRequestUrl();
	let captured: RequestUrlParam | undefined;
	__registerRequestUrlHandler(
		() => true,
		(options: RequestUrlParam) => {
			captured = options;
			return __makeResponse(200, { ok: true });
		},
	);

	await gitHubRequest({
		url: "https://api.github.com/repos/owner/repo",
		headers: { Authorization: `Bearer ${VALID_TOKEN}` },
	});
	assert.ok(captured);
	assert.equal(captured.headers?.Authorization, `Bearer ${VALID_TOKEN}`);
	assert.equal(captured.headers?.["User-Agent"], "Obsidian/BRAT-Plugin");
});

test("public release requests omit Authorization when no token is provided", async () => {
	__resetRequestUrl();
	let captured: RequestUrlParam | undefined;
	__registerRequestUrlHandler(
		() => true,
		(options: RequestUrlParam) => {
			captured = options;
			return __makeResponse(200, [makeRelease()]);
		},
	);

	await grabReleaseFromRepository("owner/repo");
	assert.ok(captured);
	assert.equal(captured.headers?.Authorization, undefined);
	assert.equal(captured.headers?.Accept, "application/vnd.github.v3+json");
});

test("private asset downloads use the API asset URL, octet-stream Accept, and token", async () => {
	__resetRequestUrl();
	let captured: RequestUrlParam | undefined;
	__registerRequestUrlHandler(
		() => true,
		(options: RequestUrlParam) => {
			captured = options;
			return __makeResponse(200, "private manifest");
		},
	);

	const contents = await grabReleaseFileFromRepository(
		makeRelease(),
		"manifest.json",
		false,
		true,
		VALID_TOKEN,
	);
	assert.equal(contents, "private manifest");
	assert.ok(captured);
	assert.equal(
		captured.url,
		"https://api.github.com/repos/owner/repo/releases/assets/42",
	);
	assert.equal(captured.headers?.Accept, "application/octet-stream");
	assert.equal(captured.headers?.Authorization, `Token ${VALID_TOKEN}`);
});

test("public asset downloads use browser_download_url without an auth header", async () => {
	__resetRequestUrl();
	let captured: RequestUrlParam | undefined;
	__registerRequestUrlHandler(
		() => true,
		(options: RequestUrlParam) => {
			captured = options;
			return __makeResponse(200, "public manifest");
		},
	);

	const contents = await grabReleaseFileFromRepository(
		makeRelease(),
		"manifest.json",
		false,
		false,
		VALID_TOKEN,
	);
	assert.equal(contents, "public manifest");
	assert.ok(captured);
	assert.equal(
		captured.url,
		"https://github.com/owner/repo/releases/download/1.0.0/manifest.json",
	);
	assert.equal(captured.headers?.Accept, "application/octet-stream");
	assert.equal(captured.headers?.Authorization, undefined);
});

test("validateGitHubToken returns the complete metadata for a valid token", async (t) => {
	t.mock.method(console, "error", () => {});
	__resetRequestUrl();
	let captured: RequestUrlParam | undefined;
	__registerRequestUrlHandler(
		() => true,
		(options: RequestUrlParam) => {
			captured = options;
			throw gitHubFailure(404, {
				"x-oauth-scopes": "repo, gist",
				"x-accepted-oauth-scopes": "repo",
				"x-accepted-github-permissions": "metadata=read",
				"x-ratelimit-limit": "5000",
				"x-ratelimit-remaining": "4999",
				"x-ratelimit-reset": "1700000000",
				"x-ratelimit-resource": "core",
				"x-ratelimit-used": "1",
			});
		},
	);

	const info = await validateGitHubToken(VALID_TOKEN);
	assert.ok(captured);
	assert.equal(captured.headers?.Authorization, `Token ${VALID_TOKEN}`);
	assert.deepEqual(info, {
		validToken: true,
		currentScopes: ["repo", "gist"],
		acceptedScopes: ["repo"],
		acceptedPermissions: ["metadata=read"],
		expirationDate: null,
		rateLimit: {
			limit: 5000,
			remaining: 4999,
			reset: 1700000000,
			resource: "core",
			used: 1,
		},
		error: {
			type: TokenErrorType.NONE,
			message: "No error",
			details: {},
		},
	});
});

test("validateGitHubToken reports an expired token and its expiration date", async (t) => {
	t.mock.method(console, "error", () => {});
	__resetRequestUrl();
	__registerRequestUrlHandler(
		() => true,
		() => {
			throw gitHubFailure(404, {
				"x-oauth-scopes": "repo",
				"github-authentication-token-expiration": "2020-01-02T03:04:05Z",
			});
		},
	);

	const info = await validateGitHubToken(VALID_TOKEN);
	assert.equal(info.validToken, false);
	assert.equal(info.expirationDate, "2020-01-02T03:04:05.000Z");
	assert.deepEqual(info.error, {
		type: TokenErrorType.EXPIRED,
		message: "Token has expired",
		details: { expirationDate: "2020-01-02T03:04:05.000Z" },
	});
});

test("validateGitHubToken reports insufficient scopes with source-defined details", async (t) => {
	t.mock.method(console, "error", () => {});
	__resetRequestUrl();
	__registerRequestUrlHandler(
		() => true,
		() => {
			throw gitHubFailure(404, {
				"x-oauth-scopes": "gist",
				"x-accepted-oauth-scopes": "repo, public_repo",
				"x-accepted-github-permissions": "contents=read",
			});
		},
	);

	const info = await validateGitHubToken(VALID_TOKEN);
	assert.equal(info.validToken, false);
	assert.deepEqual(info.currentScopes, ["gist"]);
	assert.deepEqual(info.acceptedScopes, ["repo", "public_repo"]);
	assert.deepEqual(info.acceptedPermissions, ["contents=read"]);
	assert.deepEqual(info.error, {
		type: TokenErrorType.INSUFFICIENT_SCOPE,
		message: "Token lacks required scopes. Check documentation for requirements.",
		details: {
			currentScopes: ["repo", "public_repo", "contents=read"],
		},
	});
});

test("validateGitHubToken rejects invalid prefixes and formats without requesting", async () => {
	__resetRequestUrl();
	let requests = 0;
	__registerRequestUrlHandler(
		() => true,
		() => {
			requests++;
			return __makeResponse(200, {});
		},
	);

	const invalidPrefix = await validateGitHubToken("invalid-token");
	assert.equal(invalidPrefix.validToken, false);
	assert.equal(invalidPrefix.error.type, TokenErrorType.INVALID_PREFIX);
	assert.deepEqual(invalidPrefix.error.details.validPrefixes, [
		"ghp_",
		"github_pat_",
	]);

	const invalidFormat = await validateGitHubToken("ghp_short");
	assert.equal(invalidFormat.validToken, false);
	assert.equal(invalidFormat.error.type, TokenErrorType.INVALID_FORMAT);
	assert.equal(requests, 0);
});

test("validateGitHubToken rejects a 404 when validating a specific repository", async (t) => {
	t.mock.method(console, "error", () => {});
	__resetRequestUrl();
	__registerRequestUrlHandler(
		() => true,
		() => {
			throw gitHubFailure(404, {
				"x-oauth-scopes": "repo",
			});
		},
	);

	const info = await validateGitHubToken(VALID_TOKEN, "owner/private-repo");
	assert.equal(info.validToken, false);
	assert.notEqual(info.error.type, TokenErrorType.NONE);
});

test("validateGitHubToken propagates GHRateLimitError", async (t) => {
	t.mock.method(console, "error", () => {});
	__resetRequestUrl();
	__registerRequestUrlHandler(
		() => true,
		() => {
			throw gitHubFailure(403, {
				"x-ratelimit-limit": "60",
				"x-ratelimit-remaining": "0",
				"x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 60),
			});
		},
	);

	await assert.rejects(validateGitHubToken(VALID_TOKEN), GHRateLimitError);
});
