export const en = {
	common: {
		and: " and ",
		promotional: {
			learnMore: "Learn more about my work at:",
		},
	},
	settings: {
		general: {
			autoEnablePluginsAfterInstallation: {
				name: "Auto-enable plugins after installation",
				desc: 'If enabled beta plugins will be automatically enabled after installtion by default. Note: you can toggle this on and off for each plugin in the "add plugin" form.',
			},
			autoUpdatePluginsAtStartup: {
				name: "Auto-update plugins at startup",
				desc: "If enabled all beta plugins will be checked for updates each time Obsidian starts. Note: this does not update frozen version plugins.",
			},
			autoUpdateThemesAtStartup: {
				name: "Auto-update themes at startup",
				desc: "If enabled all beta themes will be checked for updates each time Obsidian starts.",
			},
			autoUpdateSnippetsAtStartup: {
				name: "Auto-update CSS snippets at startup",
				desc: "If enabled all CSS snippets in the list below will be checked for updates each time Obsidian starts.",
			},
			preferStableThemeCss: {
				name: "Prefer stable theme files",
				desc: "If enabled, BRAT will prefer theme.css over theme-beta.css when installing and updating themes. If the preferred file does not exist, BRAT will use the other file.",
			},
			selectLatestPluginVersionByDefault: {
				name: "Select latest plugin version by default",
				desc: "If enabled the latest version will be selected by default when adding a new plugin.",
			},
			stableReleasesOnly: {
				name: "Only use stable plugin releases",
				desc: 'If enabled, BRAT skips beta versions (releases marked as pre-release on GitHub) when installing and updating plugins. You can choose differently for each plugin with its "edit" button. An installed beta stays until a newer stable release is available.',
			},
			allowIncompatiblePlugins: {
				name: "Allow incompatible plugins",
				desc: "If enabled, plugins with higher app versions will be allowed to be installed. Also it allows desktop-only plugins to be installed on mobile devices.",
			},
		},
		monitoring: {
			heading: "Monitoring",
			enableNotifications: {
				name: "Enable notifications",
				desc: "BRAT will provide popup notifications for its various activities. Turn this off means no notifications.",
			},
			graduationNotifications: {
				name: "Notify when a plugin joins the community store",
				desc: "When a BRAT beta plugin becomes available in Obsidian's community store, BRAT shows a notice suggesting you switch to the store version. Turn this off to silence those notices. You can still act on graduated plugins on demand via BRAT's graduated-plugin commands.",
			},
			enableLogging: {
				name: "Enable logging",
				desc: "Plugin updates will be logged to a file in the log file.",
			},
			bratLogFileLocation: {
				name: "BRAT log file location",
				desc: "Logs will be saved to this file. Don't add .md to the file name.",
				placeholder: "Example: BRAT-log",
			},
			enableVerboseLogging: {
				name: "Enable verbose logging",
				desc: "Get a lot  more information in  the log.",
			},
			debuggingMode: {
				name: "Debugging mode",
				desc: "Atomic bomb level console logging. Can be used for troubleshooting and development.",
			},
		},
		githubPersonalAccessToken: {
			heading: "GitHub Personal Access Token",
			personalAccessToken: {
				name: "Personal access token",
				desc: {
					prependText: "Set a personal access token to increase rate limits for public repositories on GitHub. You can create one in ",
					linkText: "your GitHub account settings",
					appendText: " and then add it here. Please consult the documentation for more details.",
				},
			},
			clearPersonalAccessToken: "Clear personal access token",
			validate: "Validate",
		},
		betaPluginList: {
			heading: "Beta plugins",
			filterPlaceholder: "Filter plugins",
			emptyState: "No beta plugins added yet.",
			description: {
				intro:
					'The following is a list of beta plugins added via the command "add a beta plugin for testing". You can chose to add the latest version or a frozen version. A frozen version is a specific release of a plugin based on its release tag.',
				editAndRemove:
					'Click the "edit" button next to a plugin to change the installed version. Click the "X" button next to a plugin to remove it from the list.',
				noteLabel: "Note: ",
				noteText: "Removing from the list does not delete the plugin, this should be done from the Community Plugins tab in Settings.",
			},
			addBetaPlugin: "Add beta plugin",
			trackedVersion: (version: string, frozen: boolean): string => ` Tracked version: ${version} ${frozen ? "(frozen)" : ""}`,
			stableOnly: " (stable releases only)",
			includesBeta: " (includes beta versions)",
			betaUntilStable: " (betas until the next stable release)",
			installedVersion: (version: string): string => `Installed: ${version}`,
			installedMissing: "Installed: not found",
			installedUnknown: "Installed: unknown",
			incompatible: " (incompatible)",
			secretMissing: (secretName: string): string => ` Secret not defined or empty: ${secretName}`,
			secretMissingTitle: "Token name configured but secret is missing. Add the secret or update the plugin configuration.",
			secretMissingTooltip: (secretName: string): string =>
				`Secret missing: ${secretName}. Please add the secret or update the plugin configuration.`,
			checkAndUpdatePlugin: "Check and update plugin",
			changeVersionAndUpdateSettings: "Change version and update settings",
			removeThisBetaPlugin: "Remove this beta plugin",
			confirmRemoval: "Click once more to confirm removal",
			copyPluginIdentifier: "Copy plugin identifier",
		},
		betaThemeList: {
			heading: "Beta themes",
			addBetaTheme: "Add beta theme",
			filterPlaceholder: "Filter themes",
			emptyState: "No beta themes added yet.",
			deleteThisBetaTheme: "Delete this beta theme",
			confirmRemoval: "Click once more to confirm removal",
			copyThemeIdentifier: "Copy theme identifier",
		},
		pauseUpdates: {
			pause: "Pause updates",
			changePause: "Updates paused: change",
			isPaused: "Updates are paused",
			paused: " (updates paused)",
		},
		snippetList: {
			heading: "CSS snippet list",
			add: "Add CSS snippet",
			filterPlaceholder: "Filter snippets",
			emptyState: "No CSS snippets added yet.",
			remove: "Remove this snippet from BRAT",
			confirmRemoval: "Click once more to confirm removal",
		},
		copyIdentifier: {
			copied: (identifier: string): string => `Copied: ${identifier}`,
			failed: "Failed to copy identifier. Check clipboard permissions.",
		},
	},
	releaseAge: {
		name: "Minimum release age (days)",
		globalDesc:
			"BRAT only installs releases that are at least this many days old, so there is time to notice a bad or hijacked release. If the newest one is too new, plugins get the newest one that is old enough. You can set a different number for each plugin and theme. 0 turns this off.",
		pluginDesc: "Only get releases that are at least this many days old. Leave empty to use the default.",
		themeDesc: "Only update this theme when its last change is at least this many days old. Leave empty to use the default.",
		useDefault: (days: number): string => `Default (${days})`,
		ownAge: (days: number): string => ` (minimum age: ${days} days)`,
	},
	pauseUpdatesModal: {
		title: (repository: string): string => `Pause updates: ${repository}`,
		pause: {
			name: "Pause updates",
			desc: "BRAT stops updating this until you turn the pause off.",
		},
		exceptionsHeading: "Still allow",
		exceptions: {
			startup: {
				name: "Startup check",
				desc: "Update it when BRAT checks for updates at startup.",
			},
			updateAll: {
				name: "Update all",
				desc: "Include it when you run an update command for everything.",
			},
			manual: {
				name: "Updating by hand",
				desc: "Keep its update button and the commands to update or reinstall a single plugin.",
			},
			notices: {
				name: "Notices",
				desc: "Tell me about new versions when I only check for updates, and when it joins the community store.",
			},
		},
	},
	addBetaPluginModal: {
		buttons: {
			addPlugin: "Add plugin",
			changeVersion: "Change version",
			installing: "Installing …",
			neverMind: "Never mind",
			valid: "Valid",
			invalid: "Invalid",
		},
		heading: {
			changePluginVersion: "Change plugin version: ",
			githubRepositoryForBetaPlugin: "GitHub repository for beta plugin:",
		},
		repository: {
			label: "Repository",
			placeholder: "Repository (example: https://GitHub.com/githubusername/repository-name)",
			pasteTooltip: "Paste from clipboard",
			enterAddressToValidate: "Enter a GitHub repository address to validate it.",
			addressRequired: "Repository address is required.",
			validating: "Validating repository address...",
			noReleasesFound: "Error: No releases found in this repository.",
			notFound: "Repository not found. Check the address or provide a valid token for access to a private repository.",
			accessDenied: "Access denied. Check your personal access token.",
			error: (message: string): string => `Error: ${message}`,
			rateLimitExceeded: (minutes: number): string => `GitHub API rate limit exceeded. Try again in ${minutes} minutes.`,
			rateLimitToast: (message: string): string =>
				`${message} Consider adding a personal access token in BRAT settings for higher limits. See documentation for details.`,
			gitHubResponseToast: (message: string): string => `${message} `,
		},
		pluginId: {
			label: (id: string): string => `Plugin id: ${id}`,
			changed: (oldId: string): string => `Different from the id of the installed version (${oldId}).`,
			alreadyUsed: (name: string): string => `Already used by the installed plugin ${name}.`,
		},
		version: {
			selectVersion: "Select a version",
			selectVersionEllipsis: "Select a version...",
			latestVersion: "Latest version",
			prereleaseSuffix: "(Prerelease)",
			releaseTypeName: "Release type",
			releaseTypeDesc:
				"Choose whether this plugin also receives beta versions. To try out the next version, get betas right away until its stable release, then only stable releases again.",
			releaseTypeDefault: (stableOnly: boolean): string => `Default (${stableOnly ? "stable only" : "include beta versions"})`,
			releaseTypeStable: "Stable only",
			releaseTypeBeta: "Include beta versions",
			releaseTypeBetaUntilStable: "Betas until the next stable release",
			useLatestName: "Always use the latest version",
			useLatestDesc:
				"Keep this plugin on its newest release and update it automatically. Turn this off to pin a specific version from the list.",
		},
		token: {
			name: "GitHub token",
			desc: "Use the Link… button to link a saved secret as the GitHub token for this repository (optional).",
			settingCleared: (repository: string): string => `Token setting cleared for ${repository}`,
			settingUpdated: (repository: string): string => `Token setting updated for ${repository}`,
		},
		enableAfterInstall: "Enable after installing the plugin",
		alreadyInList: "This plugin is already in the list for beta testing",
	},
	addBetaThemeModal: {
		heading: {
			githubRepositoryForBetaTheme: "GitHub repository for beta theme:",
		},
		alreadyInList: "This theme is already in the list for beta testing",
	},
	themeMessages: {
		noThemeCssFile: "There is no theme.css or theme-beta.css file in the root path of this repository, so there is no theme to install.",
		noManifestFile: "There is no manifest.json file in the root path of this repository, so theme cannot be installed.",
		unsafeThemeName: (repository: string, themeName: string): string =>
			`${repository}: the theme manifest declares an unsafe name ("${themeName}"), so this theme cannot be installed.`,
		installed: (themeName: string, repository: string): string => `${themeName} theme installed from ${repository}. `,
		updated: (themeName: string, repository: string): string => `${themeName} theme updated from ${repository}.`,
		removed: (repository: string): string =>
			`Removed ${repository} from BRAT themes list and will no longer be updated. However, the theme files still exist in the vault. To remove them, go into Settings > Appearance and remove the theme.`,
	},
	addSnippetModal: {
		title: "Add CSS snippet",
		address: "GitHub link",
		addressDesc: "Link to a .css file. Or enter a repository to choose from its .css files.",
	},
	pickSnippetsModal: {
		title: "Choose CSS snippets",
		selectAll: "Select all",
		alreadyInList: "Already in the list",
		add: (count: number): string => `Add selected (${count})`,
	},
	snippetMessages: {
		installing: "Installing CSS snippets",
		installedCount: (installed: number, total: number): string => `CSS snippets installed and turned on: ${installed} of ${total}`,
		moreProblems: (count: number): string => `More problems: ${count}. See the developer console.`,
		invalidAddress: "This is not a link to a GitHub repository or .css file.",
		unsafeName: (label: string): string => `${label}: the file name is too long or contains characters that are not allowed.`,
		alreadyInList: "This snippet is already in the list.",
		sameFileName: (fileName: string, other: string): string =>
			`BRAT already manages a snippet named ${fileName}: ${other}. Remove it from the list first.`,
		notFound: (label: string): string => `${label} could not be downloaded.`,
		noCssFiles: (repository: string): string => `${repository} has no .css files.`,
		overwriteTitle: "Overwrite snippet?",
		overwrite: (fileName: string, label: string): string =>
			`Your vault already has a different snippet named ${fileName}. Do you want to replace it with ${label}? Your version will be lost.`,
		overwriteButton: "Overwrite",
		installed: (label: string): string => `${label} was installed and turned on.`,
		updated: (label: string): string => `${label} was updated.`,
		editedLocally: (label: string): string =>
			`${label} has an update, but you changed the file in your vault, so it was not updated. To get the update, remove the snippet from the BRAT list and add it again.`,
		checking: "Checking CSS snippets for updates",
		checked: "All CSS snippets have been checked.",
		removed: (label: string): string =>
			`${label} was removed from the BRAT list and will no longer be updated. The file is still in your vault. To turn it off, go to Settings > Appearance.`,
	},
	versionSuggestModal: {
		title: "Select a version",
		placeholder: (repository: string): string => `Type to search for a version for ${repository}`,
		versionLabel: (version: string): string => version,
		instructions: {
			navigateVersions: "Navigate versions",
			selectVersion: "Select version",
			dismissModal: "Dismiss modal",
		},
		prereleaseSuffix: "(Prerelease)",
	},
};

export type LocaleStrings = typeof en;
