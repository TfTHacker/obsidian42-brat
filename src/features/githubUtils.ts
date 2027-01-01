import { type RequestUrlParam, type RequestUrlResponse, requestUrl } from "obsidian";
import { compare as compareVersions, coerce as semverCoerce } from "semver";
import { GHRateLimitError, GitHubResponseError } from "../utils/GitHubAPIErrors";
import { getReleaseDate, isOldEnough } from "./releaseAge";

export interface ReleaseVersion {
	version: string; // The tag name of the release
	prerelease: boolean; // Indicates if the release is a pre-release
}

export interface GitHubTokenInfo {
	validToken: boolean;
	currentScopes: string[];
	acceptedScopes: string[];
	acceptedPermissions: string[];
	expirationDate: string | null;
	rateLimit: {
		limit: number;
		remaining: number;
		reset: number;
		resource: string;
		used: number;
	};
	error: TokenValidationError;
}

export enum TokenErrorType {
	INVALID_PREFIX = "invalid_prefix",
	INVALID_FORMAT = "invalid_format",
	EXPIRED = "expired",
	INSUFFICIENT_SCOPE = "insufficient_scope",
	NONE = "none",
	UNKNOWN = "unknown",
}

export interface TokenValidationError {
	type: TokenErrorType;
	message: string;
	details: {
		validPrefixes?: string[];
		expirationDate?: string;
		requiredScopes?: string[];
		currentScopes?: string[];
	};
}

/**
 * Scrubs the repository URL to remove the protocol and .git extension
 */
export const scrubRepositoryUrl = (address: string): string => {
	// Case-insensitive replace for github.com
	let scrubbedAddress = address.replace(/https?:\/\/github\.com\//i, "");
	if (scrubbedAddress.endsWith("/")) {
		scrubbedAddress = scrubbedAddress.slice(0, -1);
	}
	// Case-insensitive check and remove for .git extension
	if (scrubbedAddress.toLowerCase().endsWith(".git")) {
		scrubbedAddress = scrubbedAddress.slice(0, -4);
	}
	return scrubbedAddress;
};

const TOKEN_PREFIXES = ["ghp_", "github_pat_"];
const TOKEN_REGEXP = /^(gh[ps]_[a-zA-Z0-9]{36}|github_pat_[a-zA-Z0-9]{22}_[a-zA-Z0-9]{59})$/;

/**
 * Normalizes all keys in an object to lowercase.
 */
const normalizeHeaders = (headers: Record<string, string>): Record<string, string> => {
	return Object.keys(headers).reduce(
		(acc, key) => {
			acc[key.toLowerCase()] = headers[key];
			return acc;
		},
		{} as Record<string, string>,
	);
};

/**
 * Fetches GitHub token information by making a request that will fail
 * and extracting the information from the error headers
 *
 * @param personalAccessToken - GitHub personal access token
 * @param repository - Optional repository name (to be used when validating private repository access)
 * @returns Token information including scopes, permissions, and rate limits
 */
export const validateGitHubToken = async (personalAccessToken: string, repository?: string): Promise<GitHubTokenInfo> => {
	// Check scopes & token prefix
	const validScopes: string[] = ["repo", "public_repo", "metadata=read"];
	const hasValidPrefix = TOKEN_PREFIXES.some((prefix) => personalAccessToken.toLowerCase().startsWith(prefix.toLowerCase()));
	const hasValidFormat = TOKEN_REGEXP.test(personalAccessToken);

	if (!hasValidPrefix || !hasValidFormat) {
		const error: TokenValidationError = {
			type: !hasValidPrefix ? TokenErrorType.INVALID_PREFIX : TokenErrorType.INVALID_FORMAT,
			message: "Invalid token format",
			details: {
				validPrefixes: TOKEN_PREFIXES,
			},
		};

		return {
			validToken: false,
			currentScopes: [],
			acceptedScopes: [],
			acceptedPermissions: [],
			expirationDate: null,
			rateLimit: {
				limit: 0,
				remaining: 0,
				reset: 0,
				resource: "",
				used: 0,
			},
			error,
		};
	}

	try {
		// Create a time-based "hash" that's likely an invalid repo in case no repository is given
		const timestamp = Date.now() % 1000;
		const repo = repository ? repository : `user${timestamp}/repo${timestamp % 100}`;
		// Use an invalid URL to force an error response with headers
		await gitHubRequest({
			url: `https://api.github.com/repos/${repo}`,
			headers: {
				Authorization: `Token ${personalAccessToken}`,
				Accept: "application/vnd.github.v3+json",
			},
		});

		if (repository) {
			// We have tried to token with a specific repository which means it is valid
			return {
				validToken: true,
				currentScopes: [],
				acceptedScopes: [],
				acceptedPermissions: [],
				expirationDate: null,
				rateLimit: {
					limit: 0,
					remaining: 0,
					reset: 0,
					resource: "",
					used: 0,
				},
				error: {
					type: TokenErrorType.NONE,
					message: "No error",
					details: {},
				},
			};
		}
		throw new Error("Expected request to fail");
	} catch (error) {
		if (!(error instanceof GitHubResponseError)) {
			throw error;
		}

		const headers = normalizeHeaders(error.headers);
		if (!headers) {
			throw new Error("No headers in GitHub response");
		}

		// Parse accepted permissions from header
		const rawExpirationDate = headers["github-authentication-token-expiration"];
		const parsedDate = rawExpirationDate ? new Date(rawExpirationDate) : null;
		const validDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null;

		const tokenInfo: GitHubTokenInfo = {
			validToken: false,
			currentScopes: headers["x-oauth-scopes"]?.split(", ") ?? [],
			acceptedScopes: headers["x-accepted-oauth-scopes"]?.split(", ") ?? [],
			acceptedPermissions: headers["x-accepted-github-permissions"]?.split(", ") ?? [],
			expirationDate: validDate,
			rateLimit: {
				limit: Number.parseInt(headers["x-ratelimit-limit"] ?? "0", 10),
				remaining: Number.parseInt(headers["x-ratelimit-remaining"] ?? "0", 10),
				reset: Number.parseInt(headers["x-ratelimit-reset"] ?? "0", 10),
				resource: headers["x-ratelimit-resource"] ?? "",
				used: Number.parseInt(headers["x-ratelimit-used"] ?? "0", 10),
			},
			error: {
				type: TokenErrorType.NONE,
				message: "No error",
				details: {},
			},
		};

		// Check token expiration
		if (tokenInfo.expirationDate && new Date(tokenInfo.expirationDate) < new Date()) {
			tokenInfo.error = {
				type: TokenErrorType.EXPIRED,
				message: "Token has expired",
				details: {
					expirationDate: tokenInfo.expirationDate,
				},
			};
			return tokenInfo;
		}

		// Check scopes
		const hasValidScope =
			tokenInfo.currentScopes.some((scope) => validScopes.includes(scope)) ||
			tokenInfo.acceptedPermissions.some((scope) => validScopes.includes(scope));

		if (!hasValidScope) {
			tokenInfo.error = {
				type: TokenErrorType.INSUFFICIENT_SCOPE,
				message: "Token lacks required scopes. Check documentation for requirements.",
				details: {
					currentScopes: [...tokenInfo.acceptedScopes, ...tokenInfo.acceptedPermissions],
				},
			};
			return tokenInfo;
		}

		if (repository && error.status === 404) {
			tokenInfo.error = {
				type: TokenErrorType.UNKNOWN,
				message: "Repository not found or token lacks access.",
				details: {},
			};
			return tokenInfo;
		}

		tokenInfo.validToken = error.status === 404; // Token is valid if we get a 404
		return tokenInfo;
	}
};

export const isPrivateRepo = async (repository: string, debugLogging = true, accessToken = ""): Promise<boolean> => {
	const URL = `https://api.github.com/repos/${repository}`;
	try {
		const response: RequestUrlResponse = await gitHubRequest({
			url: URL,
			headers: accessToken
				? {
						Authorization: `Token ${accessToken}`,
					}
				: {},
		});
		const json = response.json as unknown;
		if (typeof json === "object" && json !== null && "private" in json) {
			return Boolean(json.private);
		}
		return false;
	} catch (error) {
		// Special handling for rate limit errors
		if (error instanceof GHRateLimitError) {
			throw error; // Rethrow rate limit errors
		}
		if (debugLogging) console.error("error in isPrivateRepo", URL, error);
		return false;
	}
};

const RELEASES_PER_PAGE = 100; // maximum page size of the GitHub API
const MAX_RELEASE_PAGES = 10; // safety stop, so one repository cannot use up the rate limit

/**
 * Fetches available release versions from a GitHub repository.
 * GitHub returns at most 100 releases per request, so this keeps requesting
 * pages until it has all of them (up to 1000 releases). If a later page fails,
 * the versions loaded so far are returned.
 *
 * @param repository - path to GitHub repository in format USERNAME/repository
 * @returns array of version strings, or null if error
 */
export const fetchReleaseVersions = async (repository: string, debugLogging = true, accessToken = ""): Promise<ReleaseVersion[] | null> => {
	const apiUrl = `https://api.github.com/repos/${repository}/releases`;
	try {
		const versions: ReleaseVersion[] = [];
		for (let page = 1; page <= MAX_RELEASE_PAGES; page++) {
			let response: RequestUrlResponse;
			try {
				response = await gitHubRequest({
					url: `${apiUrl}?per_page=${RELEASES_PER_PAGE}&page=${page}`,
					headers: accessToken
						? {
								Authorization: `Token ${accessToken}`,
							}
						: {},
				});
			} catch (error) {
				// Nothing loaded yet: let the caller report the problem
				if (versions.length === 0) throw error;
				// Otherwise the newest versions are still usable, so keep those
				console.error(`BRAT: could not load all releases of ${repository}, showing the newest ${versions.length}`, error);
				break;
			}
			const data = response.json as unknown;
			if (!Array.isArray(data)) return null;
			versions.push(
				...data.map((release: { tag_name: string; prerelease: boolean }) => ({
					version: release.tag_name,
					prerelease: release.prerelease,
				})),
			);
			if (data.length < RELEASES_PER_PAGE) break;
		}
		return versions;
	} catch (error) {
		if (error instanceof GHRateLimitError || error instanceof GitHubResponseError) {
			// Special handling for rate limit errors
			throw error; // Rethrow rate limit errors
		}

		if (debugLogging) console.error("Error in fetchReleaseVersions", apiUrl, error);
		return null;
	}
};

/**
 * pulls from github a release file by its version number
 *
 * @param repository - path to GitHub repository in format USERNAME/repository
 * @param version    - version of release to retrive
 * @param fileName   - name of file to retrieve from release
 *
 * @returns contents of file as string from the repository's release
 */
export const grabReleaseFileFromRepository = async (
	release: Release,
	fileName: string,
	debugLogging = true,
	isPrivate = false,
	personalAccessToken = "",
): Promise<string | null> => {
	try {
		// get the asset based on the asset url in the release
		// We can use this both for private and public repos
		const asset = release.assets.find((asset: { name: string }) => asset.name === fileName);
		if (!asset) {
			return null;
		}

		const headers: Record<string, string> = {
			Accept: "application/octet-stream",
		};

		// Authenticated requests get a higher rate limit, only needed for private repositories here
		if (isPrivate && personalAccessToken) {
			headers.Authorization = `Token ${personalAccessToken}`;
		}

		// Download from the asset URL if it's a private repo, otherwise use the browser download URL
		const downloadUrl = isPrivate ? asset.url : asset.browser_download_url;
		const response = await requestUrl({
			url: downloadUrl,
			headers,
		});
		return response.status !== 200 ? null : response.text;
	} catch (error) {
		// Special handling for rate limit errors
		if (error instanceof GHRateLimitError) {
			throw error;
		}
		if (debugLogging) console.error("error in grabReleaseFileFromRepository", release, error);
		return null;
	}
};

export interface CommunityPlugin {
	id: string;
	name: string;
	author: string;
	description: string;
	repo: string;
}

export const grabCommmunityPluginList = async (debugLogging = true): Promise<CommunityPlugin[] | null> => {
	const pluginListUrl = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugins.json";
	try {
		const response: RequestUrlResponse = await requestUrl({
			url: pluginListUrl,
		});
		return response.status === 200 && Array.isArray(response.json) ? (response.json as CommunityPlugin[]) : null;
	} catch (error) {
		if (debugLogging) console.error("error in grabCommmunityPluginList", error);
		return null;
	}
};

export interface CommunityTheme {
	name: string;
	author: string;
	repo: string;
}

export const grabCommmunityThemesList = async (debugLogging = true): Promise<CommunityTheme[] | null> => {
	const themesUrl = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-css-themes.json";
	try {
		const response: RequestUrlResponse = await requestUrl({ url: themesUrl });
		return response.status === 200 && Array.isArray(response.json) ? (response.json as CommunityTheme[]) : null;
	} catch (error) {
		if (debugLogging) console.error("error in grabCommmunityThemesList", error);
		return null;
	}
};

export const grabCommmunityThemeCssFile = async (
	repositoryPath: string,
	betaVersion = false,
	debugLogging = false,
): Promise<string | null> => {
	const themesUrl = `https://raw.githubusercontent.com/${repositoryPath}/HEAD/theme${betaVersion ? "-beta" : ""}.css`;
	try {
		const response: RequestUrlResponse = await requestUrl({ url: themesUrl });
		return response.status === 404 ? null : response.text;
	} catch (error) {
		if (debugLogging) console.error("error in grabCommmunityThemeCssFile", error);
		return null;
	}
};

export const grabCommmunityThemeManifestFile = async (repositoryPath: string, debugLogging = true): Promise<string | null> => {
	const themesUrl = `https://raw.githubusercontent.com/${repositoryPath}/HEAD/manifest.json`;
	try {
		const response: RequestUrlResponse = await requestUrl({ url: themesUrl });
		return response.status === 404 ? null : response.text;
	} catch (error) {
		if (debugLogging) console.error("error in grabCommmunityThemeManifestFile", error);
		return null;
	}
};

/** A CSS file on GitHub. Without a branch, it is the default branch */
export interface SnippetSource {
	repo: string;
	path: string;
	branch?: string;
}

/**
 * Reads a link to a CSS file on GitHub, `user/repository/path/file.css`, or just a repository
 *
 * @returns the source, with an empty path if only a repository is given, or null if it is none of these
 */
export const parseSnippetAddress = (address: string): SnippetSource | null => {
	const [host = "", site] =
		address
			.trim()
			.match(
				/^(?:https?:\/\/)?(?:www\.)?(github|raw\.githubusercontent)\.com\//i,
			) ?? [];
	const isLink = host !== "";
	const isRawLink = isLink && site.toLowerCase() !== "github";
	let cleaned = address.trim().slice(host.length);
	if (isLink) {
		try {
			cleaned = decodeURIComponent(cleaned.replace(/[?#].*$/, ""));
		} catch {
			return null;
		}
	}
	const [user, name, ...rest] = cleaned.split("/").filter(Boolean);
	if (!name || user.includes(":")) return null;
	const repo = `${user}/${name.replace(/\.git$/i, "")}`;

	let branch: string | undefined;
	// Links contain the branch: user/repository/blob/main/file.css
	if (isRawLink || ["blob", "raw", "tree"].includes(rest[0])) {
		if (!isRawLink) rest.shift();
		if (rest[0] === "refs" && ["heads", "tags"].includes(rest[1]))
			rest.splice(0, 2);
		branch = rest.shift();
		if (branch === "HEAD") branch = undefined;
	}
	const path = rest.join("/");
	if (path.toLowerCase().endsWith(".css"))
		return { repo, path, ...(branch && { branch }) };
	// A link to a folder offers the files of the repository
	return path === "" || isLink ? { repo, path: "", ...(branch && { branch }) } : null;
};

export const grabSnippetCssFile = async (
	{ repo, path, branch = "HEAD" }: SnippetSource,
	debugLogging = false,
): Promise<string | null> => {
	const encodedPath = path.split("/").map(encodeURIComponent).join("/");
	try {
		const response = await requestUrl({
			url: `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch)}/${encodedPath}`,
		});
		return response.status === 404 ? null : response.text;
	} catch (error) {
		if (debugLogging) console.error("error in grabSnippetCssFile", error);
		return null;
	}
};

/** The paths of all CSS files in a repository */
export const grabSnippetList = async (
	{ repo, branch = "HEAD" }: SnippetSource,
	accessToken = "",
): Promise<string[]> => {
	const response = await gitHubRequest({
		headers: accessToken ? { Authorization: `Token ${accessToken}` } : {},
		url: `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
	});
	const { tree } = response.json as { tree: { path: string; type: string }[] };
	return tree
		.filter(
			({ path, type }) => type === "blob" && path.toLowerCase().endsWith(".css"),
		)
		.map(({ path }) => path);
};

const checksum = (str: string): number => {
	let sum = 0;
	for (let i = 0; i < str.length; i++) {
		sum += str.charCodeAt(i);
	}
	return sum;
};

export const checksumForString = (str: string): string => {
	return checksum(str).toString();
};

export const grabChecksumOfThemeCssFile = async (repositoryPath: string, betaVersion: boolean, debugLogging: boolean): Promise<string> => {
	const themeCss = await grabCommmunityThemeCssFile(repositoryPath, betaVersion, debugLogging);
	return themeCss ? checksumForString(themeCss) : "0";
};

interface CommitInfo {
	commit: {
		committer?: {
			date?: string;
		};
	};
}

export const grabLastCommitInfoForFile = async (
	repositoryPath: string,
	path: string,
	debugLogging = true,
): Promise<CommitInfo[] | null> => {
	const url = `https://api.github.com/repos/${repositoryPath}/commits?path=${path}&page=1&per_page=1`;
	try {
		const response: RequestUrlResponse = await requestUrl({ url: url });
		return response.status === 404 ? null : (response.json as CommitInfo[]);
	} catch (error) {
		if (debugLogging) console.error("error in grabLastCommitInfoForAFile", error);
		return null;
	}
};

export const grabLastCommitDateForFile = async (repositoryPath: string, path: string): Promise<string> => {
	const test: CommitInfo[] | null = await grabLastCommitInfoForFile(repositoryPath, path);
	if (test && test.length > 0 && test[0].commit.committer?.date) {
		return test[0].commit.committer.date;
	}
	return "";
};

export type Release = {
	url: string;
	tag_name: string;
	name: string;
	published_at: string;
	prerelease: boolean;
	assets: {
		name: string;
		url: string;
		browser_download_url: string;
		updated_at?: string;
	}[];
};

const OLDER_RELEASES_PER_PAGE = 30; // GitHub's default page size

const hasManifest = (release: Release): boolean => release.assets.some((asset) => asset.name === "manifest.json");

/**
 * Gets either a specific release or the latest release from a GitHub repository
 *
 * @param repositoryPath - Repository path in format username/repository
 * @param version - Optional version/tag to fetch. If not provided, fetches latest release
 * @param includePrereleases - Whether to include pre-releases in the results (default: false)
 * @param debugLogging - Enable debug logging (default: false)
 * @param isPrivate - Whether the repository is private (default: false)
 * @param personalAccessToken - GitHub personal access token for private repos
 * @param searchOlderReleases - Look past the newest releases when none of them is stable. Costs extra requests (default: false)
 * @param publishedBefore - Only accept releases that did not change after this moment, and look past the newest ones to find one
 * @returns Promise<Release | null> Release information or null if not found/error
 *
 * @example
 * // Get latest release
 * const release = await grabReleaseFromRepository('username/repo');
 *
 * // Get specific version
 * const release = await grabReleaseFromRepository('username/repo', '1.0.0');
 *
 * // Include pre-releases
 * const beta = await grabReleaseFromRepository('username/repo', undefined, true);
 *
 * // Access private repository
 * const private = await grabReleaseFromRepository('username/repo', undefined, false, false, true, 'token');
 */
export const grabReleaseFromRepository = async (
	repositoryPath: string,
	version?: string,
	includePrereleases = false,
	debugLogging = false,
	isPrivate = false,
	personalAccessToken?: string,
	searchOlderReleases = false,
	publishedBefore?: Date,
): Promise<Release | null> => {
	try {
		const encodedRepo = repositoryPath.split("/").map(encodeURIComponent).join("/");
		const apiUrl =
			version && version !== "latest"
				? `https://api.github.com/repos/${encodedRepo}/releases/tags/${encodeURIComponent(version)}`
				: `https://api.github.com/repos/${encodedRepo}/releases`;

		const headers: Record<string, string> = {
			Accept: "application/vnd.github.v3+json",
		};

		// A token raises rate limits on public repos too, so attach it whenever present
		// (the previous `(isPrivate && token) || token` was just `token`).
		if (personalAccessToken) {
			headers.Authorization = `Token ${personalAccessToken}`;
		}

		const response: RequestUrlResponse = await gitHubRequest({
			url: apiUrl,
			headers,
		});

		if (response.status === 404) return null;

		// If we fetch a specific version, we get a single release object
		const responseJson: unknown = response.json;
		const releases: Release[] =
			version && version !== "latest"
				? responseJson && typeof responseJson === "object"
					? [responseJson as Release]
					: []
				: Array.isArray(responseJson)
					? (responseJson as Release[])
					: [];

		// The newest releases can all be pre-releases or too new, so look further back for a suitable one
		const isCandidate = (release: Release): boolean =>
			(includePrereleases || !release.prerelease) &&
			hasManifest(release) &&
			(!publishedBefore || isOldEnough(getReleaseDate(release), publishedBefore));
		if (((searchOlderReleases && !includePrereleases) || publishedBefore) && (!version || version === "latest")) {
			let lastPageSize = releases.length;
			for (let page = 2; page <= MAX_RELEASE_PAGES && lastPageSize === OLDER_RELEASES_PER_PAGE && !releases.some(isCandidate); page++) {
				const nextPage: unknown = (
					await gitHubRequest({
						url: `${apiUrl}?per_page=${OLDER_RELEASES_PER_PAGE}&page=${page}`,
						headers,
					})
				).json;
				const olderReleases = Array.isArray(nextPage) ? (nextPage as Release[]) : [];
				releases.push(...olderReleases);
				lastPageSize = olderReleases.length;
			}
		}

		if (debugLogging) {
			console.error(`grabReleaseFromRepository for ${repositoryPath}:`, releases);
		}
		return (
			releases
				.sort((a, b) => {
					// FIX for issue #105: Not all developers use semver compliant version tags
					// FIX for issue #114: Cannot handle releases with non-version names
					const aVersion = semverCoerce(a.tag_name, {
						includePrerelease: true,
						loose: true,
					});
					const bVersion = semverCoerce(b.tag_name, {
						includePrerelease: true,
						loose: true,
					});

					if (aVersion && bVersion) {
						return compareVersions(bVersion.version, aVersion.version);
					}

					if (aVersion && !bVersion) return -1;
					if (!aVersion && bVersion) return 1;

					const aDate = new Date(a.published_at).getTime();
					const bDate = new Date(b.published_at).getTime();
					if (aDate < bDate) return 1;
					if (aDate > bDate) return -1;
					return 0;
				})
				.filter((release) => includePrereleases || !release.prerelease)
				.filter((release) => !publishedBefore || isOldEnough(getReleaseDate(release), publishedBefore))
				// When no version is requested, skip releases without a manifest.json (e.g. other software released from the same repository)
				.filter((release) => (version && version !== "latest") || hasManifest(release))[0] ?? null
		);
	} catch (error) {
		// Special handling for rate limit errors
		if (debugLogging) {
			console.error(`Error in grabReleaseFromRepository for ${repositoryPath}:`, error);
		}
		throw error; // Rethrow rate limit errors
	}
};

/**
 *	Wrapper for Obsidian `request` that catches GitHub Rate Limits
 *	@param options - Request options
 */
export const gitHubRequest = async (options: RequestUrlParam): Promise<RequestUrlResponse> => {
	let limit = 0;
	let remaining = 0;
	let reset = 0;

	// Set User-Agent Header
	options.headers = {
		...options.headers,
		"User-Agent": "Obsidian/BRAT-Plugin",
	};

	try {
		const response = await requestUrl(options);
		return response;
	} catch (error) {
		// Update rate limits from response headers
		const gitHubError = new GitHubResponseError(error as Error);
		const headers = normalizeHeaders(gitHubError.headers);
		if (headers) {
			limit = Number.parseInt(headers["x-ratelimit-limit"], 10);
			remaining = Number.parseInt(headers["x-ratelimit-remaining"], 10);
			reset = Number.parseInt(headers["x-ratelimit-reset"], 10);
		}
		if (gitHubError.status === 403 && remaining === 0) {
			const rateLimitError = new GHRateLimitError(limit, remaining, reset, options.url);
			console.error(
				"BRAT\nGitHub API rate limit exceeded:",
				`\nRequest: ${rateLimitError.requestUrl}`,
				`\nRate limits - Remaining: ${rateLimitError.remaining}`,
				`\nReset in: ${rateLimitError.getMinutesToReset()} minutes`,
			);
			throw rateLimitError;
		}

		console.error("GitHub request failed:", error);
		throw gitHubError;
	}
};
