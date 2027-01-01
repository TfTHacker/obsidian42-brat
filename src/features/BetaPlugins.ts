import type {} from "@obsidian-typings/obsidian-public-1.13.4";
import type { PluginManifest } from "obsidian";
import { apiVersion, Notice, normalizePath, Platform, requireApiVersion } from "obsidian";
import { compare as compareVersions, coerce as semverCoerce } from "semver";
import { confirm } from "src/ui/ConfirmModal";
import { GHRateLimitError, GitHubResponseError } from "src/utils/GitHubAPIErrors";
import type BratPlugin from "../main";
import {
	addBetaPluginToList,
	existBetaPluginInList,
	getPluginReleaseChannel,
	type ReceivedBeta,
	type ReleaseChannel,
	updatePluginId,
	updatePluginMinimumReleaseAge,
	updatePluginReleaseChannel,
} from "../settings";
import AddNewPluginModal from "../ui/AddNewPluginModal";
import { isConnectedToInternet } from "../utils/internetconnection";
import { toastMessage } from "../utils/notifications";
import { isNonBratPluginIdCollision, isSafeVaultFolderName } from "../utils/utils";
import {
	grabCommmunityPluginList,
	grabReleaseFileFromRepository,
	grabReleaseFromRepository,
	isPrivateRepo,
	type Release,
} from "./githubUtils";
import { getMinimumReleaseAge, getReleaseAgeCutoff, getReleaseDate, isOldEnough } from "./releaseAge";
import { isAllowedByPause, removeUpdatePause } from "./updatePause";

/**
 * all the files needed for a plugin based on the release files are hre
 */
interface ReleaseFiles {
	mainJs: string | null;
	manifest: string | null;
	styles: string | null;
}

interface PluginManifestEx extends PluginManifest {
	brat: {
		isIncompatible?: boolean;
		isDesktopOnlyOriginal?: boolean;
		minAppVersionOriginal?: string;
	};
}

export interface GraduatedPlugin {
	repo: string;
	installedVersion: string;
	stableVersion: string;
}

/**
 * Options for {@link BetaPlugins.addPlugin}. Only `repositoryPath` is required;
 * every other field defaults as documented on the method.
 */
export interface AddPluginOptions {
	/** path to GitHub repository formatted as USERNAME/repository */
	repositoryPath: string;
	/** true if this is just an update, not an install */
	updatePluginFiles?: boolean;
	/** if true (with updatePluginFiles), only check for updates without applying them */
	seeIfUpdatedOnly?: boolean;
	/** if true, report when an update did not succeed */
	reportIfNotUpdated?: boolean;
	/** if set, install this specific version instead of the manifest-beta.json value */
	specifyVersion?: string;
	/** if true, force a reinstall even if the plugin is already installed */
	forceReinstall?: boolean;
	/** if true, enable the plugin after install (defaults to the user setting) */
	enableAfterInstall?: boolean;
	/** name of the secret in SecretStorage to use as the token for this repo */
	secretName?: string;
	/** sets the plugin's release channel; "default" follows the global setting, not set keeps the current choice */
	releaseChannel?: ReleaseChannel | "default";
	/** sets how old a release must be for this plugin; "default" follows the global setting, not set keeps the current choice */
	minimumReleaseAgeDays?: number | "default";
	/** if true, install even if the release is newer than the waiting period allows */
	ignoreMinimumReleaseAge?: boolean;
}

/** "default" is stored as "not set", so the plugin follows the global setting */
const toStoredChannel = (channel: ReleaseChannel | "default"): ReleaseChannel | undefined => (channel === "default" ? undefined : channel);

/** Whether version `a` is newer than `b`. False when either is missing or not a version number */
const isNewerVersion = (a: string | undefined, b: string): boolean => {
	const versionA = semverCoerce(a, { includePrerelease: true, loose: true });
	const versionB = semverCoerce(b, { includePrerelease: true, loose: true });
	return Boolean(versionA && versionB && compareVersions(versionA.version, versionB.version) === 1);
};

/** Compares like validateRepository does: a tag can look different from the version in the manifest */
const isSameVersion = (tag: string, version: string): boolean => {
	const tagVersion = semverCoerce(tag, { includePrerelease: true, loose: true });
	const manifestVersion = semverCoerce(version, { includePrerelease: true, loose: true });
	if (!tagVersion) return true; // a tag like "nightly" says nothing about the version
	return manifestVersion ? compareVersions(tagVersion.version, manifestVersion.version) === 0 : tag === version;
};

/** Where a plugin with the release type "betaUntilStable" stands */
interface BetaPeriod {
	newestRelease: Release | null;
	hasEnded: boolean;
	receivedBeta?: ReceivedBeta;
	isFollowUp: boolean; // the release to install came out after the received beta, and is not for an older version
}

/**
 * Versions like 1.2.3.4 and 1.2.3.5 count as the same number, and some are no numbers at all. Then the
 * release dates decide whether a version replaces the received beta
 *
 * @returns true or false if that decides it, or undefined if the usual comparison is enough
 */
const replacesReceivedBeta = (
	{ receivedBeta, isFollowUp }: BetaPeriod,
	installedVersion: string | undefined,
	newVersion: string,
): boolean | undefined => {
	if (!receivedBeta || installedVersion !== receivedBeta.version) return undefined;
	if (isNewerVersion(newVersion, installedVersion) || isNewerVersion(installedVersion, newVersion)) return undefined;
	// The same version can be installed again, but only a later release makes that necessary
	if (newVersion === installedVersion && !isFollowUp) return undefined;
	return isFollowUp;
};

/**
 * Primary handler for adding, updating, deleting beta plugins tracked by this plugin
 */
export default class BetaPlugins {
	plugin: BratPlugin;

	constructor(plugin: BratPlugin) {
		this.plugin = plugin;
	}

	/**
	 * opens the AddNewPluginModal to get info for  a new beta plugin
	 * @param openSettingsTabAfterwards - will open settings screen afterwards. Used when this command is called from settings tab
	 * @param useFrozenVersion - install the plugin using frozen version.
	 * @param prefillRepo - prefill the repository field in the modal.
	 * @param prefillVersion - prefill the version field in the modal.
	 * @param prefillSecretName - prefill the secret name field in the modal (name of secret in SecretStorage).
	 */
	displayAddNewPluginModal(
		openSettingsTabAfterwards = false,
		useFrozenVersion = false,
		prefillRepo = "",
		prefillVersion = "",
		prefillSecretName = "",
		onSubmitted?: () => void,
	): void {
		const newPlugin = new AddNewPluginModal(
			this.plugin,
			this,
			openSettingsTabAfterwards,
			useFrozenVersion,
			prefillRepo,
			prefillVersion,
			prefillSecretName,
			onSubmitted,
		);
		newPlugin.open();
	}

	/**
	 * Validates a GitHub repository to determine if it contains a valid Obsidian plugin.
	 *
	 * @param repositoryPath - The path to the GitHub repository.
	 * @param getBetaManifest - Whether to fetch the beta manifest instead of the stable one. Defaults to `false`.
	 * @param reportIssues - Whether to display error messages to the user. Defaults to `false`.
	 * @param specifyVersion - A specific version to validate. Defaults to an empty string, which fetches the latest release.
	 * @param privateApiKey - An optional private API key for accessing private repositories. Defaults to an empty string.
	 * @param searchOlderReleases - Whether to look past the newest releases when none of them is stable. Defaults to `false`.
	 * @param publishedBefore - Only accept releases that did not change after this moment.
	 *
	 * @returns A promise that resolves to the plugin's `PluginManifest` if valid, or `null` if validation fails.
	 *
	 * @throws GHRateLimitError - If the GitHub API rate limit is exceeded.
	 *
	 * @remarks
	 * - The function checks if the repository is private and fetches the latest release or a specified version.
	 * - It validates the presence of a `manifest.json` file and ensures it contains required attributes (`id` and `version`).
	 * - If the version in the `manifest.json` does not match the release version, the release version will override the manifest version.
	 * - Error messages are logged or displayed based on the `reportIssues` flag.
	 */
	async validateRepository(
		repositoryPath: string,
		getBetaManifest = false,
		reportIssues = false,
		specifyVersion = "",
		privateApiKey = "",
		searchOlderReleases = false,
		publishedBefore?: Date,
	): Promise<PluginManifest | null> {
		const noticeTimeout = 15;

		// Use the provided token for validation
		const token = privateApiKey;

		// GitHub API access might throw a rate limit
		try {
			// check if the repository is private
			const isPrivate = await isPrivateRepo(repositoryPath, this.plugin.settings.debuggingMode, token);

			// Grab the manifest.json for the latest release from the repository
			const release: Release | null = await grabReleaseFromRepository(
				repositoryPath,
				specifyVersion,
				getBetaManifest,
				this.plugin.settings.debuggingMode,
				isPrivate,
				token,
				searchOlderReleases,
				publishedBefore,
			);

			if (!release) {
				if (reportIssues) {
					toastMessage(
						this.plugin,
						`${repositoryPath}\nThis does not seem to be an obsidian plugin with valid releases, as there are no releases available.`,
						noticeTimeout,
					);
					console.error("BRAT: validateRepository", repositoryPath, getBetaManifest, reportIssues);
				}
				return null;
			}

			const rawManifest = await grabReleaseFileFromRepository(
				release,
				"manifest.json",
				this.plugin.settings.debuggingMode,
				isPrivate,
				token,
			);

			if (!rawManifest) {
				// this is a plugin with a manifest json, try to see if there is a beta version
				if (reportIssues) {
					toastMessage(
						this.plugin,
						`${repositoryPath}\nThis does not seem to be an obsidian plugin, as there is no manifest.json file.`,
						noticeTimeout,
					);
					console.error("BRAT: validateRepository", repositoryPath, getBetaManifest, reportIssues);
				}
				return null;
			}

			// Parse the returned file and verify that the mainfest has some key elements, like ID and version
			const manifestJson = JSON.parse(rawManifest) as PluginManifest;
			if (!("id" in manifestJson) || typeof manifestJson.id !== "string") {
				// this is a plugin with a manifest json, try to see if there is a beta version
				if (reportIssues)
					toastMessage(
						this.plugin,
						`${repositoryPath}\nThe plugin id attribute for the release is missing or invalid in the manifest file`,
						noticeTimeout,
					);
				return null;
			}
			if (!("version" in manifestJson)) {
				// this is a plugin with a manifest json, try to see if there is a beta version
				if (reportIssues)
					toastMessage(
						this.plugin,
						`${repositoryPath}\nThe version attribute for the release is missing from the manifest file`,
						noticeTimeout,
					);
				return null;
			}

			// Improve robustness: if semver coercion fails, compare raw versions.
			const expectedVersion = semverCoerce(release.tag_name, {
				includePrerelease: true,
				loose: true,
			});
			const manifestVersion = semverCoerce(manifestJson.version, {
				includePrerelease: true,
				loose: true,
			});

			const hasVersionMismatch =
				expectedVersion && manifestVersion
					? compareVersions(expectedVersion.version, manifestVersion.version) !== 0
					: expectedVersion !== null && manifestJson.version !== release.tag_name;

			if (hasVersionMismatch && expectedVersion) {
				if (reportIssues)
					toastMessage(
						this.plugin,
						`${repositoryPath}\nVersion mismatch detected:\nRelease tag version: ${release.tag_name}\nManifest version: ${manifestJson.version}\n\nThe release tag version will be used to ensure consistency.`,
						noticeTimeout,
					);

				// Overwrite the manifest version with the normalized release version.
				manifestJson.version = expectedVersion.version;
			}
			return manifestJson;
		} catch (error) {
			if (error instanceof GHRateLimitError) {
				const msg = `GitHub API rate limit exceeded. Reset in ${error.getMinutesToReset()} minutes.`;
				if (reportIssues) toastMessage(this.plugin, msg, noticeTimeout);
				console.error(`BRAT: validateRepository ${error}`);

				this.reportRateLimit(error);

				throw error;
			}

			if (error instanceof GitHubResponseError) {
				if (reportIssues) {
					if (error.status === 401) {
						toastMessage(
							this.plugin,
							`${repositoryPath}\nGitHub API Authentication error. Please verify that your personal access token is valid and set correctly.`,
							noticeTimeout,
						);
					} else {
						toastMessage(this.plugin, `${repositoryPath}\nGitHub API error ${error.status}: ${error.message}`, noticeTimeout);
					}
				}
				console.error(`BRAT: validateRepository ${error}`);

				throw error;
			}

			if (reportIssues)
				toastMessage(
					this.plugin,
					`${repositoryPath}\nUnspecified error encountered: ${String(error)}, verify debug for more information.`,
					noticeTimeout,
				);
			return null;
		}
	}

	/**
	 * Gets all the release files based on the version number in the manifest
	 *
	 * @param repositoryPath - path to the GitHub repository
	 * @param getManifest    - grab the remote manifest file
	 * @param specifyVersion - grab the specified version if set
	 * @param tokenValue  - token value from SecretStorage
	 * @param searchOlderReleases - look past the newest releases when none of them is stable
	 * @param publishedBefore - only accept releases that did not change after this moment
	 *
	 * @returns all release files as strings based on the ReleaseFiles interface
	 */
	async getAllReleaseFiles(
		repositoryPath: string,
		getManifest: boolean,
		specifyVersion = "",
		tokenValue = "",
		searchOlderReleases = false,
		publishedBefore?: Date,
	): Promise<ReleaseFiles> {
		// Use provided token for API calls
		const token = tokenValue;

		// check if the repository is private
		const isPrivate = await isPrivateRepo(repositoryPath, this.plugin.settings.debuggingMode, token);

		// Get the latest release from the repository
		const release: Release | null = await grabReleaseFromRepository(
			repositoryPath,
			specifyVersion,
			getManifest,
			this.plugin.settings.debuggingMode,
			isPrivate,
			token,
			searchOlderReleases,
			publishedBefore,
		);

		if (!release) {
			throw new Error("No release found");
		}

		// if we have version specified, we always want to get the remote manifest file.
		const reallyGetManifestOrNot = getManifest || specifyVersion !== "";

		if (this.plugin.settings.debuggingMode) {
			console.debug({ reallyGetManifestOrNot, version: release.tag_name });
		}

		return {
			mainJs: await grabReleaseFileFromRepository(release, "main.js", this.plugin.settings.debuggingMode, isPrivate, token),
			manifest: reallyGetManifestOrNot
				? await grabReleaseFileFromRepository(release, "manifest.json", this.plugin.settings.debuggingMode, isPrivate, token)
				: "",
			styles: await grabReleaseFileFromRepository(release, "styles.css", this.plugin.settings.debuggingMode, isPrivate, token),
		};
	}

	/**
	 * Writes the plugin release files to the local obsidian .plugins folder
	 *
	 * @param betaPluginId - the id of the plugin (not the repository path)
	 * @param relFiles     - release file as strings, based on the ReleaseFiles interface
	 *
	 */
	async writeReleaseFilesToPluginFolder(betaPluginId: string, relFiles: ReleaseFiles): Promise<void> {
		const pluginTargetFolderPath = `${normalizePath(`${this.plugin.app.vault.configDir}/plugins/${betaPluginId}`)}/`;
		const { adapter } = this.plugin.app.vault;
		if (!(await adapter.exists(pluginTargetFolderPath))) {
			await adapter.mkdir(pluginTargetFolderPath);
		}
		await adapter.write(`${pluginTargetFolderPath}main.js`, relFiles.mainJs ?? "");
		await adapter.write(`${pluginTargetFolderPath}manifest.json`, relFiles.manifest ?? "");
		if (relFiles.styles) await adapter.write(`${pluginTargetFolderPath}styles.css`, relFiles.styles);
	}

	/**
	 * Primary function for adding a new beta plugin to Obsidian.
	 * Also this function is used for updating existing plugins.
	 *
	 * @param options - see {@link AddPluginOptions}
	 *
	 * @returns true if succeeds
	 */
	async addPlugin(options: AddPluginOptions): Promise<boolean> {
		const {
			repositoryPath,
			updatePluginFiles = false,
			seeIfUpdatedOnly = false,
			reportIfNotUpdated = false,
			specifyVersion = "",
			forceReinstall = false,
			enableAfterInstall = this.plugin.settings.enableAfterInstall,
			secretName = "", // Name of secret in SecretStorage
			releaseChannel,
			minimumReleaseAgeDays,
			ignoreMinimumReleaseAge = false,
		} = options;
		try {
			if (this.plugin.settings.debuggingMode) {
				console.debug(
					"BRAT: addPlugin",
					repositoryPath,
					updatePluginFiles,
					seeIfUpdatedOnly,
					reportIfNotUpdated,
					specifyVersion,
					forceReinstall,
					enableAfterInstall,
					secretName ? "with secret" : "public",
				);
			}

			// Retrieve actual token value from SecretStorage
			let tokenValue = "";
			if (secretName && secretName.trim() !== "") {
				tokenValue = this.plugin.app.secretStorage.getSecret(secretName) || "";
				if (!tokenValue) {
					toastMessage(
						this.plugin,
						`Secret not found for token name: ${secretName}. Please add it to SecretStorage or clear the token name for this plugin.`,
						10,
					);
				}
			} else if (this.plugin.settings.globalTokenName) {
				tokenValue = this.plugin.app.secretStorage.getSecret(this.plugin.settings.globalTokenName) || "";
			}

			const noticeTimeout = 10;
			// attempt to get manifest-beta.json
			// Don't report issues on the beta-manifest probe: most plugins have no beta
			// manifest, so a failure here is expected and would produce a spurious toast
			// on top of the regular-manifest attempt below.
			const channel = releaseChannel ? toStoredChannel(releaseChannel) : getPluginReleaseChannel(this.plugin, repositoryPath);
			const isRoutineCheck = updatePluginFiles && !forceReinstall;
			const tracksLatest = specifyVersion === "" || specifyVersion === "latest";
			const betaPeriod = tracksLatest && channel === "betaUntilStable" ? await this.checkBetaPeriod(repositoryPath, tokenValue) : undefined;
			// If the newest release is stable, the betas before it are outdated
			const isBetaOutdated = betaPeriod?.newestRelease?.prerelease === false;
			const stableOnly = betaPeriod?.hasEnded || isBetaOutdated || this.tracksStableReleasesOnly(specifyVersion, channel);
			const trackedPlugin = this.plugin.settings.pluginSubListFrozenVersion.find((p) => p.repo === repositoryPath);
			const ownMinimumAge = minimumReleaseAgeDays ?? trackedPlugin?.minimumReleaseAgeDays;
			const minimumAge = getMinimumReleaseAge(this.plugin, ownMinimumAge === "default" ? undefined : ownMinimumAge);
			// Someone testing the next version wants its betas, and the stable release that follows, right away
			const skipsMinimumAge = ignoreMinimumReleaseAge || betaPeriod?.hasEnded || betaPeriod?.newestRelease?.prerelease;
			const ageCutoff = skipsMinimumAge ? undefined : getReleaseAgeCutoff(minimumAge);
			// A specific version is the user's own choice, so it is only checked to ask about it
			let publishedBefore = tracksLatest ? ageCutoff : undefined;

			let primaryManifest = stableOnly
				? null
				: await this.validateRepository(repositoryPath, true, false, specifyVersion, tokenValue, false, publishedBefore);
			const usingBetaManifest: boolean = !!primaryManifest;
			// Only betas skip the minimum age, not a release that is used because the beta is broken
			if (!usingBetaManifest && betaPeriod && !betaPeriod.hasEnded) {
				betaPeriod.newestRelease = null; // so it is not remembered as received
				betaPeriod.isFollowUp = false;
				if (!ignoreMinimumReleaseAge) publishedBefore = getReleaseAgeCutoff(minimumAge);
			}
			// attempt to get manifest.json
			if (!usingBetaManifest)
				primaryManifest = await this.validateRepository(
					repositoryPath,
					false,
					!stableOnly && !publishedBefore,
					specifyVersion,
					tokenValue,
					stableOnly,
					publishedBefore,
				);

			// Saves the choices made for a tracked plugin when nothing gets installed
			const saveReleaseChoices = (): void => {
				if (releaseChannel) updatePluginReleaseChannel(this.plugin, repositoryPath, toStoredChannel(releaseChannel));
				if (minimumReleaseAgeDays !== undefined)
					updatePluginMinimumReleaseAge(
						this.plugin,
						repositoryPath,
						minimumReleaseAgeDays === "default" ? undefined : minimumReleaseAgeDays,
					);
			};
			const keepInstalledVersion = async (msg: string): Promise<true> => {
				const isIncompatibleNow = this.plugin.settings.pluginSubListFrozenVersion.find((p) => p.repo === repositoryPath)?.isIncompatible;
				addBetaPluginToList(this.plugin, repositoryPath, specifyVersion || "latest", isIncompatibleNow, secretName);
				saveReleaseChoices();
				await this.plugin.log(msg, true);
				toastMessage(this.plugin, msg, noticeTimeout);
				return true;
			};
			const isTracked = existBetaPluginInList(this.plugin, repositoryPath);

			if (primaryManifest === null && (stableOnly || publishedBefore)) {
				const grabNewest = async (cutoff?: Date): Promise<Release | null> =>
					await grabReleaseFromRepository(
						repositoryPath,
						"latest",
						!stableOnly,
						this.plugin.settings.debuggingMode,
						false,
						tokenValue,
						stableOnly,
						cutoff,
					);
				// A suitable release with a broken manifest is an error, and is reported below
				if (!(await grabNewest(publishedBefore))) {
					const tooNewRelease = publishedBefore ? await grabNewest() : null;
					if (tooNewRelease) {
						const msg = `${repositoryPath}\nNo release is at least ${minimumAge} days old yet, so nothing was installed.`;
						if (isRoutineCheck) {
							await this.plugin.log(msg, true);
							if (reportIfNotUpdated) toastMessage(this.plugin, msg, noticeTimeout);
							return true;
						}
						if (await this.confirmNewRelease(repositoryPath, tooNewRelease, minimumAge))
							return await this.addPlugin({ ...options, ignoreMinimumReleaseAge: true });
						return isTracked ? await keepInstalledVersion(msg) : false;
					}
					if (stableOnly) {
						const msg = `${repositoryPath}\nNo stable release was found for this plugin. To use its beta versions, change its release type in the BRAT settings.`;
						if (isTracked && !isRoutineCheck) return await keepInstalledVersion(msg);
						await this.plugin.log(msg, true);
						// A routine update check has nothing to do here, so only speak up when asked to report
						if (!isRoutineCheck || reportIfNotUpdated) toastMessage(this.plugin, msg, noticeTimeout);
						return isRoutineCheck;
					}
				}
			}

			if (primaryManifest === null) {
				const msg = `${repositoryPath}\nA manifest.json file does not exist in the latest release of the repository. This plugin cannot be installed.`;
				await this.plugin.log(msg, true);
				toastMessage(this.plugin, msg, noticeTimeout);
				return false;
			}

			if (ageCutoff && !tracksLatest && !isRoutineCheck) {
				const release = await grabReleaseFromRepository(
					repositoryPath,
					specifyVersion,
					true,
					this.plugin.settings.debuggingMode,
					false,
					tokenValue,
				);
				if (
					release &&
					!isOldEnough(getReleaseDate(release), ageCutoff) &&
					!(await this.confirmNewRelease(repositoryPath, release, minimumAge))
				)
					return false;
			}

			if (!Object.hasOwn(primaryManifest, "version")) {
				const msg = `${repositoryPath}\nThe manifest.json file in the latest release or pre-release of the repository does not have a version number in the file. This plugin cannot be installed.`;
				await this.plugin.log(msg, true);
				toastMessage(this.plugin, msg, noticeTimeout);
				return false;
			}

			// Security: the plugin id is taken verbatim from the remote manifest and is
			// later concatenated into the install path (.obsidian/plugins/<id>). Reject
			// ids containing path separators or ".." so a malicious repo cannot escape
			// the plugins folder and overwrite other plugins or vault files.
			if (!isSafeVaultFolderName(primaryManifest.id)) {
				const msg = `${repositoryPath}\nThe manifest.json declares an unsafe plugin id ("${primaryManifest.id}"). This plugin cannot be installed.`;
				await this.plugin.log(msg, true);
				toastMessage(this.plugin, msg, noticeTimeout);
				return false;
			}

			const knownPluginId = this.plugin.settings.pluginSubListFrozenVersion.find((p) => p.repo === repositoryPath)?.pluginId;
			if (knownPluginId && knownPluginId !== primaryManifest.id) {
				if (updatePluginFiles && !forceReinstall) {
					const msg = `${repositoryPath}\nNot updated: its plugin id changed from "${knownPluginId}" to "${primaryManifest.id}". If you expect this, change the version of this plugin in the BRAT settings to install it.`;
					await this.plugin.log(msg, true);
					toastMessage(this.plugin, msg, 30);
					return false;
				}
				if (!(await this.confirmChangedPluginId(repositoryPath, knownPluginId, primaryManifest.id))) {
					await this.plugin.log(
						`${repositoryPath}\nInstall cancelled: its plugin id changed from "${knownPluginId}" to "${primaryManifest.id}".`,
						true,
					);
					return false;
				}
			}

			let isIncompatible = false;

			// Check manifest minAppVersion and current version of Obisidan, don't load plugin if not compatible
			if (Object.hasOwn(primaryManifest, "minAppVersion")) {
				if (!requireApiVersion(primaryManifest.minAppVersion)) {
					if (specifyVersion === "" || specifyVersion === "latest" || !this.plugin.settings.allowIncompatiblePlugins) {
						const msg = `Plugin: ${repositoryPath}\n\nThe manifest.json for this plugin indicates that the Obsidian version of the app needs to be ${primaryManifest.minAppVersion}, but this installation of Obsidian is ${apiVersion}. \n\nYou will need to update your Obsidian to use this plugin or contact the plugin developer for more information.`;
						await this.plugin.log(msg, true);
						toastMessage(this.plugin, msg, 30);
						return false;
					}

					const confirmResult = await confirm({
						app: this.plugin.app,
						message: createFragment((f) => {
							f.appendText("Plugin: ");
							f.createEl("code", { text: repositoryPath });
							f.createEl("br");
							f.appendText("The ");
							f.createEl("code", { text: "manifest.json" });
							f.appendText(" for this plugin indicates that the Obsidian version of the app needs to be ");
							f.createEl("code", { text: primaryManifest.minAppVersion });
							f.appendText(", but this installation of Obsidian is ");
							f.createEl("code", { text: apiVersion });
							f.appendText(".");
							f.createEl("br");
							f.appendText("Using this plugin is not recommended and may not work as expected. Use at your own risk.");
							f.createEl("br");
							f.appendText("Do you want to install it anyways?");
						}),
					});

					if (!confirmResult) {
						return false;
					}

					isIncompatible = true;
				}
			}

			// now the user must be able to access the repo

			interface ErrnoType {
				errno: number;
			}

			const getRelease = async () => {
				const rFiles = await this.getAllReleaseFiles(
					repositoryPath,
					usingBetaManifest,
					specifyVersion,
					tokenValue,
					stableOnly,
					publishedBefore,
				);

				if (this.plugin.settings.debuggingMode) console.debug("rFiles", rFiles);
				// if beta, use that manifest, or if there is no manifest in release, use the primaryManifest
				if (usingBetaManifest || stableOnly || publishedBefore || rFiles.manifest === "")
					rFiles.manifest = JSON.stringify(primaryManifest, null, 4);

				const manifestObj = JSON.parse(rFiles.manifest ?? "") as PluginManifestEx;

				if (isIncompatible) {
					manifestObj.brat = {
						isIncompatible: true,
						minAppVersionOriginal: manifestObj.minAppVersion,
					};
					manifestObj.minAppVersion = apiVersion;
				}

				if (Platform.isMobile && manifestObj.isDesktopOnly) {
					if (this.plugin.settings.allowIncompatiblePlugins) {
						const confirmResult = await confirm({
							app: this.plugin.app,
							message: createFragment((f) => {
								f.appendText("Plugin: ");
								f.createEl("code", { text: repositoryPath });
								f.createEl("br");
								f.appendText("The ");
								f.createEl("code", { text: "manifest.json" });
								f.appendText(" for this plugin indicates that the plugin has ");
								f.createEl("code", { text: "isDesktopOnly: true" });
								f.appendText(", but you are using a mobile device.");
								f.createEl("br");
								f.appendText("Using this plugin is not recommended and may not work as expected. Use at your own risk.");
								f.createEl("br");
								f.appendText("Do you want to forcefully run it on mobile anyways?");
							}),
						});
						if (!confirmResult) {
							return null;
						}
						manifestObj.isDesktopOnly = false;
						manifestObj.brat ??= {};
						manifestObj.brat.isDesktopOnlyOriginal = true;
						manifestObj.brat.isIncompatible = true;
						isIncompatible = true;
					} else {
						const msg = `Plugin: ${repositoryPath}\n\nThe manifest.json for this plugin indicates that the plugin has isDesktopOnly: true, but you are using a mobile device.\n\nThe plugin will not be installed.`;
						await this.plugin.log(msg, true);
						toastMessage(this.plugin, msg, 30);
						return null;
					}
				}

				if (isIncompatible) {
					rFiles.manifest = JSON.stringify(manifestObj, null, 4);
				}

				if (this.plugin.settings.debuggingMode) console.debug("BRAT: rFiles.manifest", usingBetaManifest, rFiles);

				if (rFiles.mainJs === null) {
					const msg = `${repositoryPath}\nThe release is not complete and cannot be downloaded. main.js is missing from the Release`;
					await this.plugin.log(msg, true);
					toastMessage(this.plugin, msg, noticeTimeout);
					return null;
				}
				return rFiles;
			};

			if (!updatePluginFiles || forceReinstall) {
				// Never replace the installed version with an older one because newer ones are
				// left out. Keep it until a suitable release catches up with it.
				const installedVersion =
					(stableOnly || publishedBefore || betaPeriod) && isTracked ? await this.getInstalledVersion(primaryManifest.id) : undefined;
				if (
					(betaPeriod && replacesReceivedBeta(betaPeriod, installedVersion, primaryManifest.version) === false) ||
					isNewerVersion(installedVersion, primaryManifest.version) ||
					(publishedBefore &&
						(await this.isTooNewToCompare(repositoryPath, installedVersion, primaryManifest.version, publishedBefore, tokenValue)))
				) {
					const allowed = publishedBefore
						? `release that is at least ${minimumAge} days old`
						: stableOnly
							? "stable release"
							: "usable release";
					return await keepInstalledVersion(
						`${repositoryPath}\nVersion ${installedVersion} is newer than the latest ${allowed} (${primaryManifest.version}), so it stays installed until a newer one is available.`,
					);
				}

				const releaseFiles = await getRelease();
				if (releaseFiles === null) return false;

				// id-collision protection: the install folder is derived from the release's
				// self-declared manifest id. Warn (rather than silently overwrite) when a
				// plugin BRAT does not manage (e.g. one installed from the community store)
				// already owns this id, but let the user explicitly proceed - e.g. they are
				// intentionally switching an existing plugin to a BRAT-tracked beta channel
				// that reuses the same id from a different repository.
				if (
					isNonBratPluginIdCollision({
						pluginId: primaryManifest.id,
						repositoryPath,
						installedPluginIds: Object.keys(this.plugin.app.plugins.manifests),
						bratTrackedRepos: this.plugin.settings.pluginList,
					})
				) {
					const conflictingPluginName = this.plugin.app.plugins.manifests[primaryManifest.id]?.name ?? primaryManifest.id;

					const conflictingVersion = await this.getInstalledVersion(primaryManifest.id);
					const isOlder = isNewerVersion(conflictingVersion, primaryManifest.version);

					const confirmResult = await confirm({
						app: this.plugin.app,
						title: "Plugin id conflict",
						okButtonText: "Install anyway",
						message: createFragment((f) => {
							f.appendText("The id ");
							f.createEl("code", { text: primaryManifest.id });
							f.appendText(" is already used by an installed plugin (");
							f.createEl("strong", { text: conflictingPluginName });
							f.appendText(") that BRAT does not manage.");
							f.createEl("br");
							f.createEl("br");
							f.appendText("Installing ");
							f.createEl("code", { text: repositoryPath });
							f.appendText(" will overwrite it. Only continue if you recognize this repository, e.g. you are switching ");
							f.createEl("strong", { text: conflictingPluginName });
							f.appendText(" to a beta channel tracked by BRAT.");
							f.createEl("br");
							f.createEl("br");
							if (isOlder) {
								f.appendText(`This replaces version ${conflictingVersion} with the older version ${primaryManifest.version}.`);
								f.createEl("br");
								f.createEl("br");
							}
							f.appendText("Do you want to install it anyway?");
						}),
					});

					if (!confirmResult) {
						const msg = `${repositoryPath}\nInstall cancelled: id "${primaryManifest.id}" is already used by "${conflictingPluginName}", which BRAT does not manage.`;
						await this.plugin.log(msg, true);
						return false;
					}

					await this.plugin.log(
						`${repositoryPath}\nUser confirmed overwrite of non-BRAT plugin "${conflictingPluginName}" (id "${primaryManifest.id}").`,
						true,
					);
				}

				await this.writeReleaseFilesToPluginFolder(primaryManifest.id, releaseFiles);
				addBetaPluginToList(
					this.plugin,
					repositoryPath,
					specifyVersion,
					isIncompatible,
					secretName, // Store secret name in settings
					primaryManifest.id,
				);
				saveReleaseChoices();
				if (betaPeriod) await this.updateBetaPeriod(repositoryPath, betaPeriod, primaryManifest.version);
				if (enableAfterInstall) {
					const { plugins } = this.plugin.app;
					const pluginTargetFolderPath = normalizePath(`${plugins.getPluginFolder()}/${primaryManifest.id}`);
					await plugins.loadManifest(pluginTargetFolderPath);
					await plugins.enablePluginAndSave(primaryManifest.id);
				}
				await this.plugin.app.plugins.loadManifests();
				if (forceReinstall) {
					// reload if enabled
					await this.reloadPlugin(primaryManifest.id);
					await this.plugin.log(`${repositoryPath} reinstalled`, true);
					toastMessage(
						this.plugin,
						`${repositoryPath}\nPlugin has been reinstalled and reloaded with version ${primaryManifest.version}`,
						noticeTimeout,
					);
				} else {
					const versionText = specifyVersion === "" ? "" : ` (version: ${specifyVersion})`;
					let msg = `${repositoryPath}${versionText}\nThe plugin has been registered with BRAT.`;
					if (!enableAfterInstall) {
						msg += " You may still need to enable it the Community Plugin List.";
					}
					await this.plugin.log(msg, true);
					toastMessage(this.plugin, msg, noticeTimeout);
				}
			} else {
				// test if the plugin needs to be updated
				// if a specified version is provided, then we shall skip the update
				const pluginTargetFolderPath = `${this.plugin.app.vault.configDir}/plugins/${primaryManifest.id}/`;
				let localManifestContents = "";
				try {
					localManifestContents = await this.plugin.app.vault.adapter.read(`${pluginTargetFolderPath}manifest.json`);
				} catch (e) {
					if ((e as ErrnoType).errno === -4058 || (e as ErrnoType).errno === -2) {
						// file does not exist, try installing the plugin (seeIfUpdatedOnly must
						// be false here so the plugin is actually installed, not just checked)
						return await this.addPlugin({
							repositoryPath,
							seeIfUpdatedOnly: false,
							specifyVersion,
							enableAfterInstall,
							secretName,
						});
					}
					// Any other read error (permissions, unexpected adapter error, or a mobile
					// adapter error with no errno): bail out instead of falling through to
					// JSON.parse("") below, which would throw a SyntaxError surfaced as a
					// generic "Unknown error".
					console.error("BRAT - Local Manifest Load", primaryManifest.id, JSON.stringify(e, null, 2));
					return false;
				}

				// Plugins installed before BRAT stored the id get it here
				updatePluginId(this.plugin, repositoryPath, primaryManifest.id);

				if (specifyVersion !== "" && specifyVersion !== "latest") {
					// skip the frozen version plugin
					toastMessage(this.plugin, `The version of ${repositoryPath} is frozen, not updating.`, 3);
					return false;
				}

				const localManifestJson = JSON.parse(localManifestContents) as PluginManifest;
				// FIX for issue #105: Not all developers use semver compliant version tags
				const localVersion = semverCoerce(localManifestJson.version, {
					includePrerelease: true,
					loose: true,
				});
				const remoteVersion = semverCoerce(primaryManifest.version, {
					includePrerelease: true,
					loose: true,
				});
				const hasNewerRemote =
					(betaPeriod && replacesReceivedBeta(betaPeriod, localManifestJson.version, primaryManifest.version)) ??
					(localVersion && remoteVersion
						? compareVersions(localVersion.version, remoteVersion.version) === -1
						: localManifestJson.version !== primaryManifest.version &&
							!(
								publishedBefore &&
								(await this.isTooNewToCompare(
									repositoryPath,
									localManifestJson.version,
									primaryManifest.version,
									publishedBefore,
									tokenValue,
								))
							));

				if (hasNewerRemote) {
					// Remote version is higher, update
					const releaseFiles = await getRelease();
					if (releaseFiles === null) return false;

					if (seeIfUpdatedOnly) {
						// dont update, just report it
						const msg = `There is an update available for ${primaryManifest.id} from version ${localManifestJson.version} to ${primaryManifest.version}. `;
						await this.plugin.log(
							`${msg}[Release Info](https://github.com/${repositoryPath}/releases/tag/${primaryManifest.version})`,
							true,
						);
						toastMessage(this.plugin, msg, 30, () => {
							if (primaryManifest) {
								window.open(`https://github.com/${repositoryPath}/releases/tag/${primaryManifest.version}`);
							}
						});
						return false;
					}
					await this.writeReleaseFilesToPluginFolder(primaryManifest.id, releaseFiles);
					// Before the reload, as BRAT can update itself
					if (betaPeriod) await this.updateBetaPeriod(repositoryPath, betaPeriod, primaryManifest.version);
					await this.plugin.app.plugins.loadManifests();
					await this.reloadPlugin(primaryManifest.id);
					const msg = `${primaryManifest.id}\nPlugin has been updated from version ${localManifestJson.version} to ${primaryManifest.version}. `;
					await this.plugin.log(`${msg}[Release Info](https://github.com/${repositoryPath}/releases/tag/${primaryManifest.version})`, true);
					toastMessage(this.plugin, msg, 30, () => {
						if (primaryManifest) {
							window.open(`https://github.com/${repositoryPath}/releases/tag/${primaryManifest.version}`);
						}
					});
					return true;
				}

				// The installed beta can become the stable release without a new version
				if (betaPeriod && !seeIfUpdatedOnly && localManifestJson.version === primaryManifest.version)
					await this.updateBetaPeriod(repositoryPath, betaPeriod, primaryManifest.version);

				if (reportIfNotUpdated) {
					const ageText = publishedBefore ? ` that is at least ${minimumAge} days old` : "";
					toastMessage(this.plugin, `No update available for ${repositoryPath}${ageText}`, 3);
				}
				return true;
			}
		} catch (error) {
			// Log the error with context
			console.error(`BRAT: Error adding plugin ${repositoryPath}:`, {
				error,
				updatePluginFiles,
				seeIfUpdatedOnly,
				specifyVersion,
				forceReinstall,
			});

			// Show user-friendly error message
			const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
			// Log to BRAT's logging system
			await this.plugin.log(`Error ${updatePluginFiles ? "updating" : "adding"} plugin ${repositoryPath}: ${errorMessage}`, true);

			return false;
		}
		return true;
	}

	/**
	 * The version in a plugin's folder. Reads the files, as Obsidian's own list can be outdated
	 *
	 * @returns the version, or undefined if the plugin is missing or incomplete
	 */
	private async getInstalledVersion(pluginId: string): Promise<string | undefined> {
		const { adapter, configDir } = this.plugin.app.vault;
		const pluginFolder = normalizePath(`${configDir}/plugins/${pluginId}`);
		try {
			if (!(await adapter.exists(`${pluginFolder}/main.js`))) return undefined;
			return (JSON.parse(await adapter.read(`${pluginFolder}/manifest.json`)) as PluginManifest).version;
		} catch {
			return undefined;
		}
	}

	/**
	 * Asks whether to install a release that is newer than the waiting period allows
	 *
	 * @returns true if the user wants to install it
	 */
	private async confirmNewRelease(repositoryPath: string, release: Release, minimumAge: number): Promise<boolean> {
		return await confirm({
			app: this.plugin.app,
			title: "New release",
			okButtonText: "Install anyway",
			message: createFragment((f) => {
				f.appendText("Version ");
				f.createEl("code", { text: release.tag_name });
				f.appendText(" of ");
				f.createEl("code", { text: repositoryPath });
				f.appendText(
					` was published or changed on ${getReleaseDate(release).toLocaleString()}. You chose to wait until releases are at least ${minimumAge} days old.`,
				);
				f.createEl("br");
				f.createEl("br");
				f.appendText("Do you want to install it anyway?");
			}),
		});
	}

	/**
	 * Some versions cannot be put in order by their number ("nightly-b", or "1.2.3.4" and "1.2.3.5"), so this
	 * looks up when the installed one was released
	 *
	 * @returns true if the installed version is newer than the waiting period allows, so every allowed release is older
	 */
	private async isTooNewToCompare(
		repositoryPath: string,
		installedVersion: string | undefined,
		allowedVersion: string,
		publishedBefore: Date,
		tokenValue: string,
	): Promise<boolean> {
		const coerceOptions = { includePrerelease: true, loose: true };
		if (!installedVersion || installedVersion === allowedVersion) return false;
		const installed = semverCoerce(installedVersion, coerceOptions);
		const allowed = semverCoerce(allowedVersion, coerceOptions);
		if (installed && allowed && compareVersions(installed.version, allowed.version) !== 0) return false;
		try {
			const release = await grabReleaseFromRepository(
				repositoryPath,
				installedVersion,
				true,
				this.plugin.settings.debuggingMode,
				false,
				tokenValue,
			);
			return Boolean(release && !isOldEnough(getReleaseDate(release), publishedBefore));
		} catch (error) {
			if (error instanceof GHRateLimitError) throw error;
			return false; // no release with this name
		}
	}

	private reportRateLimit(error: GHRateLimitError): void {
		toastMessage(
			this.plugin,
			`${error.message} Consider adding a personal access token in BRAT settings for higher limits. See documentation for details.`,
			20,
			(): void => {
				window.open("https://github.com/TfTHacker/obsidian42-brat/blob/main/BRAT-DEVELOPER-GUIDE.md#github-api-rate-limits");
			},
		);
	}

	/**
	 * Looks up where a plugin that gets betas until the next stable release stands. The period ends when
	 * there is a stable release for the beta it received last, even if newer betas are out already
	 */
	private async checkBetaPeriod(repositoryPath: string, tokenValue: string): Promise<BetaPeriod> {
		const grabNewest = async (includePrereleases: boolean): Promise<Release | null> =>
			await grabReleaseFromRepository(
				repositoryPath,
				"latest",
				includePrereleases,
				this.plugin.settings.debuggingMode,
				false,
				tokenValue,
				true,
			);
		try {
			const newestRelease = await grabNewest(true);
			const receivedBeta = this.plugin.settings.pluginSubListFrozenVersion.find((p) => p.repo === repositoryPath)?.receivedBeta;
			if (!receivedBeta || !newestRelease) return { newestRelease, hasEnded: false, isFollowUp: false };

			const isFollowUp = (release: Release): boolean =>
				release.tag_name !== receivedBeta.tag &&
				!isNewerVersion(receivedBeta.version, release.tag_name) &&
				new Date(release.published_at) > new Date(receivedBeta.publishedAt);
			const stableRelease = newestRelease.prerelease ? await grabNewest(false) : newestRelease;
			// The beta itself can become the stable release
			const hasEnded = stableRelease !== null && (stableRelease.tag_name === receivedBeta.tag || isFollowUp(stableRelease));
			return { newestRelease, hasEnded, receivedBeta, isFollowUp: isFollowUp(hasEnded ? stableRelease : newestRelease) };
		} catch (error) {
			if (error instanceof GHRateLimitError) this.reportRateLimit(error);
			throw error;
		}
	}

	/**
	 * Call this when a version is installed: remembers a beta, or switches to stable releases if the period ended
	 */
	private async updateBetaPeriod(repositoryPath: string, { newestRelease, hasEnded }: BetaPeriod, installedVersion: string): Promise<void> {
		const trackedPlugin = this.plugin.settings.pluginSubListFrozenVersion.find((p) => p.repo === repositoryPath);
		if (!trackedPlugin) return;
		if (hasEnded) {
			updatePluginReleaseChannel(this.plugin, repositoryPath, "stable");
			const msg = `${repositoryPath}\nThe stable release ${installedVersion} is out, so this plugin now gets stable releases only.`;
			await this.plugin.log(msg, true);
			toastMessage(this.plugin, msg, 15);
			return;
		}
		// If the newest beta could not be used, an older release was installed instead
		if (!newestRelease?.prerelease || !isSameVersion(newestRelease.tag_name, installedVersion)) return;
		const { receivedBeta } = trackedPlugin;
		if (receivedBeta?.tag === newestRelease.tag_name && receivedBeta.version === installedVersion) return;
		trackedPlugin.receivedBeta = { tag: newestRelease.tag_name, version: installedVersion, publishedAt: newestRelease.published_at };
		await this.plugin.saveSettings();
	}

	/**
	 * Whether only stable releases should be considered for a plugin
	 *
	 * @param specifyVersion - the requested version. A specific version is always allowed, even a pre-release
	 * @param channel - the plugin's release channel, or undefined to follow the global setting
	 */
	private tracksStableReleasesOnly(specifyVersion: string, channel?: ReleaseChannel): boolean {
		if (specifyVersion !== "" && specifyVersion !== "latest") return false;
		return channel ? channel === "stable" : this.plugin.settings.stableReleasesOnly;
	}

	/**
	 * reloads a plugin (assuming it has been enabled by user)
	 * pjeby, Thanks Bro https://github.com/pjeby/hot-reload/blob/master/main.js
	 *
	 * @param pluginName - name of plugin
	 *
	 */
	async reloadPlugin(pluginName: string): Promise<void> {
		const { plugins } = this.plugin.app;
		try {
			await plugins.disablePlugin(pluginName);
			await plugins.enablePlugin(pluginName);
		} catch (e) {
			if (this.plugin.settings.debuggingMode) console.error("reload plugin", e);
		}
	}

	/**
	 * Asks whether to install a plugin whose repository now uses another plugin id
	 *
	 * @returns true if the user wants to install it
	 */
	private async confirmChangedPluginId(repositoryPath: string, oldId: string, newId: string): Promise<boolean> {
		const existingPlugin = this.plugin.app.plugins.manifests[newId];
		return await confirm({
			app: this.plugin.app,
			title: "Plugin id changed",
			okButtonText: "Install anyway",
			message: createFragment((f) => {
				f.appendText("The plugin id of ");
				f.createEl("code", { text: repositoryPath });
				f.appendText(" changed from ");
				f.createEl("code", { text: oldId });
				f.appendText(" to ");
				f.createEl("code", { text: newId });
				f.appendText(".");
				f.createEl("br");
				f.createEl("br");
				if (existingPlugin) {
					f.appendText("Installing it will overwrite the installed plugin ");
					f.createEl("strong", { text: existingPlugin.name });
					f.appendText(".");
				} else {
					f.appendText(
						"It will be installed as a separate plugin, without the settings of the old one. The old one stays installed until you remove it.",
					);
				}
				f.createEl("br");
				f.createEl("br");
				f.appendText("Do you want to install it anyway?");
			}),
		});
	}

	/**
	 * Looks up the plugin id a release would install
	 *
	 * @param repositoryPath - repository path on GitHub
	 * @param version - release tag or "latest"
	 * @param tokenValue - token value from SecretStorage
	 *
	 * @returns the id, or null if the release has no usable manifest
	 */
	async getReleasePluginId(repositoryPath: string, version: string, tokenValue = ""): Promise<string | null> {
		const { debuggingMode } = this.plugin.settings;
		const isPrivate = await isPrivateRepo(repositoryPath, debuggingMode, tokenValue);
		const release = await grabReleaseFromRepository(repositoryPath, version, true, debuggingMode, isPrivate, tokenValue);
		if (!release) return null;
		const manifest = await grabReleaseFileFromRepository(release, "manifest.json", debuggingMode, isPrivate, tokenValue);
		const id: unknown = manifest ? (JSON.parse(manifest) as Partial<PluginManifest>).id : null;
		return typeof id === "string" ? id : null;
	}

	/**
	 * updates a beta plugin
	 *
	 * @param repositoryPath - repository path on GitHub
	 * @param onlyCheckDontUpdate - only looks for update
	 *
	 */
	async updatePlugin(
		repositoryPath: string,
		onlyCheckDontUpdate = false,
		reportIfNotUpdated = false,
		forceReinstall = false,
		secretName = "",
	): Promise<boolean> {
		const result = await this.addPlugin({
			repositoryPath,
			updatePluginFiles: true,
			seeIfUpdatedOnly: onlyCheckDontUpdate,
			reportIfNotUpdated,
			forceReinstall,
			enableAfterInstall: false,
			secretName,
		});
		if (!result && !onlyCheckDontUpdate) toastMessage(this.plugin, `${repositoryPath}\nUpdate of plugin failed.`);
		return result;
	}

	/**
	 * walks through the list of plugins without frozen version and performs an update
	 *
	 * @param showInfo - should this with a started/completed message - useful when ran from CP
	 * @param onlyCheckDontUpdate - only report new versions
	 * @param trigger - what started the update, as a paused plugin can allow one and not the other
	 *
	 */
	async checkForPluginUpdatesAndInstallUpdates(
		showInfo = false,
		onlyCheckDontUpdate = false,
		trigger: "startup" | "updateAll" = "updateAll",
	): Promise<void> {
		if (!(await isConnectedToInternet())) {
			console.debug("BRAT: No internet detected.");
			return;
		}
		let newNotice: Notice | undefined;
		const msg1 = "Checking for plugin updates STARTED";
		await this.plugin.log(msg1, true);
		if (showInfo && this.plugin.settings.notificationsEnabled) newNotice = new Notice(`BRAT\n${msg1}`, 30000);
		// Create a map of repo to version for frozen plugins
		const frozenVersions = new Map(this.plugin.settings.pluginSubListFrozenVersion.map((f) => [f.repo, f.version]));
		// Create a map of repo to tokenName for per-repo tokens
		const repoTokens = new Map(this.plugin.settings.pluginSubListFrozenVersion.map((f) => [f.repo, f.tokenName || ""]));
		const pausedPlugins: string[] = [];
		for (const bp of this.plugin.settings.pluginList) {
			// Skip if repo is frozen and not set to "latest"
			const version = frozenVersions.get(bp);
			if (version && version !== "latest") {
				continue;
			}
			if (!isAllowedByPause(this.plugin, "plugin", bp, onlyCheckDontUpdate ? "notices" : trigger)) {
				pausedPlugins.push(bp);
				continue;
			}
			await this.updatePlugin(bp, onlyCheckDontUpdate, false, false, repoTokens.get(bp) || "");
		}
		const pausedText = pausedPlugins.length ? `\nSkipped because updates are paused: ${pausedPlugins.join(", ")}` : "";
		const msg2 = `Checking for plugin updates COMPLETED${pausedText}`;
		await this.plugin.log(msg2, true);
		if (showInfo) {
			if (newNotice) {
				newNotice.hide();
			}
			toastMessage(this.plugin, msg2, 10);
		}
		if (this.plugin.settings.notifyOnPluginGraduation) {
			await this.checkForOfficiallyReleasedPlugins();
		}
	}

	/**
	 * Removes the beta plugin from the list of beta plugins (does not delete them from disk)
	 *
	 * @param betaPluginID - repository path
	 *
	 */
	deletePlugin(repositoryPath: string): void {
		const msg = `Removed ${repositoryPath} from BRAT plugin list`;
		void this.plugin.log(msg, true);
		removeUpdatePause(this.plugin, "plugin", repositoryPath);
		this.plugin.settings.pluginList = this.plugin.settings.pluginList.filter((b) => b !== repositoryPath);
		this.plugin.settings.pluginSubListFrozenVersion = this.plugin.settings.pluginSubListFrozenVersion.filter(
			(b) => b.repo !== repositoryPath,
		);
		void this.plugin.saveSettings();
	}

	/**
	 * Returns a list of plugins that are currently enabled or currently disabled
	 *
	 * @param enabled - true for enabled plugins, false for disabled plutings
	 *
	 * @returns manifests  of plugins
	 */
	getEnabledDisabledPlugins(enabled: boolean): PluginManifest[] {
		const pl = this.plugin.app.plugins;
		const manifests: PluginManifest[] = Object.values(pl.manifests);
		const enabledPlugins: PluginManifest[] = Object.values(pl.plugins).map((p) => p.manifest);
		return enabled
			? manifests.filter((manifest) => enabledPlugins.find((pluginName) => manifest.id === pluginName.id))
			: manifests.filter((manifest) => !enabledPlugins.find((pluginName) => manifest.id === pluginName.id));
	}

	/**
	 * Checks if there are any incompatible plugins installed and notifies the user
	 */
	checkIncompatiblePlugins(): void {
		const incompatiblePluginIds = this.plugin.settings.pluginSubListFrozenVersion.filter((p) => p.isIncompatible).map((p) => p.repo);
		if (incompatiblePluginIds.length > 0) {
			toastMessage(
				this.plugin,
				`The following incompatible plugins were forcefully installed by BRAT and may not work as expected:\n${incompatiblePluginIds.join("\n")}`,
				30,
			);
		}
	}

	/**
	 * Detects BRAT-tracked plugins that have graduated to the official Obsidian community plugin list
	 * and have a stable (non-prerelease) release with version >= installed version.
	 *
	 * @returns Array of graduated plugin metadata
	 */
	async getOfficiallyReleasedPlugins(): Promise<GraduatedPlugin[]> {
		const communityPlugins = await grabCommmunityPluginList(this.plugin.settings.debuggingMode);
		if (!communityPlugins) return [];

		const communityRepos = new Set(communityPlugins.map((p) => p.repo));

		// Only check non-frozen plugins
		const frozenVersions = new Map(this.plugin.settings.pluginSubListFrozenVersion.map((f) => [f.repo, f.version]));
		const repoTokens = new Map(this.plugin.settings.pluginSubListFrozenVersion.map((f) => [f.repo, f.tokenName || ""]));

		const graduated: GraduatedPlugin[] = [];

		for (const repo of this.plugin.settings.pluginList) {
			const version = frozenVersions.get(repo);
			if (version && version !== "latest") continue;
			if (!communityRepos.has(repo)) continue;

			try {
				// Resolve token for this repo
				let tokenValue = "";
				const secretName = repoTokens.get(repo) || "";
				if (secretName) {
					tokenValue = this.plugin.app.secretStorage.getSecret(secretName) || "";
				} else if (this.plugin.settings.globalTokenName) {
					tokenValue = this.plugin.app.secretStorage.getSecret(this.plugin.settings.globalTokenName) || "";
				}

				// Fetch latest stable (non-prerelease) release
				const stableRelease = await grabReleaseFromRepository(
					repo,
					undefined,
					false, // exclude prereleases
					this.plugin.settings.debuggingMode,
					false,
					tokenValue || undefined,
				);

				if (!stableRelease) continue;

				// Read local installed version
				const pluginId = communityPlugins.find((p) => p.repo === repo)?.id;
				if (!pluginId) continue;

				const localManifest = this.plugin.app.plugins.manifests[pluginId];
				if (!localManifest) continue;

				const localVersion = semverCoerce(localManifest.version, { includePrerelease: true, loose: true });
				const stableVersion = semverCoerce(stableRelease.tag_name, { includePrerelease: true, loose: true });

				if (!localVersion || !stableVersion) continue;

				// Stable release version >= installed version means plugin has graduated
				if (compareVersions(stableVersion.version, localVersion.version) >= 0) {
					graduated.push({
						repo,
						installedVersion: localManifest.version,
						stableVersion: stableRelease.tag_name,
					});
				}
			} catch (error) {
				if (this.plugin.settings.debuggingMode) {
					console.debug(`BRAT: Error checking graduation for ${repo}:`, error);
				}
			}
		}

		return graduated;
	}

	/**
	 * Checks for graduated plugins and notifies the user via toast notifications.
	 * Called at the end of every update cycle.
	 */
	async checkForOfficiallyReleasedPlugins(): Promise<void> {
		try {
			const graduated = await this.getOfficiallyReleasedPlugins();
			for (const plugin of graduated) {
				if (!isAllowedByPause(this.plugin, "plugin", plugin.repo, "notices")) continue;
				const msg = `${plugin.repo} has been officially released (stable: ${plugin.stableVersion}). You can remove it from BRAT and use Obsidian's built-in updates.`;
				await this.plugin.log(msg, true);
				toastMessage(this.plugin, msg, 30, () => {
					window.open(`https://github.com/${plugin.repo}/releases/tag/${plugin.stableVersion}`);
				});
			}
		} catch (error) {
			if (this.plugin.settings.debuggingMode) {
				console.debug("BRAT: Error checking for officially released plugins:", error);
			}
		}
	}
}
