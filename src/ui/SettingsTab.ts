import type {
	App,
	ButtonComponent,
	ExtraButtonComponent,
	SecretComponent,
	SettingDefinition,
	SettingDefinitionGroup,
	SettingDefinitionItem,
	SettingDefinitionList,
	SettingDefinitionPage,
	SettingGroupItem,
	ToggleComponent,
} from "obsidian";
import { PluginSettingTab, SecretComponent as SecretComponentClass, Setting, SettingGroup } from "obsidian";
import { type GitHubTokenInfo, validateGitHubToken } from "../features/githubUtils";
import { getSnippetLabel, getSnippetUrl, snippetDelete } from "../features/snippets";
import { themeDelete } from "../features/themes";
import { getUpdatePause, isAllowedByPause } from "../features/updatePause";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";
import type { Settings as BratPluginSettings, PluginVersion, SnippetInformation, ThemeInforamtion, UpdatePause } from "../settings";
import { toastMessage } from "../utils/notifications";
import { createGitHubResourceLink, createLink } from "../utils/utils";
import AddNewSnippet from "./AddNewSnippet";
import AddNewTheme from "./AddNewTheme";
import PauseUpdatesModal from "./PauseUpdatesModal";
import { addReleaseAgeInput } from "./releaseAgeInput";
import ThemeReleaseAgeModal from "./ThemeReleaseAgeModal";

type BratSettingsKey = Extract<keyof BratPluginSettings, string>;

export class BratSettingsTab extends PluginSettingTab {
	plugin: BratPlugin;
	accessTokenSetting: SecretComponent | null = null;
	accessTokenButton: ButtonComponent | null = null;

	constructor(app: App, plugin: BratPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	private async copyRepoIdentifier(identifier: string): Promise<void> {
		if (!identifier) return;

		const t = getTranslations().settings.copyIdentifier;
		try {
			if (!navigator.clipboard?.writeText) {
				throw new Error("Clipboard API unavailable");
			}
			await navigator.clipboard.writeText(identifier);
			toastMessage(this.plugin, t.copied(identifier), 3);
		} catch (error) {
			console.error("Failed to copy repository identifier", identifier, error);
			toastMessage(this.plugin, t.failed, 5);
		}
	}

	override getSettingDefinitions(): SettingDefinitionItem<BratSettingsKey>[] {
		const text = getTranslations().settings;

		return [
			this.createPluginPageDefinition(),
			this.createThemePageDefinition(),
			this.createSnippetPageDefinition(),
			{
				type: "page",
				name: text.general.heading,
				items: [
					{
						name: text.general.autoEnablePluginsAfterInstallation.name,
						desc: text.general.autoEnablePluginsAfterInstallation.desc,
						control: { type: "toggle", key: "enableAfterInstall" },
					},
					{
						name: text.general.autoUpdatePluginsAtStartup.name,
						desc: text.general.autoUpdatePluginsAtStartup.desc,
						control: { type: "toggle", key: "updateAtStartup" },
					},
					{
						name: text.general.autoUpdateThemesAtStartup.name,
						desc: text.general.autoUpdateThemesAtStartup.desc,
						control: { type: "toggle", key: "updateThemesAtStartup" },
					},
					{
						name: text.general.autoUpdateSnippetsAtStartup.name,
						desc: text.general.autoUpdateSnippetsAtStartup.desc,
						control: { type: "toggle", key: "updateSnippetsAtStartup" },
					},
					{
						name: text.general.preferStableThemeCss.name,
						desc: text.general.preferStableThemeCss.desc,
						control: { type: "toggle", key: "preferStableThemeCss" },
					},
					{
						name: text.general.selectLatestPluginVersionByDefault.name,
						desc: text.general.selectLatestPluginVersionByDefault.desc,
						control: {
							type: "toggle",
							key: "selectLatestPluginVersionByDefault",
						},
					},
					{
						name: text.general.stableReleasesOnly.name,
						desc: text.general.stableReleasesOnly.desc,
						control: { type: "toggle", key: "stableReleasesOnly" },
					},
					{
						name: getTranslations().releaseAge.name,
						desc: getTranslations().releaseAge.globalDesc,
						render: (setting) => {
							this.renderReleaseAgeSetting(setting);
						},
					},
					{
						name: text.general.allowIncompatiblePlugins.name,
						desc: text.general.allowIncompatiblePlugins.desc,
						control: { type: "toggle", key: "allowIncompatiblePlugins" },
					},
				],
			},
			{
				type: "page",
				name: text.monitoring.heading,
				items: [
					{
						name: text.monitoring.enableNotifications.name,
						desc: text.monitoring.enableNotifications.desc,
						control: { type: "toggle", key: "notificationsEnabled" },
					},
					{
						name: text.monitoring.graduationNotifications.name,
						desc: text.monitoring.graduationNotifications.desc,
						control: { type: "toggle", key: "notifyOnPluginGraduation" },
					},
					{
						name: text.monitoring.enableLogging.name,
						desc: text.monitoring.enableLogging.desc,
						control: { type: "toggle", key: "loggingEnabled" },
					},
					{
						name: text.monitoring.bratLogFileLocation.name,
						desc: text.monitoring.bratLogFileLocation.desc,
						control: {
							type: "text",
							key: "loggingPath",
							placeholder: text.monitoring.bratLogFileLocation.placeholder,
						},
					},
					{
						name: text.monitoring.enableVerboseLogging.name,
						desc: text.monitoring.enableVerboseLogging.desc,
						control: { type: "toggle", key: "loggingVerboseEnabled" },
					},
					{
						name: text.monitoring.debuggingMode.name,
						desc: text.monitoring.debuggingMode.desc,
						control: { type: "toggle", key: "debuggingMode" },
					},
				],
			},
			{
				type: "page",
				name: text.githubPersonalAccessToken.heading,
				items: [
					{
						name: text.githubPersonalAccessToken.personalAccessToken.name,
						desc: createLink({
							prependText: text.githubPersonalAccessToken.personalAccessToken.desc.prependText,
							url: "https://github.com/settings/tokens/new?scopes=public_repo",
							text: text.githubPersonalAccessToken.personalAccessToken.desc.linkText,
							appendText: text.githubPersonalAccessToken.personalAccessToken.desc.appendText,
						}),
						render: (setting) => this.renderPersonalAccessTokenSetting(setting),
					},
				],
			},
		];
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass("brat-settings");
		const text = getTranslations().settings;

		new Setting(containerEl)
			.setName(text.general.autoEnablePluginsAfterInstallation.name)
			.setDesc(text.general.autoEnablePluginsAfterInstallation.desc)
			.addToggle((cb: ToggleComponent) => {
				cb.setValue(this.plugin.settings.enableAfterInstall).onChange(async (value: boolean) => {
					this.plugin.settings.enableAfterInstall = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName(text.general.autoUpdatePluginsAtStartup.name)
			.setDesc(text.general.autoUpdatePluginsAtStartup.desc)
			.addToggle((cb: ToggleComponent) => {
				cb.setValue(this.plugin.settings.updateAtStartup).onChange(async (value: boolean) => {
					this.plugin.settings.updateAtStartup = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName(text.general.autoUpdateThemesAtStartup.name)
			.setDesc(text.general.autoUpdateThemesAtStartup.desc)
			.addToggle((cb: ToggleComponent) => {
				cb.setValue(this.plugin.settings.updateThemesAtStartup).onChange(async (value: boolean) => {
					this.plugin.settings.updateThemesAtStartup = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName(text.general.autoUpdateSnippetsAtStartup.name)
			.setDesc(text.general.autoUpdateSnippetsAtStartup.desc)
			.addToggle((cb: ToggleComponent) => {
				cb.setValue(this.plugin.settings.updateSnippetsAtStartup).onChange(async (value: boolean) => {
					this.plugin.settings.updateSnippetsAtStartup = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName(text.general.preferStableThemeCss.name)
			.setDesc(text.general.preferStableThemeCss.desc)
			.addToggle((cb: ToggleComponent) => {
				cb.setValue(this.plugin.settings.preferStableThemeCss).onChange(async (value: boolean) => {
					this.plugin.settings.preferStableThemeCss = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName(text.general.selectLatestPluginVersionByDefault.name)
			.setDesc(text.general.selectLatestPluginVersionByDefault.desc)
			.addToggle((cb: ToggleComponent) => {
				cb.setValue(this.plugin.settings.selectLatestPluginVersionByDefault).onChange(async (value: boolean) => {
					this.plugin.settings.selectLatestPluginVersionByDefault = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName(text.general.stableReleasesOnly.name)
			.setDesc(text.general.stableReleasesOnly.desc)
			.addToggle((cb: ToggleComponent) => {
				cb.setValue(this.plugin.settings.stableReleasesOnly).onChange(async (value: boolean) => {
					this.plugin.settings.stableReleasesOnly = value;
					await this.plugin.saveSettings();
				});
			});

		this.renderReleaseAgeSetting(
			new Setting(containerEl).setName(getTranslations().releaseAge.name).setDesc(getTranslations().releaseAge.globalDesc),
		);

		new Setting(containerEl)
			.setName(text.general.allowIncompatiblePlugins.name)
			.setDesc(text.general.allowIncompatiblePlugins.desc)
			.addToggle((cb: ToggleComponent) => {
				cb.setValue(this.plugin.settings.allowIncompatiblePlugins).onChange(async (value: boolean) => {
					this.plugin.settings.allowIncompatiblePlugins = value;
					await this.plugin.saveSettings();
				});
			});

		const frozenVersions = new Map(this.plugin.settings.pluginSubListFrozenVersion.map((f) => [f.repo, f]));
		const pluginContainers = new Map<string, { container: HTMLElement; pluginName: string }>();

		const betaPluginGroup = new SettingGroup(containerEl).setHeading(text.betaPluginList.heading);

		betaPluginGroup.addSearch((cb) => {
			cb.setPlaceholder(text.betaPluginList.filterPlaceholder);

			cb.onChange((value: string) => {
				const filterValue = value.toLowerCase().trim();
				pluginContainers.forEach(({ container, pluginName }) => {
					if (filterValue === "") {
						container.removeAttribute("hidden");
					} else {
						if (pluginName.includes(filterValue)) {
							container.removeAttribute("hidden");
						} else {
							container.setAttribute("hidden", "true");
						}
					}
				});
			});
		});

		betaPluginGroup.addSetting((setting) => {
			setting.setDesc(this.createPluginListDescriptionFragment());
			setting.addButton((cb: ButtonComponent) => {
				cb.setButtonText(text.betaPluginList.addBetaPlugin)
					.setCta()
					.onClick(() => {
						this.plugin.betaPlugins.displayAddNewPluginModal(true);
					});
			});
		});

		for (const p of this.plugin.settings.pluginList) {
			const bp = frozenVersions.get(p);
			betaPluginGroup.addSetting((pluginSettingContainer) => {
				const secretName = bp?.tokenName || "";
				const secretValue = secretName ? this.plugin.app.secretStorage.getSecret(secretName) : "";
				const isSecretMissing = Boolean(secretName && !secretValue);

				// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks settings description rendering
				const pluginDescription = document.createDocumentFragment();
				const trackedVersionText = bp?.version ? text.betaPluginList.trackedVersion(bp.version, bp.version !== "latest") : "";
				const incompatibleText = bp?.isIncompatible ? text.betaPluginList.incompatible : "";
				pluginDescription.createDiv({
					text: `${trackedVersionText}${this.createReleaseChannelText(bp)}${this.createPluginReleaseAgeText(bp)}${incompatibleText}${this.createPausedText("plugin", p)}`,
				});
				if (isSecretMissing) {
					pluginDescription.createDiv({
						text: text.betaPluginList.secretMissing(secretName),
						cls: "mod-warning",
						title: text.betaPluginList.secretMissingTitle,
					});
				}

				pluginSettingContainer.setName(createGitHubResourceLink(p)).setDesc(pluginDescription);

				const containerElement = pluginSettingContainer.settingEl;
				containerElement.addClass("brat-plugin-item");
				pluginContainers.set(p, {
					container: containerElement,
					pluginName: p.toLowerCase(),
				});

				pluginSettingContainer.addExtraButton((btn: ExtraButtonComponent) => {
					btn
						.setIcon("copy")
						.setTooltip(text.betaPluginList.copyPluginIdentifier)
						.onClick(async () => {
							await this.copyRepoIdentifier(p);
						});
				});

				if (!bp?.version || bp.version === "latest") {
					// Only show update button for plugins tracking latest version
					pluginSettingContainer.addButton((btn: ButtonComponent) => {
						if (isSecretMissing) {
							// Token name configured but secret missing: make button red, disabled, and show informative tooltip
							btn.setIcon("sync").setTooltip(text.betaPluginList.secretMissingTooltip(secretName)).setWarning().setDisabled(true);
						} else {
							const canUpdate = isAllowedByPause(this.plugin, "plugin", p, "manual");
							btn
								.setIcon("sync")
								.setTooltip(canUpdate ? text.betaPluginList.checkAndUpdatePlugin : text.pauseUpdates.isPaused)
								.setDisabled(!canUpdate)
								.onClick(async () => {
									await this.plugin.betaPlugins.updatePlugin(p, false, true, false, bp?.tokenName || "");
								});
						}
					});
				}

				this.addPauseButton(pluginSettingContainer, "plugin", p, () => this.redisplay());

				// Container for the edit and removal buttons
				pluginSettingContainer
					.addButton((btn: ButtonComponent) => {
						btn.setIcon("edit").setTooltip(text.betaPluginList.changeVersionAndUpdateSettings);

						if (isSecretMissing) {
							btn.setWarning();
						}

						btn.onClick(() => {
							this.plugin.betaPlugins.displayAddNewPluginModal(
								true,
								true,
								p,
								bp?.version,
								bp?.tokenName || "", // Pass secret name, not token value
							);
							this.plugin.app.setting.updatePluginSection();
						});
					})
					.addButton((btn: ButtonComponent) => {
						btn
							.setIcon("cross")
							.setTooltip(text.betaPluginList.removeThisBetaPlugin)
							.setWarning()
							.onClick(() => {
								if (btn.buttonEl.textContent === "") {
									btn.setButtonText(text.betaPluginList.confirmRemoval);
								} else {
									const { buttonEl } = btn;
									const { parentElement } = buttonEl;
									if (parentElement?.parentElement) {
										parentElement.parentElement.remove();
										this.plugin.betaPlugins.deletePlugin(p);
									}
								}
							});
					});
			});
		}

		const themeContainers = new Map<string, { container: HTMLElement; themeName: string }>();
		const betaThemeGroup = new SettingGroup(containerEl).setHeading(text.betaThemeList.heading);

		betaThemeGroup.addSetting((setting) => {
			setting.addButton((cb: ButtonComponent) => {
				cb.setButtonText(text.betaThemeList.addBetaTheme)
					.setCta()
					.onClick(() => {
						this.plugin.app.setting.close();
						new AddNewTheme(this.plugin).open();
					});
			});
		});

		betaThemeGroup.addSearch((cb) => {
			cb.setPlaceholder(text.betaThemeList.filterPlaceholder);

			cb.onChange((value: string) => {
				const filterValue = value.toLowerCase().trim();
				themeContainers.forEach(({ container, themeName }) => {
					if (filterValue === "") {
						container.removeAttribute("hidden");
					} else {
						if (themeName.includes(filterValue)) {
							container.removeAttribute("hidden");
						} else {
							container.setAttribute("hidden", "true");
						}
					}
				});
			});
		});

		for (const bp of this.plugin.settings.themesList) {
			betaThemeGroup.addSetting((themeSettingContainer) => {
				themeSettingContainer
					.setName(createGitHubResourceLink(bp.repo))
					.setDesc((this.createReleaseAgeText(bp.minimumReleaseAgeDays) + this.createPausedText("theme", bp.repo)).trim());

				const containerElement = themeSettingContainer.settingEl;
				containerElement.addClass("brat-theme-item");
				themeContainers.set(bp.repo, {
					container: containerElement,
					themeName: bp.repo.toLowerCase(),
				});

				themeSettingContainer.addExtraButton((btn: ExtraButtonComponent) => {
					btn
						.setIcon("copy")
						.setTooltip(text.betaThemeList.copyThemeIdentifier)
						.onClick(async () => {
							await this.copyRepoIdentifier(bp.repo);
						});
				});

				this.addThemeReleaseAgeButton(themeSettingContainer, bp, () => this.redisplay());
				this.addPauseButton(themeSettingContainer, "theme", bp.repo, () => this.redisplay());

				themeSettingContainer.addButton((btn: ButtonComponent) => {
					btn
						.setIcon("cross")
						.setTooltip(text.betaThemeList.deleteThisBetaTheme)
						.onClick(() => {
							if (btn.buttonEl.textContent === "") btn.setButtonText(text.betaThemeList.confirmRemoval);
							else {
								const { buttonEl } = btn;
								const { parentElement } = buttonEl;
								if (parentElement?.parentElement) {
									parentElement.parentElement.remove();
									themeDelete(this.plugin, bp.repo);
								}
							}
						});
				});
			});
		}

		const snippetGroup = new SettingGroup(containerEl).setHeading(text.snippetList.heading);
		snippetGroup.addSetting((setting) => {
			setting.addButton((cb: ButtonComponent) => {
				cb.setButtonText(text.snippetList.add)
					.setCta()
					.onClick(() => {
						this.plugin.app.setting.close();
						new AddNewSnippet(this.plugin).open();
					});
			});
		});
		for (const snippet of this.plugin.settings.snippetsList) {
			snippetGroup.addSetting((setting) => {
				this.renderTrackedSnippetSetting(setting, snippet, () => setting.settingEl.remove());
			});
		}

		const monitoringGroup = new SettingGroup(containerEl).setHeading(text.monitoring.heading);

		monitoringGroup.addSetting((setting) => {
			setting
				.setName(text.monitoring.enableNotifications.name)
				.setDesc(text.monitoring.enableNotifications.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.notificationsEnabled);
					cb.onChange((value: boolean) => {
						this.plugin.settings.notificationsEnabled = value;
						void this.plugin.saveSettings();
					});
				});
		});

		monitoringGroup.addSetting((setting) => {
			setting
				.setName(text.monitoring.graduationNotifications.name)
				.setDesc(text.monitoring.graduationNotifications.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.notifyOnPluginGraduation);
					cb.onChange((value: boolean) => {
						this.plugin.settings.notifyOnPluginGraduation = value;
						void this.plugin.saveSettings();
					});
				});
		});

		monitoringGroup.addSetting((setting) => {
			setting
				.setName(text.monitoring.enableLogging.name)
				.setDesc(text.monitoring.enableLogging.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.loggingEnabled).onChange((value: boolean) => {
						this.plugin.settings.loggingEnabled = value;
						void this.plugin.saveSettings();
					});
				});
		});

		monitoringGroup.addSetting((setting) => {
			setting
				.setName(text.monitoring.bratLogFileLocation.name)
				.setDesc(text.monitoring.bratLogFileLocation.desc)
				.addSearch((cb) => {
					cb.setPlaceholder(text.monitoring.bratLogFileLocation.placeholder)
						.setValue(this.plugin.settings.loggingPath)
						.onChange((newFolder) => {
							this.plugin.settings.loggingPath = newFolder;
							void this.plugin.saveSettings();
						});
				});
		});

		monitoringGroup.addSetting((setting) => {
			setting
				.setName(text.monitoring.enableVerboseLogging.name)
				.setDesc(text.monitoring.enableVerboseLogging.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.loggingVerboseEnabled).onChange((value: boolean) => {
						this.plugin.settings.loggingVerboseEnabled = value;
						void this.plugin.saveSettings();
					});
				});
		});

		monitoringGroup.addSetting((setting) => {
			setting
				.setName(text.monitoring.debuggingMode.name)
				.setDesc(text.monitoring.debuggingMode.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.debuggingMode).onChange((value: boolean) => {
						this.plugin.settings.debuggingMode = value;
						void this.plugin.saveSettings();
					});
				});
		});

		// Personal access token setting
		const tokenSection = new SettingGroup(containerEl).setHeading(text.githubPersonalAccessToken.heading);

		let currentTokenValue = "";
		tokenSection.addSetting((tokenSetting) => {
			tokenSetting.setName(text.githubPersonalAccessToken.personalAccessToken.name).setDesc(
				createLink({
					prependText: text.githubPersonalAccessToken.personalAccessToken.desc.prependText,
					url: "https://github.com/settings/tokens/new?scopes=public_repo",
					text: text.githubPersonalAccessToken.personalAccessToken.desc.linkText,
					appendText: text.githubPersonalAccessToken.personalAccessToken.desc.appendText,
				}),
			);

			// Create SecretComponent - displays secret NAME selector
			this.accessTokenSetting = new SecretComponentClass(this.plugin.app, tokenSetting.controlEl);

			// Set the component to show the current secret name from settings
			this.accessTokenSetting.setValue(this.plugin.settings.globalTokenName || "").onChange((secretName: string | null) => {
				void (async () => {
					// secretName is the NAME of the secret, not the value (can be null when cleared)
					const normalizedName = secretName?.trim() || "";
					this.plugin.settings.globalTokenName = normalizedName;
					await this.plugin.saveSettings();

					// Get the actual token value for validation
					if (normalizedName) {
						currentTokenValue = this.plugin.app.secretStorage.getSecret(normalizedName) || "";
						await this.validateGlobalTokenAndUpdateButton(currentTokenValue);
					} else {
						currentTokenValue = "";
						await this.validateGlobalTokenAndUpdateButton("");
					}
				})();
			});

			// Get initial token value for validation
			if (this.plugin.settings.globalTokenName) {
				currentTokenValue = this.plugin.app.secretStorage.getSecret(this.plugin.settings.globalTokenName) || "";
			}

			tokenSetting
				.addExtraButton((cb: ExtraButtonComponent) => {
					cb.setIcon("cross")
						.setTooltip(text.githubPersonalAccessToken.clearPersonalAccessToken)
						.onClick(async () => {
							this.plugin.settings.globalTokenName = "";
							await this.plugin.saveSettings();
							this.accessTokenSetting?.setValue("");
							currentTokenValue = "";
							await this.validateGlobalTokenAndUpdateButton("");
						});
				})
				.addButton((btn: ButtonComponent) => {
					this.accessTokenButton = btn;

					btn
						.setButtonText(text.githubPersonalAccessToken.validate)
						.setCta()
						.onClick(async () => {
							if (currentTokenValue) {
								await this.validateGlobalTokenAndUpdateButton(currentTokenValue);
							}
						});
				})
				.then(() => {
					void this.validateGlobalTokenAndUpdateButton(currentTokenValue);
				});
		});
	}

	private createPluginPageDefinition(): SettingDefinitionPage<BratSettingsKey> {
		return {
			type: "page",
			name: getTranslations().settings.betaPluginList.heading,
			displayValue: () => String(this.plugin.settings.pluginList.length),
			status: () => (this.hasPluginWithMissingSecret() ? "warning" : null),
			items: [this.createPluginListDefinition()],
		};
	}

	private createThemePageDefinition(): SettingDefinitionPage<BratSettingsKey> {
		return {
			type: "page",
			name: getTranslations().settings.betaThemeList.heading,
			displayValue: () => String(this.plugin.settings.themesList.length),
			items: [this.createThemeListDefinition()],
		};
	}

	private hasPluginWithMissingSecret(): boolean {
		const { pluginList, pluginSubListFrozenVersion } = this.plugin.settings;
		return pluginSubListFrozenVersion.some(
			({ repo, tokenName }) => tokenName && pluginList.includes(repo) && !this.plugin.app.secretStorage.getSecret(tokenName),
		);
	}

	private createPluginListDefinition(): SettingDefinitionList<BratSettingsKey> {
		const text = getTranslations().settings;
		const frozenVersions = new Map(this.plugin.settings.pluginSubListFrozenVersion.map((f) => [f.repo, f]));

		return {
			type: "list",
			// The add row counts as an item, so leave the filter out while there is nothing to filter.
			search: this.plugin.settings.pluginList.length ? this.createListSearch(text.betaPluginList.filterPlaceholder) : undefined,
			items: [
				this.createAddRowDefinition(
					text.betaPluginList.addBetaPlugin,
					() => this.plugin.betaPlugins.displayAddNewPluginModal(true, false, "", "", "", () => this.update()),
					// The "edit/remove" guidance only makes sense when there is at least one plugin.
					() => (this.plugin.settings.pluginList.length ? this.createPluginListDescriptionFragment() : text.betaPluginList.emptyState),
				),
				...this.plugin.settings.pluginList.map((repository) => {
					const trackedPlugin = frozenVersions.get(repository);
					return {
						name: repository,
						desc: this.createTrackedPluginDescriptionText(repository, trackedPlugin),
						render: (setting: Setting) => {
							this.renderTrackedPluginSetting(setting, repository, trackedPlugin);
						},
					};
				}),
			],
		};
	}

	private createThemeListDefinition(): SettingDefinitionList<BratSettingsKey> {
		const text = getTranslations().settings;

		return {
			type: "list",
			search: this.plugin.settings.themesList.length ? this.createListSearch(text.betaThemeList.filterPlaceholder) : undefined,
			items: [
				this.createAddRowDefinition(
					text.betaThemeList.addBetaTheme,
					() => new AddNewTheme(this.plugin, true, () => this.update()).open(),
					() => (this.plugin.settings.themesList.length ? "" : text.betaThemeList.emptyState),
				),
				...this.plugin.settings.themesList.map((theme) => ({
					name: theme.repo,
					desc: (this.createReleaseAgeText(theme.minimumReleaseAgeDays) + this.createPausedText("theme", theme.repo)).trim(),
					render: (setting: Setting) => {
						this.renderTrackedThemeSetting(setting, theme);
					},
				})),
			],
		};
	}

	private createSnippetPageDefinition(): SettingDefinitionPage<BratSettingsKey> {
		return {
			type: "page",
			name: getTranslations().settings.snippetList.heading,
			displayValue: () => String(this.plugin.settings.snippetsList.length),
			items: [this.createSnippetListDefinition()],
		};
	}

	private createSnippetListDefinition(): SettingDefinitionList<BratSettingsKey> {
		const text = getTranslations().settings.snippetList;

		return {
			type: "list",
			search: this.plugin.settings.snippetsList.length ? this.createListSearch(text.filterPlaceholder) : undefined,
			items: [
				this.createAddRowDefinition(
					text.add,
					() => new AddNewSnippet(this.plugin, true, () => this.update()).open(),
					() => (this.plugin.settings.snippetsList.length ? "" : text.emptyState),
				),
				...this.plugin.settings.snippetsList.map((snippet) => ({
					name: getSnippetLabel(snippet),
					render: (setting: Setting) => {
						this.renderTrackedSnippetSetting(setting, snippet, () => this.update());
					},
				})),
			],
		};
	}

	/** First row of a list: a short description (or a note that the list is empty) and a labelled button to add to it. */
	private createAddRowDefinition(
		buttonText: string,
		onAdd: () => void,
		getDescription: () => string | DocumentFragment,
	): SettingGroupItem<BratSettingsKey> {
		return {
			name: "",
			searchable: false,
			render: (setting: Setting) => {
				setting.setDesc(getDescription()).addButton((btn: ButtonComponent) => {
					btn.setButtonText(buttonText).setCta().onClick(onAdd);
				});
			},
		};
	}

	private createPluginListDescriptionFragment(): DocumentFragment {
		const guideUrl =
			"https://github.com/TfTHacker/obsidian42-brat/blob/main/BRAT-DEVELOPER-GUIDE.md#managing-beta-plugin-and-theme-lists-in-settings";
		const text = getTranslations().settings.betaPluginList.description;
		// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks settings description rendering
		const fragment = document.createDocumentFragment();
		const line = fragment.createEl("div");
		line.createSpan({ text: text.editAndRemove });
		line.appendText(" ");
		line.createEl("a", {
			href: guideUrl,
			text: "Learn more",
		});
		return fragment;
	}

	/** Marks an item whose updates are paused. Empty for all others */
	private createPausedText(type: UpdatePause["type"], repo: string): string {
		return getUpdatePause(this.plugin, type, repo) ? getTranslations().settings.pauseUpdates.paused : "";
	}

	private addPauseButton(setting: Setting, type: UpdatePause["type"], repo: string, refresh: () => void): void {
		const text = getTranslations().settings.pauseUpdates;
		const isPaused = Boolean(getUpdatePause(this.plugin, type, repo));
		setting.addButton((btn: ButtonComponent) => {
			btn
				.setIcon(isPaused ? "play" : "pause")
				.setTooltip(isPaused ? text.changePause : text.pause)
				.onClick(() => {
					new PauseUpdatesModal(this.plugin, type, repo, refresh).open();
				});
		});
	}

	/** Redraws the settings on Obsidian versions without setting definitions, keeping the scroll position */
	private redisplay(): void {
		const { scrollTop } = this.containerEl;
		// eslint-disable-next-line @typescript-eslint/no-deprecated -- display() is the whole settings page on Obsidian before 1.13
		this.display();
		this.containerEl.scrollTop = scrollTop;
	}

	private createTrackedPluginDescriptionFragment(repository: string, trackedPlugin?: PluginVersion): DocumentFragment {
		const text = getTranslations().settings.betaPluginList;
		const secretName = trackedPlugin?.tokenName || "";
		const secretValue = secretName ? this.plugin.app.secretStorage.getSecret(secretName) : "";
		const isSecretMissing = Boolean(secretName && !secretValue);
		// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks settings description rendering
		const pluginDescription = document.createDocumentFragment();
		const trackedVersionText = trackedPlugin?.version ? text.trackedVersion(trackedPlugin.version, trackedPlugin.version !== "latest") : "";
		const incompatibleText = trackedPlugin?.isIncompatible ? text.incompatible : "";
		pluginDescription.createDiv({
			text: `${trackedVersionText}${this.createReleaseChannelText(trackedPlugin)}${this.createPluginReleaseAgeText(trackedPlugin)}${incompatibleText}${this.createPausedText("plugin", repository)}`,
		});
		if (isSecretMissing) {
			pluginDescription.createDiv({
				text: text.secretMissing(secretName),
				cls: "mod-warning",
				title: text.secretMissingTitle,
			});
		}
		return pluginDescription;
	}

	private renderReleaseAgeSetting(setting: Setting): void {
		addReleaseAgeInput(setting, this.plugin.settings.minimumReleaseAgeDays, "0", (days) => {
			this.plugin.settings.minimumReleaseAgeDays = days ?? 0;
			void this.plugin.saveSettings();
		});
	}

	/** Shows an item's own waiting period. Items that follow the global setting show nothing */
	private createReleaseAgeText(days?: number): string {
		return days === undefined ? "" : getTranslations().releaseAge.ownAge(days);
	}

	private createPluginReleaseAgeText(trackedPlugin?: PluginVersion): string {
		const tracksLatest = !trackedPlugin?.version || trackedPlugin.version === "latest";
		return tracksLatest ? this.createReleaseAgeText(trackedPlugin?.minimumReleaseAgeDays) : "";
	}

	private addThemeReleaseAgeButton(setting: Setting, theme: ThemeInforamtion, refresh: () => void): void {
		setting.addButton((btn: ButtonComponent) => {
			btn
				.setIcon("clock")
				.setTooltip(getTranslations().releaseAge.name)
				.onClick(() => {
					new ThemeReleaseAgeModal(this.plugin, theme, refresh).open();
				});
		});
	}

	/** Shows a plugin's own release type. Plugins that follow the global setting show nothing */
	private createReleaseChannelText(trackedPlugin?: PluginVersion): string {
		if (!trackedPlugin?.releaseChannel || (trackedPlugin.version && trackedPlugin.version !== "latest")) return "";
		const text = getTranslations().settings.betaPluginList;
		return { stable: text.stableOnly, beta: text.includesBeta, betaUntilStable: text.betaUntilStable }[trackedPlugin.releaseChannel];
	}

	private createTrackedPluginDescriptionText(repository: string, trackedPlugin?: PluginVersion): string {
		const text = getTranslations().settings.betaPluginList;
		const trackedVersionText = trackedPlugin?.version ? text.trackedVersion(trackedPlugin.version, trackedPlugin.version !== "latest") : "";
		const incompatibleText = trackedPlugin?.isIncompatible ? text.incompatible : "";
		const secretName = trackedPlugin?.tokenName || "";
		const secretValue = secretName ? this.plugin.app.secretStorage.getSecret(secretName) : "";
		const secretText = secretName && !secretValue ? text.secretMissing(secretName) : "";
		return `${trackedVersionText}${this.createReleaseChannelText(trackedPlugin)}${this.createPluginReleaseAgeText(trackedPlugin)}${incompatibleText}${this.createPausedText("plugin", repository)}${secretText}`.trim();
	}

	private renderTrackedPluginSetting(setting: Setting, repository: string, trackedPlugin?: PluginVersion): void {
		const text = getTranslations().settings.betaPluginList;
		const secretName = trackedPlugin?.tokenName || "";
		const secretValue = secretName ? this.plugin.app.secretStorage.getSecret(secretName) : "";
		const isSecretMissing = Boolean(secretName && !secretValue);

		setting.setName(createGitHubResourceLink(repository)).setDesc(this.createTrackedPluginDescriptionFragment(repository, trackedPlugin));
		setting.settingEl.addClass("brat-plugin-item");

		setting.addExtraButton((btn: ExtraButtonComponent) => {
			btn
				.setIcon("copy")
				.setTooltip(text.copyPluginIdentifier)
				.onClick(async () => {
					await this.copyRepoIdentifier(repository);
				});
		});

		if (!trackedPlugin?.version || trackedPlugin.version === "latest") {
			setting.addButton((btn: ButtonComponent) => {
				if (isSecretMissing) {
					btn.setIcon("sync").setTooltip(text.secretMissingTooltip(secretName)).setDestructive().setDisabled(true);
				} else {
					const canUpdate = isAllowedByPause(this.plugin, "plugin", repository, "manual");
					btn
						.setIcon("sync")
						.setTooltip(canUpdate ? text.checkAndUpdatePlugin : getTranslations().settings.pauseUpdates.isPaused)
						.setDisabled(!canUpdate)
						.onClick(async () => {
							await this.plugin.betaPlugins.updatePlugin(repository, false, true, false, trackedPlugin?.tokenName || "");
						});
				}
			});
		}

		this.addPauseButton(setting, "plugin", repository, () => this.update());

		setting.addButton((btn: ButtonComponent) => {
			btn.setIcon("edit").setTooltip(text.changeVersionAndUpdateSettings);

			if (isSecretMissing) {
				btn.setDestructive();
			}

			btn.onClick(() => {
				this.plugin.betaPlugins.displayAddNewPluginModal(
					true,
					true,
					repository,
					trackedPlugin?.version,
					trackedPlugin?.tokenName || "",
					() => this.update(),
				);
			});
		});

		setting.addButton((btn: ButtonComponent) => {
			btn
				.setIcon("cross")
				.setTooltip(text.removeThisBetaPlugin)
				.setDestructive()
				.onClick(() => {
					if (btn.buttonEl.textContent === "") {
						btn.setButtonText(text.confirmRemoval);
					} else {
						this.plugin.betaPlugins.deletePlugin(repository);
						this.update();
					}
				});
		});
	}

	private renderTrackedThemeSetting(setting: Setting, theme: ThemeInforamtion): void {
		const text = getTranslations().settings.betaThemeList;
		setting.setName(createGitHubResourceLink(theme.repo)).setDesc((this.createReleaseAgeText(theme.minimumReleaseAgeDays) + this.createPausedText("theme", theme.repo)).trim());
		setting.settingEl.addClass("brat-theme-item");
		setting.addExtraButton((btn: ExtraButtonComponent) => {
			btn
				.setIcon("copy")
				.setTooltip(text.copyThemeIdentifier)
				.onClick(async () => {
					await this.copyRepoIdentifier(theme.repo);
				});
		});

		this.addThemeReleaseAgeButton(setting, theme, () => this.update());
		this.addPauseButton(setting, "theme", theme.repo, () => this.update());

		setting.addButton((btn: ButtonComponent) => {
			btn
				.setIcon("cross")
				.setTooltip(text.deleteThisBetaTheme)
				.setDestructive()
				.onClick(() => {
					if (btn.buttonEl.textContent === "") {
						btn.setButtonText(text.confirmRemoval);
					} else {
						themeDelete(this.plugin, theme.repo);
						this.update();
					}
				});
		});
	}

	private renderTrackedSnippetSetting(setting: Setting, snippet: SnippetInformation, onRemoved: () => void): void {
		const text = getTranslations().settings.snippetList;
		setting.setName(createLink({ url: getSnippetUrl(snippet), text: getSnippetLabel(snippet) }));
		setting.settingEl.addClass("brat-snippet-item");
		setting.addButton((btn: ButtonComponent) => {
			let isConfirming = false;
			btn
				.setIcon("cross")
				.setTooltip(text.remove)
				.setDestructive()
				.onClick(async () => {
					if (!isConfirming) {
						isConfirming = true;
						btn.setButtonText(text.confirmRemoval);
						return;
					}
					await snippetDelete(this.plugin, snippet);
					onRemoved();
				});
		});
	}

	private renderPersonalAccessTokenSetting(setting: Setting): () => void {
		const text = getTranslations().settings.githubPersonalAccessToken;
		let currentTokenValue = "";

		this.accessTokenSetting = new SecretComponentClass(this.plugin.app, setting.controlEl);

		this.accessTokenSetting.setValue(this.plugin.settings.globalTokenName || "").onChange((secretName: string | null) => {
			void (async () => {
				const normalizedName = secretName?.trim() || "";
				this.plugin.settings.globalTokenName = normalizedName;
				await this.plugin.saveSettings();

				if (normalizedName) {
					currentTokenValue = this.plugin.app.secretStorage.getSecret(normalizedName) || "";
					await this.validateGlobalTokenAndUpdateButton(currentTokenValue);
				} else {
					currentTokenValue = "";
					await this.validateGlobalTokenAndUpdateButton("");
				}
			})();
		});

		if (this.plugin.settings.globalTokenName) {
			currentTokenValue = this.plugin.app.secretStorage.getSecret(this.plugin.settings.globalTokenName) || "";
		}

		setting
			.addExtraButton((cb: ExtraButtonComponent) => {
				cb.setIcon("cross")
					.setTooltip(text.clearPersonalAccessToken)
					.onClick(async () => {
						this.plugin.settings.globalTokenName = "";
						await this.plugin.saveSettings();
						this.accessTokenSetting?.setValue("");
						currentTokenValue = "";
						await this.validateGlobalTokenAndUpdateButton("");
					});
			})
			.addButton((btn: ButtonComponent) => {
				this.accessTokenButton = btn;
				btn
					.setButtonText(text.validate)
					.setCta()
					.onClick(async () => {
						if (currentTokenValue) {
							await this.validateGlobalTokenAndUpdateButton(currentTokenValue);
						}
					});
			})
			.then(() => {
				void this.validateGlobalTokenAndUpdateButton(currentTokenValue);
			});

		return () => {
			this.accessTokenSetting = null;
			this.accessTokenButton = null;
		};
	}

	private createListSearch(placeholder: string): SettingDefinitionGroup<BratSettingsKey>["search"] {
		return {
			placeholder,
			match: (def: SettingDefinition, query: string) => {
				const normalizedQuery = query.toLowerCase().trim();
				if (normalizedQuery === "") {
					return true;
				}

				const descriptionText = typeof def.desc === "string" ? def.desc : def.desc?.textContent || "";
				const searchText = [def.name, descriptionText, ...(def.aliases || [])].join(" ").toLowerCase();
				return searchText.includes(normalizedQuery);
			},
		};
	}

	private async validateGlobalTokenAndUpdateButton(token: string): Promise<boolean> {
		if (!this.accessTokenButton) {
			return false;
		}

		const text = getTranslations();
		const validateButton = this.accessTokenButton;
		validateButton.buttonEl.removeClass("mod-warning");
		validateButton.setTooltip("");

		if (!token) {
			validateButton.setButtonText(text.settings.githubPersonalAccessToken.validate);
			validateButton.setDisabled(true);
			return false;
		}

		try {
			const tokenInfo = await validateGitHubToken(token);
			if (tokenInfo.validToken) {
				validateButton.setButtonText(text.addBetaPluginModal.buttons.valid).setCta();
				validateButton.setDisabled(true);
				validateButton.setTooltip(this.buildTokenValidationTooltip(tokenInfo));
				return true;
			}

			validateButton.setButtonText(text.addBetaPluginModal.buttons.invalid);
			validateButton.buttonEl.addClass("mod-warning");
			validateButton.setDisabled(false);
			validateButton.setTooltip(tokenInfo.error.message);
			return false;
		} catch (error) {
			console.error("Token validation error:", error);
			validateButton.setButtonText(text.addBetaPluginModal.buttons.invalid);
			validateButton.buttonEl.addClass("mod-warning");
			validateButton.setDisabled(false);
			validateButton.setTooltip("Failed to validate token");
			return false;
		}
	}

	private buildTokenValidationTooltip(tokenInfo: GitHubTokenInfo): string {
		const tooltipLines: string[] = [];

		if (tokenInfo.currentScopes?.length) {
			tooltipLines.push(`Scopes: ${tokenInfo.currentScopes.join(", ")}`);
		}

		if (tokenInfo.rateLimit) {
			tooltipLines.push(`Rate Limit: ${tokenInfo.rateLimit.remaining}/${tokenInfo.rateLimit.limit}`);
		}

		return tooltipLines.join("\n");
	}
}
