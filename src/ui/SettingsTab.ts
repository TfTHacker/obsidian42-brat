import type {
	App,
	ButtonComponent,
	ExtraButtonComponent,
	SecretComponent,
	SettingDefinition,
	SettingDefinitionGroup,
	SettingDefinitionItem,
	SettingDefinitionList,
	SettingGroupItem,
	ToggleComponent,
} from "obsidian";
import { PluginSettingTab, requireApiVersion, SecretComponent as SecretComponentClass, Setting, SettingGroup } from "obsidian";
import { type GitHubTokenInfo, validateGitHubToken } from "../features/githubUtils";
import { themeDelete } from "../features/themes";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";
import type { Settings as BratPluginSettings, PluginVersion, ThemeInforamtion } from "../settings";
import { toastMessage } from "../utils/notifications";
import { createGitHubResourceLink, createLink } from "../utils/utils";
import AddNewTheme from "./AddNewTheme";

type BratSettingsKey = Extract<keyof BratPluginSettings, string>;

/** Longer lists are folded: they show the first rows and a button for the rest. */
const FOLDED_LIST_ROWS = 5;
const FOLD_LISTS_LONGER_THAN = 7;

type FoldableList = "plugins" | "themes";

export class BratSettingsTab extends PluginSettingTab {
	plugin: BratPlugin;
	accessTokenSetting: SecretComponent | null = null;
	accessTokenButton: ButtonComponent | null = null;
	private readonly unfoldedLists = new Set<FoldableList>();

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
			{
				name: "",
				searchable: false,
				render: (setting: Setting) => this.renderSectionLinks(setting),
			},
			this.createPluginListDefinition(),
			this.createThemeListDefinition(),
			{
				type: "group",
				heading: text.general.heading,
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
						name: text.general.allowIncompatiblePlugins.name,
						desc: text.general.allowIncompatiblePlugins.desc,
						control: { type: "toggle", key: "allowIncompatiblePlugins" },
					},
				],
			},
			{
				type: "group",
				heading: text.monitoring.heading,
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
				type: "group",
				heading: text.githubPersonalAccessToken.heading,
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

		this.renderSectionLinks(new Setting(containerEl));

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

		for (const [index, p] of this.plugin.settings.pluginList.entries()) {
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
					text: `${trackedVersionText}${incompatibleText}`,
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
				this.markFoldableRow(pluginSettingContainer, index, this.plugin.settings.pluginList.length, isSecretMissing);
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
							btn
								.setIcon("sync")
								.setTooltip(text.betaPluginList.checkAndUpdatePlugin)
								.onClick(async () => {
									await this.plugin.betaPlugins.updatePlugin(p, false, true, false, bp?.tokenName || "");
								});
						}
					});
				}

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
										this.unfoldForRemoval(containerElement.parentElement);
										parentElement.parentElement.remove();
										this.plugin.betaPlugins.deletePlugin(p);
									}
								}
							});
					});
			});
		}

		const pluginCount = this.plugin.settings.pluginList.length;
		if (pluginCount > FOLD_LISTS_LONGER_THAN) {
			betaPluginGroup.addSetting((setting) => void this.renderFoldToggle(setting, "plugins", pluginCount));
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

		for (const [index, bp] of this.plugin.settings.themesList.entries()) {
			betaThemeGroup.addSetting((themeSettingContainer) => {
				themeSettingContainer.setName(createGitHubResourceLink(bp.repo));

				const containerElement = themeSettingContainer.settingEl;
				containerElement.addClass("brat-theme-item");
				this.markFoldableRow(themeSettingContainer, index, this.plugin.settings.themesList.length);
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
									this.unfoldForRemoval(containerElement.parentElement);
									parentElement.parentElement.remove();
									themeDelete(this.plugin, bp.repo);
								}
							}
						});
				});
			});
		}

		const themeCount = this.plugin.settings.themesList.length;
		if (themeCount > FOLD_LISTS_LONGER_THAN) {
			betaThemeGroup.addSetting((setting) => void this.renderFoldToggle(setting, "themes", themeCount));
		}

		const generalGroup = new SettingGroup(containerEl).setHeading(text.general.heading);

		generalGroup.addSetting((setting) => {
			setting
				.setName(text.general.autoEnablePluginsAfterInstallation.name)
				.setDesc(text.general.autoEnablePluginsAfterInstallation.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.enableAfterInstall).onChange(async (value: boolean) => {
						this.plugin.settings.enableAfterInstall = value;
						await this.plugin.saveSettings();
					});
				});
		});

		generalGroup.addSetting((setting) => {
			setting
				.setName(text.general.autoUpdatePluginsAtStartup.name)
				.setDesc(text.general.autoUpdatePluginsAtStartup.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.updateAtStartup).onChange(async (value: boolean) => {
						this.plugin.settings.updateAtStartup = value;
						await this.plugin.saveSettings();
					});
				});
		});

		generalGroup.addSetting((setting) => {
			setting
				.setName(text.general.autoUpdateThemesAtStartup.name)
				.setDesc(text.general.autoUpdateThemesAtStartup.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.updateThemesAtStartup).onChange(async (value: boolean) => {
						this.plugin.settings.updateThemesAtStartup = value;
						await this.plugin.saveSettings();
					});
				});
		});

		generalGroup.addSetting((setting) => {
			setting
				.setName(text.general.preferStableThemeCss.name)
				.setDesc(text.general.preferStableThemeCss.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.preferStableThemeCss).onChange(async (value: boolean) => {
						this.plugin.settings.preferStableThemeCss = value;
						await this.plugin.saveSettings();
					});
				});
		});

		generalGroup.addSetting((setting) => {
			setting
				.setName(text.general.selectLatestPluginVersionByDefault.name)
				.setDesc(text.general.selectLatestPluginVersionByDefault.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.selectLatestPluginVersionByDefault).onChange(async (value: boolean) => {
						this.plugin.settings.selectLatestPluginVersionByDefault = value;
						await this.plugin.saveSettings();
					});
				});
		});

		generalGroup.addSetting((setting) => {
			setting
				.setName(text.general.allowIncompatiblePlugins.name)
				.setDesc(text.general.allowIncompatiblePlugins.desc)
				.addToggle((cb: ToggleComponent) => {
					cb.setValue(this.plugin.settings.allowIncompatiblePlugins).onChange(async (value: boolean) => {
						this.plugin.settings.allowIncompatiblePlugins = value;
						await this.plugin.saveSettings();
					});
				});
		});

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

	private createPluginListDefinition(): SettingDefinitionList<BratSettingsKey> {
		const text = getTranslations().settings;
		const frozenVersions = new Map(this.plugin.settings.pluginSubListFrozenVersion.map((f) => [f.repo, f]));

		return {
			type: "list",
			heading: text.betaPluginList.heading,
			// The add row counts as an item, so leave the filter out while there is nothing to filter.
			search: this.plugin.settings.pluginList.length ? this.createListSearch(text.betaPluginList.filterPlaceholder) : undefined,
			items: [
				this.createAddRowDefinition(
					text.betaPluginList.addBetaPlugin,
					() => this.plugin.betaPlugins.displayAddNewPluginModal(true, false, "", "", "", () => this.update()),
					// The "edit/remove" guidance only makes sense when there is at least one plugin.
					() => (this.plugin.settings.pluginList.length ? this.createPluginListDescriptionFragment() : text.betaPluginList.emptyState),
				),
				...this.plugin.settings.pluginList.map((repository, index, all) => {
					const trackedPlugin = frozenVersions.get(repository);
					return {
						name: repository,
						desc: this.createTrackedPluginDescriptionText(trackedPlugin),
						render: (setting: Setting) => {
							this.renderTrackedPluginSetting(setting, repository, trackedPlugin);
							// A plugin that cannot update because of its token stays in view.
							this.markFoldableRow(setting, index, all.length, this.isSecretMissing(trackedPlugin));
						},
					};
				}),
				...this.createFoldToggleDefinitions("plugins", this.plugin.settings.pluginList.length),
			],
		};
	}

	private createThemeListDefinition(): SettingDefinitionList<BratSettingsKey> {
		const text = getTranslations().settings;

		return {
			type: "list",
			heading: text.betaThemeList.heading,
			// The add row counts as an item, so leave the filter out while there is nothing to filter.
			search: this.plugin.settings.themesList.length ? this.createListSearch(text.betaThemeList.filterPlaceholder) : undefined,
			items: [
				this.createAddRowDefinition(
					text.betaThemeList.addBetaTheme,
					() => {
						this.plugin.app.setting.close();
						new AddNewTheme(this.plugin, true, () => this.update()).open();
					},
					() => (this.plugin.settings.themesList.length ? "" : text.betaThemeList.emptyState),
				),
				...this.plugin.settings.themesList.map((theme, index, all) => ({
					name: theme.repo,
					render: (setting: Setting) => {
						this.renderTrackedThemeSetting(setting, theme);
						this.markFoldableRow(setting, index, all.length);
					},
				})),
				...this.createFoldToggleDefinitions("themes", this.plugin.settings.themesList.length),
			],
		};
	}

	/** A row of buttons that scroll to the sections of this tab. */
	private renderSectionLinks(setting: Setting): void {
		const text = getTranslations().settings;
		const headings = [
			text.betaPluginList.heading,
			text.betaThemeList.heading,
			text.general.heading,
			text.monitoring.heading,
			text.githubPersonalAccessToken.heading,
		];

		setting.setClass("brat-section-links");
		for (const heading of headings) {
			setting.addButton((btn: ButtonComponent) => {
				btn.setButtonText(heading).onClick(() => {
					const headingEls = Array.from(this.containerEl.querySelectorAll<HTMLElement>(".setting-item-heading"));
					const target = headingEls.find((el) => el.textContent?.trim() === heading);
					// On phones the title bar covers the top of the tab; the tab's own padding is the space it needs.
					target?.setCssStyles({ scrollMarginTop: getComputedStyle(this.containerEl).paddingTop });
					target?.scrollIntoView({ block: "start" });
				});
			});
		}
	}

	/** Marks a row that is hidden while its list is folded. Rows are reused, so the class is also taken off again. */
	private markFoldableRow(setting: Setting, index: number, listLength: number, alwaysShow = false): void {
		const isFoldable = listLength > FOLD_LISTS_LONGER_THAN && index >= FOLDED_LIST_ROWS && !alwaysShow;
		setting.settingEl.toggleClass("brat-foldable-row", isFoldable);
	}

	/** Last row of a long list: a button that shows all rows, or folds the list again. */
	private renderFoldToggle(setting: Setting, list: FoldableList, listLength: number): () => void {
		const text = getTranslations().settings.longLists;
		const listEl = setting.settingEl.parentElement;
		setting.setClass("brat-fold-toggle");
		setting.addButton((btn: ButtonComponent) => {
			const refresh = () => {
				const isUnfolded = this.unfoldedLists.has(list);
				listEl?.toggleClass("brat-folded-list", !isUnfolded);
				btn.setButtonText(isUnfolded ? text.showFewer : text.showAll(listLength));
			};
			btn.onClick(() => {
				if (!this.unfoldedLists.delete(list)) this.unfoldedLists.add(list);
				refresh();
				setting.settingEl.scrollIntoView({ block: "nearest" });
			});
			refresh();
		});

		// Obsidian's settings search flashes the row it jumps to. A folded row has to be unfolded first to be seen.
		const observer = new MutationObserver(() => {
			const row = listEl?.querySelector(".brat-foldable-row.is-flashing");
			if (!row || this.unfoldedLists.has(list)) return;
			setting.settingEl.querySelector("button")?.click();
			row.scrollIntoView({ block: "center" });
		});
		if (listEl) observer.observe(listEl, { subtree: true, attributeFilter: ["class"] });
		return () => observer.disconnect();
	}

	/** display() does not redraw after a removal, so show the whole list instead of a fold with an outdated count. */
	private unfoldForRemoval(listEl: HTMLElement | null): void {
		listEl?.removeClass("brat-folded-list");
		listEl?.querySelector(".brat-fold-toggle")?.remove();
	}

	private createFoldToggleDefinitions(list: FoldableList, listLength: number): SettingGroupItem<BratSettingsKey>[] {
		if (listLength <= FOLD_LISTS_LONGER_THAN) return [];
		return [
			{
				name: "",
				searchable: false,
				render: (setting: Setting) => this.renderFoldToggle(setting, list, listLength),
			},
		];
	}

	private isSecretMissing(trackedPlugin?: PluginVersion): boolean {
		return Boolean(trackedPlugin?.tokenName && !this.plugin.app.secretStorage.getSecret(trackedPlugin.tokenName));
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

	private createTrackedPluginDescriptionFragment(trackedPlugin?: PluginVersion): DocumentFragment {
		const text = getTranslations().settings.betaPluginList;
		const secretName = trackedPlugin?.tokenName || "";
		const secretValue = secretName ? this.plugin.app.secretStorage.getSecret(secretName) : "";
		const isSecretMissing = Boolean(secretName && !secretValue);
		// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks settings description rendering
		const pluginDescription = document.createDocumentFragment();
		const trackedVersionText = trackedPlugin?.version ? text.trackedVersion(trackedPlugin.version, trackedPlugin.version !== "latest") : "";
		const incompatibleText = trackedPlugin?.isIncompatible ? text.incompatible : "";
		pluginDescription.createDiv({
			text: `${trackedVersionText}${incompatibleText}`,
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

	private createTrackedPluginDescriptionText(trackedPlugin?: PluginVersion): string {
		const text = getTranslations().settings.betaPluginList;
		const trackedVersionText = trackedPlugin?.version ? text.trackedVersion(trackedPlugin.version, trackedPlugin.version !== "latest") : "";
		const incompatibleText = trackedPlugin?.isIncompatible ? text.incompatible : "";
		const secretName = trackedPlugin?.tokenName || "";
		const secretValue = secretName ? this.plugin.app.secretStorage.getSecret(secretName) : "";
		const secretText = secretName && !secretValue ? text.secretMissing(secretName) : "";
		return `${trackedVersionText}${incompatibleText}${secretText}`.trim();
	}

	private renderTrackedPluginSetting(setting: Setting, repository: string, trackedPlugin?: PluginVersion): void {
		const text = getTranslations().settings.betaPluginList;
		const secretName = trackedPlugin?.tokenName || "";
		const secretValue = secretName ? this.plugin.app.secretStorage.getSecret(secretName) : "";
		const isSecretMissing = Boolean(secretName && !secretValue);

		setting.setName(createGitHubResourceLink(repository)).setDesc(this.createTrackedPluginDescriptionFragment(trackedPlugin));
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
					btn.setIcon("sync").setTooltip(text.secretMissingTooltip(secretName)).setWarning().setDisabled(true);
				} else {
					btn
						.setIcon("sync")
						.setTooltip(text.checkAndUpdatePlugin)
						.onClick(async () => {
							await this.plugin.betaPlugins.updatePlugin(repository, false, true, false, trackedPlugin?.tokenName || "");
						});
				}
			});
		}

		setting.addButton((btn: ButtonComponent) => {
			btn.setIcon("edit").setTooltip(text.changeVersionAndUpdateSettings);

			if (isSecretMissing) {
				btn.setWarning();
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
				.setWarning()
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
		setting.setName(createGitHubResourceLink(theme.repo));
		setting.settingEl.addClass("brat-theme-item");
		setting.addExtraButton((btn: ExtraButtonComponent) => {
			btn
				.setIcon("copy")
				.setTooltip(text.copyThemeIdentifier)
				.onClick(async () => {
					await this.copyRepoIdentifier(theme.repo);
				});
		});

		setting.addButton((btn: ButtonComponent) => {
			btn
				.setIcon("cross")
				.setTooltip(text.deleteThisBetaTheme)
				.setWarning()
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

	private createListSearch(placeholder: string): SettingDefinitionGroup<BratSettingsKey>["search"] | undefined {
		if (!requireApiVersion("1.13.1")) {
			return undefined;
		}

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
