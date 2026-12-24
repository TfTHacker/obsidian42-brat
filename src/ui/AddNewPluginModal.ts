import type { DropdownComponent, TextComponent } from "obsidian";
import { ButtonComponent, Modal, Platform, SecretComponent, Setting } from "obsidian";
import { fetchReleaseVersions, type ReleaseVersion, scrubRepositoryUrl } from "src/features/githubUtils";
import { GHRateLimitError, GitHubResponseError } from "src/utils/GitHubAPIErrors";
import { TokenValidator } from "src/utils/TokenValidator";
import { createGitHubResourceLink } from "src/utils/utils";
import type BetaPlugins from "../features/BetaPlugins";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";
import { existBetaPluginInList, getPluginReleaseChannel, type ReleaseChannel, updatePluginTokenName } from "../settings";
import { toastMessage } from "../utils/notifications";
import { isNonBratPluginIdCollision } from "../utils/utils";
import { promotionalLinks } from "./Promotional";
import { addReleaseAgeInput } from "./releaseAgeInput";
import { showBratSettings } from "./showBratSettings";
import { VersionSuggestModal } from "./VersionSuggestModal";

/**
 * Add a beta plugin to the list of plugins being tracked and updated
 */
export default class AddNewPluginModal extends Modal {
	plugin: BratPlugin;
	betaPlugins: BetaPlugins;
	address: string;
	openSettingsTabAfterwards: boolean;
	readonly updateVersion: boolean;
	version: string;
	versionSetting: Setting | null = null;

	// "Use latest version" checkbox state. When true, the plugin tracks the latest
	// release and the version dropdown is greyed out. Seeded per-add from the global
	// selectLatestPluginVersionByDefault setting; toggling it does not change the global.
	useLatestVersion: boolean;
	// Set once the user picks a release type, so an untouched choice is never overwritten.
	private releaseChannel?: ReleaseChannel | "default";
	private releaseChannelSetting: Setting | null = null;
	private releaseChannelDropdown: DropdownComponent | null = null;
	// Set once the user changes the waiting period, like releaseChannel above.
	private minimumReleaseAgeDays?: number | "default";
	private releaseAgeSetting: Setting | null = null;
	private pluginIdEl: HTMLElement | null = null;
	// Counts lookups, so a slow answer for an earlier choice is ignored.
	private pluginIdRequest = 0;
	// Ids already looked up, to spare GitHub requests.
	private readonly pluginIds = new Map<string, string>();
	// Versions loaded for the current repository (used to rebuild the dropdown on toggle).
	private loadedVersions: ReleaseVersion[] = [];
	private versionsAvailable = false;

	// Repository Setting
	repositoryAddressEl: TextComponent | null = null;

	// Token Validation
	secretName: string;
	validator: TokenValidator | null = null;

	// Plugin install action
	enableAfterInstall: boolean;
	addPluginButton: ButtonComponent | null = null;
	cancelButton: ButtonComponent | null = null;
	onSubmitted?: () => void;

	constructor(
		plugin: BratPlugin,
		betaPlugins: BetaPlugins,
		openSettingsTabAfterwards = false,
		updateVersion = false,
		prefillRepo = "",
		prefillVersion = "",
		prefillSecretName = "",
		onSubmitted?: () => void,
	) {
		super(plugin.app);
		this.plugin = plugin;
		this.betaPlugins = betaPlugins;
		this.address = prefillRepo;
		this.version = prefillVersion;
		this.secretName = prefillSecretName;
		this.openSettingsTabAfterwards = openSettingsTabAfterwards;
		this.updateVersion = updateVersion;
		this.enableAfterInstall = plugin.settings.enableAfterInstall;
		this.onSubmitted = onSubmitted;

		// Seed the "use latest" checkbox: an explicit prefilled version wins, otherwise
		// fall back to the user's global default.
		this.useLatestVersion = this.version ? this.version === "latest" : plugin.settings.selectLatestPluginVersionByDefault;
		if (this.useLatestVersion) this.version = "latest";
	}

	/** Show the stored release type of the entered plugin, unless the user already picked one. */
	private showStoredReleaseChannel(): void {
		if (this.releaseChannel) return;
		this.releaseChannelDropdown?.setValue(getPluginReleaseChannel(this.plugin, this.address) ?? "default");
	}

	/** Show the stored waiting period of the entered plugin, unless the user already changed it. */
	private showStoredReleaseAge(): void {
		if (!this.releaseAgeSetting || this.minimumReleaseAgeDays !== undefined) return;
		const days = this.plugin.settings.pluginSubListFrozenVersion.find((p) => p.repo === this.address)?.minimumReleaseAgeDays;
		const placeholder = getTranslations().releaseAge.useDefault(this.plugin.settings.minimumReleaseAgeDays);
		addReleaseAgeInput(this.releaseAgeSetting.clear(), days, placeholder, (newDays) => {
			this.minimumReleaseAgeDays = newDays ?? "default";
		});
	}

	/** The token to use for the entered repository: its own, or the global one */
	private getTokenValue(): string {
		const secretName = this.secretName || this.plugin.settings.globalTokenName;
		return secretName ? this.plugin.app.secretStorage.getSecret(secretName) || "" : "";
	}

	private clearPluginId(): void {
		this.pluginIdRequest++;
		this.pluginIdEl?.empty();
	}

	/** Show which plugin id the chosen version installs, and whether that id needs attention */
	private async showPluginId(): Promise<void> {
		this.clearPluginId();
		if (!this.pluginIdEl || !this.address || !this.version) return;
		const request = this.pluginIdRequest;
		const repo = scrubRepositoryUrl(this.address);
		const cacheKey = `${repo}@${this.version}`;
		let id = this.pluginIds.get(cacheKey) ?? null;
		try {
			id ??= await this.betaPlugins.getReleasePluginId(repo, this.version, this.getTokenValue());
			if (id) this.pluginIds.set(cacheKey, id);
		} catch (error) {
			// Only extra information: installing reports the problem
			if (this.plugin.settings.debuggingMode) console.debug("BRAT: could not look up the plugin id", repo, error);
		}
		// The user chose something else in the meantime
		if (!id || request !== this.pluginIdRequest) return;

		const text = getTranslations().addBetaPluginModal.pluginId;
		this.pluginIdEl.createDiv({ text: text.label(id) });
		const { manifests } = this.plugin.app.plugins;
		const knownId = this.plugin.settings.pluginSubListFrozenVersion.find((p) => p.repo === repo)?.pluginId;
		const isCollision = isNonBratPluginIdCollision({
			pluginId: id,
			repositoryPath: repo,
			installedPluginIds: Object.keys(manifests),
			bratTrackedRepos: this.plugin.settings.pluginList,
		});
		if (knownId && knownId !== id) this.pluginIdEl.createDiv({ cls: "validation-status-error", text: text.changed(knownId) });
		else if (isCollision) this.pluginIdEl.createDiv({ cls: "validation-status-error", text: text.alreadyUsed(manifests[id].name) });
	}

	/** Grey out / enable the version dropdown to match the "use latest" checkbox. */
	private applyVersionSelectionState(): void {
		if (!this.versionSetting) return;
		if (this.useLatestVersion) {
			this.versionSetting.settingEl.classList.add("disabled-setting");
			this.versionSetting.setDisabled(true);
		} else if (this.versionsAvailable) {
			// Only re-enable once versions have actually loaded for the current repo.
			this.versionSetting.settingEl.classList.remove("disabled-setting");
			this.versionSetting.setDisabled(false);
			this.updateVersionDropdown(this.versionSetting, this.loadedVersions, this.version);
		}
		this.updateAddButtonState();
	}

	/** Enable "Add plugin" only when the repo is valid and a version choice exists, and show the options for that choice. */
	private updateAddButtonState(): void {
		// Only plugins that follow the latest version have a release type
		this.releaseChannelSetting?.settingEl.toggle(this.version === "latest");
		this.releaseAgeSetting?.settingEl.toggle(this.version === "latest");
		if (this.updateVersion && !this.address) {
			this.addPluginButton?.setDisabled(true);
			return;
		}
		const repoOk = this.isGitHubRepositoryMatch(this.address);
		const needsVersion = !this.useLatestVersion && this.version === "";
		this.addPluginButton?.setDisabled(!repoOk || needsVersion);
	}

	async submitForm(): Promise<void> {
		const text = getTranslations().addBetaPluginModal;
		if (this.address === "") return;
		const scrubbedAddress = scrubRepositoryUrl(this.address);

		// If it's an existing frozen version plugin, update it instead of checking for duplicates
		const existingFrozenPlugin = this.plugin.settings.pluginSubListFrozenVersion.find((p) => p.repo === scrubbedAddress);
		if (existingFrozenPlugin) {
			const result = await this.betaPlugins.addPlugin({
				repositoryPath: scrubbedAddress,
				specifyVersion: this.version,
				forceReinstall: true,
				enableAfterInstall: this.enableAfterInstall,
				secretName: this.secretName,
				releaseChannel: this.releaseChannel,
				minimumReleaseAgeDays: this.minimumReleaseAgeDays,
			});
			if (result) {
				this.onSubmitted?.();
				this.close();
			}

			// Reset modal if we don't close (i.e. because plugin could not be installed)
			this.cancelButton?.setDisabled(false);
			this.addPluginButton?.setButtonText(text.buttons.addPlugin);
			this.applyVersionSelectionState();

			return;
		}

		if (!this.version && existBetaPluginInList(this.plugin, scrubbedAddress)) {
			toastMessage(this.plugin, text.alreadyInList, 10);
			return;
		}

		const result = await this.betaPlugins.addPlugin({
			repositoryPath: scrubbedAddress,
			specifyVersion: this.version,
			enableAfterInstall: this.enableAfterInstall,
			secretName: this.secretName,
			releaseChannel: this.releaseChannel,
			minimumReleaseAgeDays: this.minimumReleaseAgeDays,
		});
		if (result) {
			this.onSubmitted?.();
			this.close();
		}

		// Reset modal if we don't close (i.e. because plugin could not be installed)
		this.cancelButton?.setDisabled(false);
		this.addPluginButton?.setButtonText(text.buttons.addPlugin);
		this.applyVersionSelectionState();
	}

	private updateVersionDropdown(settingEl: Setting, versions: ReleaseVersion[], selected = ""): void {
		const text = getTranslations().addBetaPluginModal;
		let selectedVersion: string;

		settingEl.clear();
		if (versions.length > 0 && !selected && this.plugin.settings.selectLatestPluginVersionByDefault) {
			selectedVersion = "latest";
			this.version = "latest";
		} else {
			selectedVersion = selected;
		}

		const VERSION_THRESHOLD = 20;

		// With fewer than 20 versions, or on mobile, use a dropdown
		if (versions.length < VERSION_THRESHOLD || Platform.isMobile) {
			// Use dropdown for fewer versions
			settingEl.addDropdown((dropdown) => {
				dropdown.addOption("", text.version.selectVersion);
				dropdown.addOption("latest", text.version.latestVersion);
				for (const version of versions) {
					dropdown.addOption(version.version, `${version.version} ${version.prerelease ? text.version.prereleaseSuffix : ""}`);
				}
				dropdown.onChange((value: string) => {
					this.version = value;
					this.updateAddButtonState();
					void this.showPluginId();
				});
				dropdown.setValue(selectedVersion);

				dropdown.selectEl.addClass("brat-version-selector");
			});
		} else {
			// Use suggest modal for many versions
			settingEl.addButton((button) => {
				button
					.setButtonText(selectedVersion === "latest" ? text.version.latestVersion : selectedVersion || text.version.selectVersionEllipsis)
					.setClass("brat-version-selector")
					.setClass("button")
					.onClick(() => {
						const latest: ReleaseVersion = {
							version: "latest",
							prerelease: false,
						};
						const suggestedVersions: ReleaseVersion[] = [latest, ...versions];
						const modal = new VersionSuggestModal(this.app, this.address, suggestedVersions, selectedVersion, (version: string) => {
							this.version = version;
							button.setButtonText(version === "latest" ? text.version.latestVersion : version || text.version.selectVersionEllipsis);
							this.updateAddButtonState();
							void this.showPluginId();
						});
						modal.open();
					});
			});
		}
	}

	onOpen(): void {
		const text = getTranslations().addBetaPluginModal;
		const heading = this.contentEl.createEl("h4");
		if (this.address) {
			heading.appendText(text.heading.changePluginVersion);
			heading.appendChild(createGitHubResourceLink(this.address));
		} else {
			heading.setText(text.heading.githubRepositoryForBetaPlugin);
		}

		this.contentEl.createEl("form", {}, (formEl) => {
			const commonText = getTranslations().common;
			formEl.addClass("brat-modal");

			if (!this.address || !this.updateVersion) {
				const repoSetting = new Setting(formEl).setClass("repository-setting");

				repoSetting.then((setting) => {
					// Show as input field for new plugins
					setting.addText((addressEl) => {
						this.repositoryAddressEl = addressEl;

						addressEl.setPlaceholder(text.repository.placeholder);
						addressEl.setValue(this.address);
						addressEl.onChange((value) => {
							this.address = scrubRepositoryUrl(value.trim());
							this.showStoredReleaseChannel();
							this.showStoredReleaseAge();
							this.clearPluginId();
							if (this.version !== "" && (!this.address || !this.isGitHubRepositoryMatch(this.address))) {
								// Disable version dropdown if version is set and address is empty
								if (this.versionSetting) {
									this.updateVersionDropdown(this.versionSetting, []);
									this.versionSetting.settingEl.classList.add("disabled-setting");
									this.versionSetting.setDisabled(true);
									addressEl.inputEl.classList.remove("valid-repository");
									addressEl.inputEl.classList.remove("invalid-repository");
								}
							}

							// Enable/disable "Add plugin" based on repo validity and version choice.
							this.updateAddButtonState();
						});

						addressEl.inputEl.addEventListener("keydown", (e: KeyboardEvent) => {
							if (e.key === "Enter") {
								void (async () => {
									if (this.address && ((this.updateVersion && this.version !== "") || !this.updateVersion)) {
										e.preventDefault();
										this.addPluginButton?.setDisabled(true);
										this.cancelButton?.setDisabled(true);
										this.versionSetting?.setDisabled(true);
										void this.submitForm();
										// Return so we don't also re-fetch versions, which would re-enable the
										// version setting and mutate this.version while the install is in flight.
										return;
									}

									// Populate version dropdown
									await this.updateRepositoryVersionInfo(this.version, validationStatusEl);
								})();
							}
						});

						// Update version dropdown when input loses focus
						addressEl.inputEl.addEventListener("blur", () => {
							void this.updateRepositoryVersionInfo(this.version, validationStatusEl);
						});

						// FIXME
						setting.setDesc(text.repository.label);
						addressEl.inputEl.addClass("brat-full-width-input");
					});

					// Convenience "paste from clipboard" button next to the repository input
					setting.addExtraButton((pasteBtn) => {
						pasteBtn
							.setIcon("clipboard-paste")
							.setTooltip(text.repository.pasteTooltip)
							.onClick(() => {
								void (async () => {
									try {
										if (!navigator.clipboard?.readText) return;
										const pasted = (await navigator.clipboard.readText()).trim();
										if (!pasted) return;

										this.repositoryAddressEl?.setValue(pasted);
										this.address = scrubRepositoryUrl(pasted);
										this.showStoredReleaseChannel();
										this.showStoredReleaseAge();
										if (!this.version) {
											this.addPluginButton?.setDisabled(!this.isGitHubRepositoryMatch(this.address));
										}
										await this.updateRepositoryVersionInfo(this.version, validationStatusEl);
									} catch (error) {
										console.error("Failed to paste repository address", error);
									}
								})();
							});
					});
				});
			}
			// Add validation status element (as a separate element)
			// TODO: Find better way to build the modal
			const validationStatusEl = formEl.createDiv("validation-status");
			if (!this.address) validationStatusEl.setText(text.repository.enterAddressToValidate);

			// "Use latest version" checkbox with explanatory text, shown to the left of
			// the version dropdown. When checked, the dropdown below is greyed out and
			// the plugin tracks the latest release.
			new Setting(formEl)
				.setClass("latest-version-setting")
				.setName(text.version.useLatestName)
				.setDesc(text.version.useLatestDesc)
				.addToggle((toggle) => {
					toggle.setValue(this.useLatestVersion).onChange((value) => {
						this.useLatestVersion = value;
						if (value) {
							this.version = "latest";
						} else if (this.version === "latest") {
							this.version = "";
						}
						this.applyVersionSelectionState();
						void this.showPluginId();
					});
				});

			this.releaseChannelSetting = new Setting(formEl)
				.setName(text.version.releaseTypeName)
				.setDesc(text.version.releaseTypeDesc)
				.addDropdown((dropdown) => {
					this.releaseChannelDropdown = dropdown;
					dropdown
						.addOption("default", text.version.releaseTypeDefault(this.plugin.settings.stableReleasesOnly))
						.addOption("stable", text.version.releaseTypeStable)
						.addOption("beta", text.version.releaseTypeBeta)
						.addOption("betaUntilStable", text.version.releaseTypeBetaUntilStable)
						.onChange((value) => {
							this.releaseChannel = value as ReleaseChannel | "default";
						});
				});
			this.showStoredReleaseChannel();
			this.releaseChannelSetting.settingEl.toggle(this.version === "latest");

			this.releaseAgeSetting = new Setting(formEl)
				.setName(getTranslations().releaseAge.name)
				.setDesc(getTranslations().releaseAge.pluginDesc);
			this.showStoredReleaseAge();
			this.releaseAgeSetting.settingEl.toggle(this.version === "latest");

			// Then add version dropdown
			this.versionSetting = new Setting(formEl).setClass("version-setting").setClass("disabled-setting");
			this.updateVersionDropdown(this.versionSetting, [], this.version);
			this.versionSetting.setDisabled(true);
			this.pluginIdEl = formEl.createDiv("validation-status");

			// Token setting section
			const tokenElement = formEl.createDiv("token-setting");
			new Setting(tokenElement)
				.setName(text.token.name)
				.setDesc(text.token.desc)
				.addComponent((el) =>
					new SecretComponent(this.plugin.app, el).setValue(this.secretName).onChange((selectedSecretName: string | null) => {
						void (async () => {
							// User selected a different secret name (can be null when cleared)
							this.secretName = selectedSecretName?.trim() || "";
							if (!this.secretName) {
								if (this.address && existBetaPluginInList(this.plugin, this.address)) {
									updatePluginTokenName(this.plugin, this.address, "");
									toastMessage(this.plugin, text.token.settingCleared(this.address), 3);
								}
								void this.updateRepositoryVersionInfo(this.version, validationStatusEl);
								return;
							}
							const tokenValue = this.secretName ? this.plugin.app.secretStorage.getSecret(this.secretName) : null;
							if (tokenValue) {
								const validToken = await this.validator?.validateToken(tokenValue, this.address);
								if (validToken && this.address) {
									// Refresh the version dropdown now that a (valid) token is available.
									await this.updateRepositoryVersionInfo(this.version, validationStatusEl);

									// Update the secret name for this plugin in the settings if it already exists there
									if (existBetaPluginInList(this.plugin, this.address)) {
										updatePluginTokenName(this.plugin, this.address, this.secretName);
										toastMessage(this.plugin, text.token.settingUpdated(this.address), 3);
									}
								}
							}
						})();
					}),
				);

			// Initialize validator (used by the token selector's onChange above).
			this.validator = new TokenValidator();

			formEl.createDiv("modal-button-container", (buttonContainerEl) => {
				buttonContainerEl.createEl(
					"label",
					{
						cls: "mod-checkbox",
					},
					(labelEl) => {
						const checkboxEl = labelEl.createEl("input", {
							attr: { tabindex: -1 },
							type: "checkbox",
						});
						checkboxEl.checked = this.enableAfterInstall;
						checkboxEl.addEventListener("click", () => {
							this.enableAfterInstall = checkboxEl.checked;
						});
						labelEl.appendText(text.enableAfterInstall);
					},
				);

				this.cancelButton = new ButtonComponent(buttonContainerEl)
					.setButtonText(text.buttons.neverMind)
					.setClass("mod-cancel")
					.onClick(() => {
						this.close();
					});

				this.addPluginButton = new ButtonComponent(buttonContainerEl)
					.setButtonText(this.updateVersion ? (this.address ? text.buttons.changeVersion : text.buttons.addPlugin) : text.buttons.addPlugin)
					.setCta()
					.onClick(() => {
						if (this.address !== "") {
							if ((this.updateVersion && this.version !== "") || !this.updateVersion) {
								// Submit the form
								this.addPluginButton?.setDisabled(true);
								this.addPluginButton?.setButtonText(text.buttons.installing);
								this.cancelButton?.setDisabled(true);
								this.versionSetting?.setDisabled(true);
								void this.submitForm();
							}
						}
					});

				// Disable "Add Plugin" if adding a frozen version only
				if (this.updateVersion || this.address === "") this.addPluginButton?.setDisabled(true);
			});

			const newDiv = formEl.createDiv();
			newDiv.addClass("brat-modal-divider");
			const authorByline = newDiv.createSpan();
			authorByline.createEl("a", {
				href: "https://bit.ly/o42-twitter",
				text: "TFTHacker",
			});
			authorByline.appendText(commonText.and);
			authorByline.createEl("a", {
				href: "https://github.com/johannrichard",
				text: "johannrichard",
			});
			authorByline.addClass("brat-credits");
			newDiv.appendChild(authorByline);
			promotionalLinks(newDiv, false);

			// Prevent default form submission on Enter key and button clicks, and ensure buttons don't trigger form submission
			const buttons = formEl.querySelectorAll("button");
			for (const button of Array.from(buttons)) {
				// Set type to prevent form submission
				button.setAttribute("type", "button");
			}

			// Invoked when "Submit" button is clicked.
			formEl.addEventListener("submit", (e: Event) => {
				e.preventDefault();
				e.stopPropagation();
			});
		});

		if (this.address) {
			// If we have a prefilled repo, trigger the version dropdown update
			window.setTimeout(() => {
				void this.updateRepositoryVersionInfo(this.version);
			}, 100);
		}
	}

	/**
	 * Update the repository validation and version dropdown
	 * @param selectedVersion - The version to select in the dropdown
	 * @param validateInputEl - The address input element
	 * @param validationStatusEl - The error element (used for errors, incl. GitHub Rate limit)
	 * @returns {Promise<void>}
	 */
	private async updateRepositoryVersionInfo(selectedVersion = "", validationStatusEl?: HTMLElement) {
		const text = getTranslations().addBetaPluginModal;
		const validateInputEl = this.repositoryAddressEl;
		this.clearPluginId();
		if (this.plugin.settings.debuggingMode) {
			console.debug(`[BRAT] Updating version dropdown for ${this.address} with selected version ${selectedVersion}`);
		}

		if (!this.address) {
			validationStatusEl?.setText(text.repository.addressRequired);
			validationStatusEl?.addClass("validation-status-error");
			return;
		}

		validationStatusEl?.setText(text.repository.validating);
		validationStatusEl?.removeClass("validation-status-error");

		if (this.versionSetting && this.updateVersion) {
			// Clear the version dropdown
			this.updateVersionDropdown(this.versionSetting, []);
		}
		const scrubbedAddress = scrubRepositoryUrl(this.address);

		try {
			const versions = await fetchReleaseVersions(scrubbedAddress, this.plugin.settings.debuggingMode, this.getTokenValue());

			// The address changed while loading: a newer request fills the list
			if (scrubbedAddress !== scrubRepositoryUrl(this.address)) return;

			if (versions && versions.length > 0) {
				// Add valid-repository class
				validateInputEl?.inputEl.classList.remove("invalid-repository");
				validateInputEl?.inputEl.classList.add("valid-repository");
				validationStatusEl?.setText("");

				this.loadedVersions = versions;
				this.versionsAvailable = true;

				if (this.versionSetting) {
					// Build the dropdown from the loaded versions, then let the "use latest"
					// checkbox decide whether it stays greyed out.
					this.updateVersionDropdown(this.versionSetting, versions, selectedVersion);
					this.applyVersionSelectionState();
				}
				void this.showPluginId();
			} else {
				// Add invalid-repository class
				validateInputEl?.inputEl.classList.remove("valid-repository");
				validateInputEl?.inputEl.classList.add("invalid-repository");
				validationStatusEl?.setText(text.repository.noReleasesFound);
				validationStatusEl?.addClass("validation-status-error");

				this.versionsAvailable = false;
				this.versionSetting?.settingEl.classList.add("disabled-setting");
				this.versionSetting?.setDisabled(true);
				this.addPluginButton?.setDisabled(true);
			}
		} catch (error: unknown) {
			if (error instanceof GHRateLimitError) {
				// Add invalid-repository class
				validateInputEl?.inputEl.classList.remove("valid-repository");
				validateInputEl?.inputEl.classList.add("validation-error");
				validationStatusEl?.setText(text.repository.rateLimitExceeded(error.getMinutesToReset()));

				if (this.versionSetting) {
					this.versionSetting.settingEl.classList.add("disabled-setting");
					this.versionSetting.setDisabled(true);
					this.addPluginButton?.setDisabled(true);
				}

				toastMessage(this.plugin, text.repository.rateLimitToast(error.message), 20, (): void => {
					window.open("https://github.com/TfTHacker/obsidian42-brat/blob/main/BRAT-DEVELOPER-GUIDE.md#github-api-rate-limits");
				});

				// toastMessage(this.plugin, `GitHub API rate limit exceeded. Try again in ${error.getMinutesToReset()} minutes.`, 10);
			}

			if (error instanceof GitHubResponseError) {
				const gitHubError = error;
				switch (gitHubError.status) {
					case 404:
						validationStatusEl?.setText(text.repository.notFound);
						break;
					case 403:
						validationStatusEl?.setText(text.repository.accessDenied);
						break;
					default:
						validationStatusEl?.setText(text.repository.error(gitHubError.message));
						break;
				}

				// Disable relevant settings
				validationStatusEl?.addClass("validation-status-error");
				this.versionSetting?.setDisabled(true);
				this.addPluginButton?.setDisabled(true);

				toastMessage(this.plugin, text.repository.gitHubResponseToast(gitHubError.message), 20);
			}
		}
	}

	onClose(): void {
		if (this.openSettingsTabAfterwards) {
			showBratSettings(this.plugin);
		}
	}

	private isGitHubRepositoryMatch(address: string): boolean {
		// Remove trailing .git if present
		const cleanAddress = address
			.trim()
			.replace(/\.git$/, "")
			.toLowerCase();

		// Match either format:
		// 1. user/repo
		// 2. https://github.com/user/repo
		const githubPattern = /^(?:https?:\/\/github\.com\/)?([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/i;

		return githubPattern.test(cleanAddress);
	}
}
