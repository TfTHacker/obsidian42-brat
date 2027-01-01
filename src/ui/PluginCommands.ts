import type {} from "@obsidian-typings/obsidian-public-1.13.4";
import type { SettingTab } from "obsidian";
import { requireApiVersion } from "obsidian";
import type { GraduatedPlugin } from "../features/BetaPlugins";
import type { CommunityPlugin, CommunityTheme } from "../features/githubUtils";
import { grabCommmunityPluginList, grabCommmunityThemesList } from "../features/githubUtils";
import { snippetsCheckAndUpdate } from "../features/snippets";
import { themesCheckAndUpdates } from "../features/themes";
import { isAllowedByPause } from "../features/updatePause";
import type BratPlugin from "../main";
import { toastMessage } from "../utils/notifications";
import AddNewSnippet from "./AddNewSnippet";
import AddNewTheme from "./AddNewTheme";
import type { SuggesterItem } from "./GenericFuzzySuggester";
import { GenericFuzzySuggester } from "./GenericFuzzySuggester";

export default class PluginCommands {
	plugin: BratPlugin;
	bratCommands = [
		{
			id: "AddBetaPlugin",
			icon: "BratIcon",
			name: "Plugins: Add a beta plugin for testing (with or without version)",
			showInRibbon: true,
			callback: () => {
				this.plugin.betaPlugins.displayAddNewPluginModal(false, true, "", "", "", () => this.plugin.settingsTab.update());
			},
		},
		{
			id: "checkForUpdatesAndUpdate",
			icon: "BratIcon",
			name: "Plugins: Check for updates to all beta plugins and UPDATE",
			showInRibbon: true,
			callback: async () => {
				await this.plugin.betaPlugins.checkForPluginUpdatesAndInstallUpdates(true, false);
			},
		},
		{
			id: "checkForUpdatesAndDontUpdate",
			icon: "BratIcon",
			name: "Plugins: Only check for updates to beta plugins, but don't Update",
			showInRibbon: true,
			callback: async () => {
				await this.plugin.betaPlugins.checkForPluginUpdatesAndInstallUpdates(true, true);
			},
		},
		{
			id: "updateOnePlugin",
			icon: "BratIcon",
			name: "Plugins: Choose a single plugin version to update",
			showInRibbon: true,
			callback: () => {
				const frozenVersions = new Map(
					this.plugin.settings.pluginSubListFrozenVersion.map((f) => [
						f.repo,
						{
							version: f.version,
							tokenName: f.tokenName,
						},
					]),
				);
				const pluginList: SuggesterItem[] = Object.values(this.plugin.settings.pluginList)
					.filter((repo) => {
						const frozen = frozenVersions.get(repo);
						return !frozen?.version || frozen.version === "latest";
					})
					.filter((repo) => isAllowedByPause(this.plugin, "plugin", repo, "manual"))
					.map((repo) => {
						return {
							display: repo,
							info: repo,
						};
					});
				const gfs = new GenericFuzzySuggester(this.plugin);
				gfs.setSuggesterData(pluginList);
				gfs.display((results) => {
					const msg = `Checking for updates for ${results.info as string}`;
					const frozen = frozenVersions.get(results.info as string);
					void this.plugin.log(msg, true);
					toastMessage(this.plugin, `\n${msg}`, 3);
					void this.plugin.betaPlugins.updatePlugin(results.info as string, false, true, false, frozen?.tokenName);
				});
			},
		},
		{
			id: "reinstallOnePlugin",
			icon: "BratIcon",
			name: "Plugins: Choose a single plugin to reinstall",
			showInRibbon: true,
			callback: () => {
				// Only exclude plugins pinned to a specific frozen version. Plugins tracking
				// "latest" are also stored in pluginSubListFrozenVersion, so excluding the whole
				// list (as before) left this reinstall picker empty for every plugin.
				const frozenVersionRepos = new Set(
					this.plugin.settings.pluginSubListFrozenVersion.filter((f) => f.version && f.version !== "latest").map((f) => f.repo),
				);
				const pluginList: SuggesterItem[] = Object.values(this.plugin.settings.pluginList)
					.filter((f) => !frozenVersionRepos.has(f) && isAllowedByPause(this.plugin, "plugin", f, "manual"))
					.map((m) => {
						return { display: m, info: m };
					});
				const gfs = new GenericFuzzySuggester(this.plugin);
				gfs.setSuggesterData(pluginList);
				gfs.display((results) => {
					const repo = results.info as string;
					const frozen = this.plugin.settings.pluginSubListFrozenVersion.find((f) => f.repo === repo);
					const msg = `Reinstalling ${repo}`;
					toastMessage(this.plugin, `\n${msg}`, 3);
					void this.plugin.log(msg, true);
					void this.plugin.betaPlugins.updatePlugin(repo, false, false, true, frozen?.tokenName);
				});
			},
		},
		{
			id: "restartPlugin",
			icon: "BratIcon",
			name: "Plugins: Restart a plugin that is already installed",
			showInRibbon: true,
			callback: () => {
				const pluginList: SuggesterItem[] = Object.values(this.plugin.app.plugins.manifests).map((m) => {
					return { display: m.id, info: m.id };
				});
				const gfs = new GenericFuzzySuggester(this.plugin);
				gfs.setSuggesterData(pluginList);
				gfs.display((results) => {
					toastMessage(this.plugin, `${results.info as string}\nPlugin reloading .....`, 5);
					void this.plugin.betaPlugins.reloadPlugin(results.info as string);
				});
			},
		},
		{
			id: "disablePlugin",
			icon: "BratIcon",
			name: "Plugins: Disable a plugin - toggle it off",
			showInRibbon: true,
			callback: () => {
				const pluginList = this.plugin.betaPlugins.getEnabledDisabledPlugins(true).map((manifest) => {
					return {
						display: `${manifest.name} (${manifest.id})`,
						info: manifest.id,
					};
				});
				const gfs = new GenericFuzzySuggester(this.plugin);
				gfs.setSuggesterData(pluginList);
				gfs.display((results) => {
					void this.plugin.log(`${results.display} plugin disabled`, false);
					if (this.plugin.settings.debuggingMode) console.debug(results.info);
					void this.plugin.app.plugins.disablePluginAndSave(results.info as string);
				});
			},
		},
		{
			id: "enablePlugin",
			icon: "BratIcon",
			name: "Plugins: Enable a plugin - toggle it on",
			showInRibbon: true,
			callback: () => {
				const pluginList = this.plugin.betaPlugins.getEnabledDisabledPlugins(false).map((manifest) => {
					return {
						display: `${manifest.name} (${manifest.id})`,
						info: manifest.id,
					};
				});
				const gfs = new GenericFuzzySuggester(this.plugin);
				gfs.setSuggesterData(pluginList);
				gfs.display((results) => {
					void this.plugin.log(`${results.display} plugin enabled`, false);
					void this.plugin.app.plugins.enablePluginAndSave(results.info as string);
				});
			},
		},
		{
			id: "openGitHubZRepository",
			icon: "BratIcon",
			name: "Plugins: Open the GitHub repository for a plugin",
			showInRibbon: true,
			callback: async () => {
				const communityPlugins = await grabCommmunityPluginList(this.plugin.settings.debuggingMode);
				if (communityPlugins) {
					const communityPluginList: SuggesterItem[] = Object.values(communityPlugins).map((p: CommunityPlugin) => {
						return { display: `Plugin: ${p.name}  (${p.repo})`, info: p.repo };
					});
					const bratList: SuggesterItem[] = Object.values(this.plugin.settings.pluginList).map((p) => {
						return { display: `BRAT: ${p}`, info: p };
					});
					for (const si of communityPluginList) {
						bratList.push(si);
					}
					const gfs = new GenericFuzzySuggester(this.plugin);
					gfs.setSuggesterData(bratList);
					gfs.display((results) => {
						if (results.info) window.open(`https://github.com/${results.info as string}`);
					});
				}
			},
		},
		{
			id: "openCommunityPagePlugin",
			icon: "BratIcon",
			name: "Plugins: Open the community page for a plugin",
			showInRibbon: true,
			callback: async () => {
				const communityPlugins = await grabCommmunityPluginList(this.plugin.settings.debuggingMode);
				if (!communityPlugins) {
					toastMessage(this.plugin, "Could not load the Obsidian community plugin list.", 5);
					return;
				}

				const pluginByRepo = new Map(communityPlugins.map((plugin) => [plugin.repo, plugin]));
				const seenPluginIds = new Set<string>();

				const prioritizedBratPlugins: SuggesterItem[] = this.plugin.settings.pluginList
					.map((repo) => pluginByRepo.get(repo))
					.filter((plugin): plugin is CommunityPlugin => Boolean(plugin))
					.map((plugin) => {
						seenPluginIds.add(plugin.id);
						return {
							display: `BRAT: ${plugin.name} (${plugin.id})`,
							info: plugin.id,
						};
					});

				const communityPluginList: SuggesterItem[] = communityPlugins
					.filter((plugin) => !seenPluginIds.has(plugin.id))
					.map((plugin) => {
						return {
							display: `Plugin: ${plugin.name} (${plugin.id})`,
							info: plugin.id,
						};
					});

				const gfs = new GenericFuzzySuggester(this.plugin);
				gfs.setSuggesterData([...prioritizedBratPlugins, ...communityPluginList]);
				gfs.display((results) => {
					if (results.info) {
						window.open(`https://obsidian.md/plugins?id=${encodeURIComponent(results.info as string)}`);
					}
				});
			},
		},
		{
			id: "openGitHubRepoTheme",
			icon: "BratIcon",
			name: "Themes: Open the GitHub repository for a theme (appearance)",
			showInRibbon: true,
			callback: async () => {
				const communityTheme = await grabCommmunityThemesList(this.plugin.settings.debuggingMode);
				if (communityTheme) {
					const communityThemeList: SuggesterItem[] = Object.values(communityTheme).map((p: CommunityTheme) => {
						return { display: `Theme: ${p.name}  (${p.repo})`, info: p.repo };
					});
					const gfs = new GenericFuzzySuggester(this.plugin);
					gfs.setSuggesterData(communityThemeList);
					gfs.display((results) => {
						if (results.info) window.open(`https://github.com/${results.info as string}`);
					});
				}
			},
		},
		{
			id: "opentPluginSettings",
			icon: "BratIcon",
			name: "Plugins: Open Plugin Settings Tab",
			showInRibbon: true,
			callback: () => {
				const settings = this.plugin.app.setting;
				const listOfPluginSettingsTabs: SuggesterItem[] = Object.values(settings.pluginTabs).map((t) => {
					return { display: `Plugin: ${t.name}`, info: t.id };
				});
				const gfs = new GenericFuzzySuggester(this.plugin);
				const listOfCoreSettingsTabs: SuggesterItem[] = Object.values(settings.settingTabs).map((t) => {
					return { display: `Core: ${t.name}`, info: t.id };
				});
				for (const si of listOfPluginSettingsTabs) {
					listOfCoreSettingsTabs.push(si);
				}
				gfs.setSuggesterData(listOfCoreSettingsTabs);
				gfs.display((results) => {
					settings.open();
					settings.openTabById(results.info as string);
				});
			},
		},
		{
			id: "GrabBetaTheme",
			icon: "BratIcon",
			name: "Themes: Grab a beta theme for testing from a Github repository",
			showInRibbon: true,
			callback: () => {
				new AddNewTheme(this.plugin, false, () => this.plugin.settingsTab.update()).open();
			},
		},
		{
			id: "updateBetaThemes",
			icon: "BratIcon",
			name: "Themes: Update beta themes",
			showInRibbon: true,
			callback: async () => {
				await themesCheckAndUpdates(this.plugin, true);
			},
		},
		{
			id: "addSnippet",
			icon: "BratIcon",
			name: "Snippets: Add a CSS snippet from a GitHub repository",
			showInRibbon: true,
			callback: () => {
				new AddNewSnippet(this.plugin, false, () => {
					// Obsidian 1.13 and later keep the list until it is updated
					if (requireApiVersion("1.13.0")) this.plugin.settingsTab.update();
				}).open();
			},
		},
		{
			id: "updateSnippets",
			icon: "BratIcon",
			name: "Snippets: Update CSS snippets",
			showInRibbon: true,
			callback: async () => {
				await snippetsCheckAndUpdate(this.plugin, true);
			},
		},
		{
			id: "removeGraduatedFromBrat",
			icon: "BratIcon",
			name: "Plugins: Remove a graduated plugin from BRAT (keep installed)",
			showInRibbon: true,
			callback: async () => {
				const graduated = await this.plugin.betaPlugins.getOfficiallyReleasedPlugins();
				if (graduated.length === 0) {
					toastMessage(this.plugin, "No graduated plugins found. All BRAT plugins are still in beta.", 5);
					return;
				}
				const pluginList: SuggesterItem[] = graduated.map((p: GraduatedPlugin) => ({
					display: `${p.repo} (installed: ${p.installedVersion}, stable: ${p.stableVersion})`,
					info: p.repo,
				}));
				const gfs = new GenericFuzzySuggester(this.plugin);
				gfs.setSuggesterData(pluginList);
				gfs.display((results) => {
					const repo = results.info as string;
					this.plugin.betaPlugins.deletePlugin(repo);
					this.plugin.settingsTab.update();
					toastMessage(this.plugin, `${repo} removed from BRAT. Obsidian will now manage updates via the community plugin list.`, 10);
				});
			},
		},
		{
			id: "updateGraduatedToStableAndRemove",
			icon: "BratIcon",
			name: "Plugins: Update a graduated plugin to stable release and remove from BRAT",
			showInRibbon: true,
			callback: async () => {
				const graduated = await this.plugin.betaPlugins.getOfficiallyReleasedPlugins();
				if (graduated.length === 0) {
					toastMessage(this.plugin, "No graduated plugins found. All BRAT plugins are still in beta.", 5);
					return;
				}
				const updatable = graduated.filter((p: GraduatedPlugin) => isAllowedByPause(this.plugin, "plugin", p.repo, "manual"));
				if (updatable.length === 0) {
					toastMessage(this.plugin, "Updates are paused for all graduated plugins.", 5);
					return;
				}
				const pluginList: SuggesterItem[] = updatable.map((p: GraduatedPlugin) => ({
					display: `${p.repo} (installed: ${p.installedVersion} → stable: ${p.stableVersion})`,
					info: p.repo,
				}));
				const gfs = new GenericFuzzySuggester(this.plugin);
				gfs.setSuggesterData(pluginList);
				gfs.display((results) => {
					void (async () => {
						const repo = results.info as string;
						const match = graduated.find((g) => g.repo === repo);
						if (!match) return;
						// Install stable release (non-beta manifest, specific version)
						const success = await this.plugin.betaPlugins.addPlugin({
							repositoryPath: repo,
							specifyVersion: match.stableVersion,
							forceReinstall: true,
							enableAfterInstall: true,
						});
						if (success) {
							this.plugin.betaPlugins.deletePlugin(repo);
							this.plugin.settingsTab.update();
							toastMessage(this.plugin, `${repo} updated to stable ${match.stableVersion} and removed from BRAT.`, 10);
						} else {
							toastMessage(this.plugin, `Failed to install stable release for ${repo}.`, 10);
						}
					})();
				});
			},
		},
		{
			id: "allCommands",
			icon: "BratIcon",
			name: "All Commands list",
			showInRibbon: false,
			callback: () => {
				this.ribbonDisplayCommands();
			},
		},
	];

	ribbonDisplayCommands(): void {
		const bratCommandList: SuggesterItem[] = [];
		for (const cmd of this.bratCommands) {
			if (cmd.showInRibbon) bratCommandList.push({ display: cmd.name, info: cmd.callback });
		}
		const gfs = new GenericFuzzySuggester(this.plugin);
		const settings = this.plugin.app.setting;

		const listOfCoreSettingsTabs: SuggesterItem[] = Object.values(settings.settingTabs).map((t: SettingTab) => {
			return {
				display: `Core: ${t.name}`,
				info: () => {
					settings.open();
					settings.openTabById(t.id);
				},
			};
		});
		const listOfPluginSettingsTabs: SuggesterItem[] = Object.values(settings.pluginTabs).map((t: SettingTab) => {
			return {
				display: `Plugin: ${t.name}`,
				info: () => {
					settings.open();
					settings.openTabById(t.id);
				},
			};
		});

		bratCommandList.push({
			display: "---- Core Plugin Settings ----",
			info: () => {
				this.ribbonDisplayCommands();
			},
		});
		for (const si of listOfCoreSettingsTabs) {
			bratCommandList.push(si);
		}
		bratCommandList.push({
			display: "---- Plugin Settings ----",
			info: () => {
				this.ribbonDisplayCommands();
			},
		});
		for (const si of listOfPluginSettingsTabs) {
			bratCommandList.push(si);
		}

		gfs.setSuggesterData(bratCommandList);
		gfs.display((results) => {
			if (typeof results.info === "function") {
				results.info();
			}
		});
	}

	constructor(plugin: BratPlugin) {
		this.plugin = plugin;

		for (const item of this.bratCommands) {
			this.plugin.addCommand({
				id: item.id,
				name: item.name,
				icon: item.icon,
				callback: () => {
					item.callback();
				},
			});
		}
	}
}
