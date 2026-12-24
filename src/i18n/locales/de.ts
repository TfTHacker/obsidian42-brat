import type { LocaleStrings } from "./en";

export const de = {
	common: {
		and: " und ",
		promotional: {
			learnMore: "Mehr über meine Arbeit:",
		},
	},
	settings: {
		general: {
			autoEnablePluginsAfterInstallation: {
				name: "Beta-Plugins nach der Installation automatisch aktivieren",
				desc: "Wenn aktiviert, werden neu installierte Beta-Plugins standardmäßig automatisch aktiviert. Diese Option kann im Formular zum Hinzufügen eines Plugins pro Plugin angepasst werden.",
			},
			autoUpdatePluginsAtStartup: {
				name: "Beta-Plugins beim Start automatisch aktualisieren",
				desc: "Wenn aktiviert, prüft BRAT bei jedem Start von Obsidian alle Beta-Plugins auf Updates. Plugins mit fixierter Version werden nicht aktualisiert.",
			},
			autoUpdateThemesAtStartup: {
				name: "Beta-Themes beim Start automatisch aktualisieren",
				desc: "Wenn aktiviert, prüft BRAT bei jedem Start von Obsidian alle Beta-Themes auf Updates.",
			},
			autoUpdateSnippetsAtStartup: {
				name: "CSS-Snippets beim Start automatisch aktualisieren",
				desc: "Wenn aktiviert, prüft BRAT bei jedem Start von Obsidian alle CSS-Snippets in der Liste unten auf Updates.",
			},
			preferStableThemeCss: {
				name: "Stabile Theme-Dateien bevorzugen",
				desc: "Wenn aktiviert, verwendet BRAT beim Installieren und Aktualisieren von Themes zuerst theme.css. Falls diese Datei fehlt, wird theme-beta.css verwendet.",
			},
			selectLatestPluginVersionByDefault: {
				name: "Neueste Plugin-Version standardmäßig auswählen",
				desc: "Wenn aktiviert, wird beim Hinzufügen eines neuen Plugins standardmäßig die neueste Version ausgewählt.",
			},
			stableReleasesOnly: {
				name: "Nur stabile Plugin-Versionen verwenden",
				desc: "Wenn aktiviert, überspringt BRAT beim Installieren und Aktualisieren von Plugins Beta-Versionen (auf GitHub als Pre-Release markiert). Über die Schaltfläche „Bearbeiten“ kannst du das für jedes Plugin einzeln festlegen. Eine installierte Beta bleibt, bis eine neuere stabile Version verfügbar ist.",
			},
			allowIncompatiblePlugins: {
				name: "Inkompatible Plugins erlauben",
				desc: "Wenn aktiviert, können Plugins installiert werden, die eine höhere Obsidian-Version voraussetzen. Außerdem können Desktop-only-Plugins auf Mobilgeräten installiert werden.",
			},
		},
		monitoring: {
			heading: "Überwachung",
			enableNotifications: {
				name: "Benachrichtigungen aktivieren",
				desc: "Wenn aktiviert, zeigt BRAT Popup-Benachrichtigungen zu verschiedenen Aktivitäten an. Wenn deaktiviert, werden keine Benachrichtigungen angezeigt.",
			},
			graduationNotifications: {
				name: "Benachrichtigen, wenn ein Plugin in den Community-Store aufgenommen wird",
				desc: "Wenn ein BRAT-Beta-Plugin im Community-Store von Obsidian verfügbar wird, zeigt BRAT einen Hinweis an, der vorschlägt, zur Store-Version zu wechseln. Deaktiviere dies, um diese Hinweise zu unterdrücken. Du kannst weiterhin über die BRAT-Befehle für aufgenommene Plugins bei Bedarf reagieren.",
			},
			enableLogging: {
				name: "Protokollierung aktivieren",
				desc: "Plugin-Updates werden in eine Protokolldatei geschrieben.",
			},
			bratLogFileLocation: {
				name: "Speicherort der BRAT-Protokolldatei",
				desc: "Protokolle werden in dieser Datei gespeichert. Füge dem Dateinamen kein .md hinzu.",
				placeholder: "Beispiel: BRAT-log",
			},
			enableVerboseLogging: {
				name: "Ausführliche Protokollierung aktivieren",
				desc: "Schreibt deutlich mehr Informationen in das Protokoll.",
			},
			debuggingMode: {
				name: "Debug-Modus",
				desc: "Sehr ausführliche Konsolenprotokollierung. Kann zur Fehlerbehebung und Entwicklung verwendet werden.",
			},
		},
		githubPersonalAccessToken: {
			heading: "GitHub Personal Access Token",
			personalAccessToken: {
				name: "Persönliches Zugriffstoken",
				desc: {
					prependText:
						"Lege ein persönliches Zugriffstoken fest, um die Rate Limits für öffentliche GitHub-Repositorys zu erhöhen. Du kannst es in ",
					linkText: "deinen GitHub-Kontoeinstellungen",
					appendText: " erstellen und anschließend hier hinzufügen. Weitere Informationen findest du in der Dokumentation.",
				},
			},
			clearPersonalAccessToken: "Persönliches Zugriffstoken löschen",
			validate: "Validieren",
		},
		betaPluginList: {
			heading: "Beta-Plugins",
			filterPlaceholder: "Plugins filtern",
			emptyState: "Noch keine Beta-Plugins hinzugefügt.",
			description: {
				intro:
					'Dies ist die Liste der Beta-Plugins, die über den Befehl "add a beta plugin for testing" hinzugefügt wurden. Du kannst die neueste Version verwenden oder eine Version fixieren. Eine fixierte Version ist ein bestimmtes Plugin-Release anhand seines Release-Tags.',
				editAndRemove:
					'Klicke auf die Schaltfläche "Bearbeiten" neben einem Plugin, um die installierte Version zu ändern. Klicke auf die Schaltfläche "X" neben einem Plugin, um es aus der Liste zu entfernen.',
				noteLabel: "Hinweis: ",
				noteText:
					"Das Entfernen aus der Liste löscht das Plugin nicht. Das sollte über den Bereich Community-Plugins in den Einstellungen erfolgen.",
			},
			addBetaPlugin: "Beta-Plugin hinzufügen",
			trackedVersion: (version: string, frozen: boolean): string =>
				` Verfolgte Version: ${version === "latest" ? "neueste Version" : version} ${frozen ? "(fixiert)" : ""}`,
			stableOnly: " (nur stabile Versionen)",
			includesBeta: " (mit Beta-Versionen)",
			betaUntilStable: " (Betas bis zur nächsten stabilen Version)",
			installedVersion: (version: string): string => `Installiert: ${version}`,
			installedMissing: "Installiert: nicht gefunden",
			installedUnknown: "Installiert: unbekannt",
			incompatible: " (inkompatibel)",
			secretMissing: (secretName: string): string => ` Secret nicht definiert oder leer: ${secretName}`,
			secretMissingTitle:
				"Ein Token-Name ist konfiguriert, aber das Secret fehlt. Füge das Secret hinzu oder aktualisiere die Plugin-Konfiguration.",
			secretMissingTooltip: (secretName: string): string =>
				`Secret fehlt: ${secretName}. Bitte füge das Secret hinzu oder aktualisiere die Plugin-Konfiguration.`,
			checkAndUpdatePlugin: "Plugin prüfen und aktualisieren",
			changeVersionAndUpdateSettings: "Version ändern und Einstellungen aktualisieren",
			removeThisBetaPlugin: "Dieses Beta-Plugin entfernen",
			confirmRemoval: "Zum Bestätigen erneut klicken",
			copyPluginIdentifier: "Plugin-Kennung kopieren",
		},
		betaThemeList: {
			heading: "Beta-Themes",
			addBetaTheme: "Beta-Theme hinzufügen",
			filterPlaceholder: "Themes filtern",
			emptyState: "Noch keine Beta-Themes hinzugefügt.",
			deleteThisBetaTheme: "Dieses Beta-Theme löschen",
			confirmRemoval: "Zum Bestätigen erneut klicken",
			copyThemeIdentifier: "Theme-Kennung kopieren",
		},
		pauseUpdates: {
			pause: "Updates pausieren",
			changePause: "Updates pausiert: ändern",
			isPaused: "Updates sind pausiert",
			paused: " (Updates pausiert)",
		},
		snippetList: {
			heading: "CSS-Snippet-Liste",
			add: "CSS-Snippet hinzufügen",
			filterPlaceholder: "Snippets filtern",
			emptyState: "Noch keine CSS-Snippets hinzugefügt.",
			remove: "Dieses Snippet aus BRAT entfernen",
			confirmRemoval: "Zum Bestätigen erneut klicken",
		},
		copyIdentifier: {
			copied: (identifier: string): string => `Kopiert: ${identifier}`,
			failed: "Kennung konnte nicht kopiert werden. Bitte prüfe die Clipboard-Berechtigungen.",
		},
	},
	releaseAge: {
		name: "Mindestalter von Versionen (Tage)",
		globalDesc:
			"BRAT installiert nur Versionen, die mindestens so viele Tage alt sind. So bleibt Zeit, um fehlerhafte oder manipulierte Versionen zu bemerken. Ist die neueste zu neu, erhalten Plugins die neueste, die alt genug ist. Für jedes Plugin und Theme kannst du eine andere Zahl festlegen. 0 schaltet dies aus.",
		pluginDesc: "Nur Versionen erhalten, die mindestens so viele Tage alt sind. Leer lassen, um den Standard zu verwenden.",
		themeDesc:
			"Dieses Theme nur aktualisieren, wenn seine letzte Änderung mindestens so viele Tage alt ist. Leer lassen, um den Standard zu verwenden.",
		useDefault: (days: number): string => `Standard (${days})`,
		ownAge: (days: number): string => ` (Mindestalter: ${days} Tage)`,
	},
	pauseUpdatesModal: {
		title: (repository: string): string => `Updates pausieren: ${repository}`,
		pause: {
			name: "Updates pausieren",
			desc: "BRAT aktualisiert diesen Eintrag nicht mehr, bis du die Pause beendest.",
		},
		exceptionsHeading: "Weiterhin erlauben",
		exceptions: {
			startup: {
				name: "Prüfung beim Start",
				desc: "Aktualisieren, wenn BRAT beim Start nach Updates sucht.",
			},
			updateAll: {
				name: "Alle aktualisieren",
				desc: "Einbeziehen, wenn du einen Befehl zum Aktualisieren aller Einträge ausführst.",
			},
			manual: {
				name: "Manuell aktualisieren",
				desc: "Die Schaltfläche zum Aktualisieren und die Befehle zum Aktualisieren oder Neuinstallieren eines einzelnen Plugins bleiben verfügbar.",
			},
			notices: {
				name: "Hinweise",
				desc: "Über neue Versionen informieren, wenn nur nach Updates gesucht wird, und wenn das Plugin in den Community-Store aufgenommen wird.",
			},
		},
	},
	addBetaPluginModal: {
		buttons: {
			addPlugin: "Plugin hinzufügen",
			changeVersion: "Version ändern",
			installing: "Wird installiert …",
			neverMind: "Abbrechen",
			valid: "Gültig",
			invalid: "Ungültig",
		},
		heading: {
			changePluginVersion: "Plugin-Version ändern: ",
			githubRepositoryForBetaPlugin: "GitHub-Repository für das Beta-Plugin:",
		},
		repository: {
			label: "Repository",
			placeholder: "Repository (Beispiel: https://GitHub.com/githubusername/repository-name)",
			pasteTooltip: "Aus Zwischenablage einfügen",
			enterAddressToValidate: "Gib eine GitHub-Repository-Adresse ein, um sie zu validieren.",
			addressRequired: "Repository-Adresse ist erforderlich.",
			validating: "Repository-Adresse wird validiert...",
			noReleasesFound: "Fehler: In diesem Repository wurden keine Releases gefunden.",
			notFound: "Repository nicht gefunden. Prüfe die Adresse oder gib ein gültiges Token für den Zugriff auf ein privates Repository an.",
			accessDenied: "Zugriff verweigert. Prüfe dein persönliches Zugriffstoken.",
			error: (message: string): string => `Fehler: ${message}`,
			rateLimitExceeded: (minutes: number): string => `GitHub API Rate Limit überschritten. Versuche es in ${minutes} Minuten erneut.`,
			rateLimitToast: (message: string): string =>
				`${message} Du kannst in den BRAT-Einstellungen ein persönliches Zugriffstoken hinzufügen, um höhere Limits zu erhalten. Siehe Dokumentation für Details.`,
			gitHubResponseToast: (message: string): string => `${message} `,
		},
		pluginId: {
			label: (id: string): string => `Plugin-ID: ${id}`,
			changed: (oldId: string): string => `Weicht von der ID der installierten Version ab (${oldId}).`,
			alreadyUsed: (name: string): string => `Wird bereits vom installierten Plugin ${name} verwendet.`,
		},
		version: {
			selectVersion: "Version auswählen",
			selectVersionEllipsis: "Version auswählen...",
			latestVersion: "Neueste Version",
			prereleaseSuffix: "(Vorabversion)",
			releaseTypeName: "Versionstyp",
			releaseTypeDesc:
				"Lege fest, ob dieses Plugin auch Beta-Versionen erhält. Um die nächste Version auszuprobieren, erhalte Betas sofort bis zu ihrer stabilen Version, danach wieder nur stabile Versionen.",
			releaseTypeDefault: (stableOnly: boolean): string => `Standard (${stableOnly ? "nur stabile Versionen" : "mit Beta-Versionen"})`,
			releaseTypeStable: "Nur stabile Versionen",
			releaseTypeBeta: "Beta-Versionen einschließen",
			releaseTypeBetaUntilStable: "Betas bis zur nächsten stabilen Version",
			useLatestName: "Immer die neueste Version verwenden",
			useLatestDesc:
				"Hält dieses Plugin auf der neuesten Version und aktualisiert es automatisch. Deaktivieren, um eine bestimmte Version aus der Liste festzulegen.",
		},
		token: {
			name: "GitHub-Token",
			desc: "Verwende die Schaltfläche „Link…“, um ein gespeichertes Secret als GitHub-Token für dieses Repository zu verknüpfen (optional).",
			settingCleared: (repository: string): string => `Token-Einstellung für ${repository} gelöscht`,
			settingUpdated: (repository: string): string => `Token-Einstellung für ${repository} aktualisiert`,
		},
		enableAfterInstall: "Plugin nach der Installation aktivieren",
		alreadyInList: "Dieses Plugin ist bereits in der Beta-Testliste",
	},
	addBetaThemeModal: {
		heading: {
			githubRepositoryForBetaTheme: "GitHub-Repository für das Beta-Theme:",
		},
		alreadyInList: "Dieses Theme ist bereits in der Beta-Testliste",
	},
	themeMessages: {
		noThemeCssFile:
			"Im Stammverzeichnis dieses Repositorys gibt es keine Datei theme.css oder theme-beta.css, daher kann kein Theme installiert werden.",
		noManifestFile:
			"Im Stammverzeichnis dieses Repositorys gibt es keine Datei manifest.json, daher kann das Theme nicht installiert werden.",
		unsafeThemeName: (repository: string, themeName: string): string =>
			`${repository}: Das Theme-Manifest deklariert einen unsicheren Namen („${themeName}“), daher kann dieses Theme nicht installiert werden.`,
		installed: (themeName: string, repository: string): string => `Theme ${themeName} wurde aus ${repository} installiert. `,
		updated: (themeName: string, repository: string): string => `Theme ${themeName} wurde aus ${repository} aktualisiert.`,
		removed: (repository: string): string =>
			`${repository} wurde aus der BRAT-Theme-Liste entfernt und wird nicht mehr aktualisiert. Die Theme-Dateien sind jedoch weiterhin im Vault vorhanden. Um sie zu entfernen, öffne Einstellungen > Erscheinungsbild und entferne das Theme dort.`,
	},
	addSnippetModal: {
		title: "CSS-Snippet hinzufügen",
		address: "GitHub-Link",
		addressDesc: "Link zu einer .css-Datei. Oder gib ein Repository ein, um eine seiner .css-Dateien auszuwählen.",
	},
	pickSnippetsModal: {
		title: "CSS-Snippets auswählen",
		selectAll: "Alle auswählen",
		alreadyInList: "Bereits in der Liste",
		add: (count: number): string => `Ausgewählte hinzufügen (${count})`,
	},
	snippetMessages: {
		installing: "CSS-Snippets werden installiert",
		installedCount: (installed: number, total: number): string => `Installierte und aktivierte CSS-Snippets: ${installed} von ${total}`,
		moreProblems: (count: number): string => `Weitere Probleme: ${count}. Siehe Entwicklerkonsole.`,
		invalidAddress: "Das ist kein Link zu einem GitHub-Repository oder einer .css-Datei.",
		unsafeName: (label: string): string => `${label}: Der Dateiname ist zu lang oder enthält nicht erlaubte Zeichen.`,
		alreadyInList: "Dieses Snippet ist bereits in der Liste.",
		sameFileName: (fileName: string, other: string): string =>
			`BRAT verwaltet bereits ein Snippet namens ${fileName}: ${other}. Entferne es zuerst aus der Liste.`,
		notFound: (label: string): string => `${label} konnte nicht heruntergeladen werden.`,
		noCssFiles: (repository: string): string => `${repository} enthält keine .css-Dateien.`,
		overwriteTitle: "Snippet überschreiben?",
		overwrite: (fileName: string, label: string): string =>
			`Dein Vault enthält bereits ein anderes Snippet namens ${fileName}. Möchtest du es durch ${label} ersetzen? Deine Version geht dabei verloren.`,
		overwriteButton: "Überschreiben",
		installed: (label: string): string => `${label} wurde installiert und aktiviert.`,
		updated: (label: string): string => `${label} wurde aktualisiert.`,
		editedLocally: (label: string): string =>
			`Für ${label} gibt es ein Update. Da du die Datei in deinem Vault geändert hast, wurde sie nicht aktualisiert. Um das Update zu erhalten, entferne das Snippet aus der BRAT-Liste und füge es erneut hinzu.`,
		checking: "CSS-Snippets werden auf Updates geprüft",
		checked: "Alle CSS-Snippets wurden geprüft.",
		removed: (label: string): string =>
			`${label} wurde aus der BRAT-Liste entfernt und wird nicht mehr aktualisiert. Die Datei ist weiterhin in deinem Vault. Zum Deaktivieren öffne Einstellungen > Erscheinungsbild.`,
	},
	versionSuggestModal: {
		title: "Version auswählen",
		placeholder: (repository: string): string => `Version für ${repository} suchen`,
		versionLabel: (version: string): string => (version === "latest" ? "Neueste Version" : version),
		instructions: {
			navigateVersions: "Versionen durchsuchen",
			selectVersion: "Version auswählen",
			dismissModal: "Dialog schließen",
		},
		prereleaseSuffix: "(Vorabversion)",
	},
} satisfies LocaleStrings;
