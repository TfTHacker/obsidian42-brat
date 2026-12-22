import type { LocaleStrings } from "./en";

export const ja = {
	common: {
		and: " と ",
		promotional: {
			learnMore: "作者の他の作品を見る：",
		},
	},
	settings: {
		general: {
			autoEnablePluginsAfterInstallation: {
				name: "インストール後に Beta プラグインを自動で有効化",
				desc: "有効にすると、新しくインストールした Beta プラグインは既定で自動的に有効になります。個別のプラグインについては「プラグインを追加」フォームで切り替えられます。",
			},
			autoUpdatePluginsAtStartup: {
				name: "起動時に Beta プラグインを自動更新",
				desc: "有効にすると、Obsidian の起動時にすべての Beta プラグインの更新を確認します。固定バージョンのプラグインは更新されません。",
			},
			autoUpdateThemesAtStartup: {
				name: "起動時に Beta テーマを自動更新",
				desc: "有効にすると、Obsidian の起動時にすべての Beta テーマの更新を確認します。",
			},
			autoUpdateSnippetsAtStartup: {
				name: "起動時に CSS スニペットを自動更新",
				desc: "有効にすると、Obsidian の起動時に下の一覧にあるすべての CSS スニペットの更新を確認します。",
			},
			preferStableThemeCss: {
				name: "安定版のテーマファイルを優先",
				desc: "有効にすると、BRAT はテーマのインストールと更新で theme.css を優先します。theme.css がない場合は theme-beta.css を使用します。",
			},
			selectLatestPluginVersionByDefault: {
				name: "既定で最新のプラグインバージョンを選択",
				desc: "有効にすると、新しいプラグインを追加するときに最新バージョンが既定で選択されます。",
			},
			stableReleasesOnly: {
				name: "安定版のプラグインリリースのみを使用",
				desc: "有効にすると、BRAT はプラグインのインストールと更新でベータ版（GitHub でプレリリースとされているもの）をスキップします。プラグインごとの設定は編集ボタンから変更できます。インストール済みのベータ版は、より新しい安定版が公開されるまで維持されます。",
			},
			allowIncompatiblePlugins: {
				name: "互換性のないプラグインを許可",
				desc: "有効にすると、より新しい Obsidian バージョンを必要とするプラグインをインストールできます。また、デスクトップ専用プラグインをモバイル端末にインストールすることも許可されます。",
			},
		},
		monitoring: {
			heading: "監視",
			enableNotifications: {
				name: "通知を有効化",
				desc: "有効にすると、BRAT は各種アクティビティについてポップアップ通知を表示します。オフにすると通知は表示されません。",
			},
			graduationNotifications: {
				name: "プラグインがコミュニティストアに追加されたら通知する",
				desc: "BRAT のベータプラグインが Obsidian のコミュニティストアで利用可能になると、ストア版への切り替えを提案する通知が表示されます。オフにするとこれらの通知を非表示にします。追加されたプラグインには、BRAT のコマンドから必要に応じて対応できます。",
			},
			enableLogging: {
				name: "ログを有効化",
				desc: "プラグインの更新はログファイルに記録されます。",
			},
			bratLogFileLocation: {
				name: "BRAT ログファイルの場所",
				desc: "ログはこのファイルに保存されます。ファイル名に .md は追加しないでください。",
				placeholder: "例：BRAT-log",
			},
			enableVerboseLogging: {
				name: "詳細ログを有効化",
				desc: "ログにより多くの情報を記録します。",
			},
			debuggingMode: {
				name: "デバッグモード",
				desc: "非常に詳細なコンソールログを出力します。トラブルシューティングや開発に使用できます。",
			},
		},
		githubPersonalAccessToken: {
			heading: "GitHub 個人アクセストークン",
			personalAccessToken: {
				name: "個人アクセストークン",
				desc: {
					prependText: "個人アクセストークンを設定すると、GitHub の公開リポジトリに対するレート制限を緩和できます。トークンは ",
					linkText: "GitHub アカウント設定",
					appendText: " で作成し、ここに追加できます。詳しくはドキュメントを参照してください。",
				},
			},
			clearPersonalAccessToken: "個人アクセストークンをクリア",
			validate: "検証",
		},
		betaPluginList: {
			heading: "Beta プラグイン",
			filterPlaceholder: "プラグインを絞り込み",
			emptyState: "ベータプラグインはまだ追加されていません。",
			description: {
				intro:
					'以下は、"add a beta plugin for testing" コマンドで追加された Beta プラグインの一覧です。最新バージョンを使うことも、特定のバージョンに固定することもできます。固定バージョンとは、リリースタグに基づく特定のプラグインリリースです。',
				editAndRemove:
					"プラグイン横の「編集」ボタンをクリックすると、インストールするバージョンを変更できます。プラグイン横の「X」ボタンをクリックすると、一覧から削除できます。",
				noteLabel: "注意：",
				noteText: "一覧から削除してもプラグイン本体は削除されません。削除するには、設定のコミュニティプラグインタブから操作してください。",
			},
			addBetaPlugin: "Beta プラグインを追加",
			trackedVersion: (version: string, frozen: boolean): string =>
				` 追跡中のバージョン：${version === "latest" ? "最新バージョン" : version}${frozen ? "（固定）" : ""}`,
			stableOnly: "（安定版のみ）",
			includesBeta: "（ベータ版を含む）",
			betaUntilStable: "（次の安定版までベータ版）",
			installedVersion: (version: string): string => `インストール済み：${version}`,
			installedMissing: "インストール済み：見つかりません",
			installedUnknown: "インストール済み：不明",
			incompatible: "（互換性なし）",
			secretMissing: (secretName: string): string => ` シークレットが未定義または空です：${secretName}`,
			secretMissingTitle:
				"トークン名は設定されていますが、シークレットが見つからないか空です。シークレットを追加するか、プラグイン設定を更新してください。",
			secretMissingTooltip: (secretName: string): string =>
				`シークレットが見つかりません：${secretName}。シークレットを追加するか、プラグイン設定を更新してください。`,
			checkAndUpdatePlugin: "プラグインを確認して更新",
			changeVersionAndUpdateSettings: "バージョンを変更して設定を更新",
			removeThisBetaPlugin: "この Beta プラグインを削除",
			confirmRemoval: "もう一度クリックして削除を確認",
			copyPluginIdentifier: "プラグイン識別子をコピー",
		},
		betaThemeList: {
			heading: "Beta テーマ",
			addBetaTheme: "Beta テーマを追加",
			filterPlaceholder: "テーマを絞り込み",
			emptyState: "ベータテーマはまだ追加されていません。",
			deleteThisBetaTheme: "この Beta テーマを削除",
			confirmRemoval: "もう一度クリックして削除を確認",
			copyThemeIdentifier: "テーマ識別子をコピー",
		},
		pauseUpdates: {
			pause: "更新を一時停止",
			changePause: "更新は一時停止中：変更",
			isPaused: "更新は一時停止中です",
			paused: "（更新停止中）",
		},
		snippetList: {
			heading: "CSS スニペット一覧",
			add: "CSS スニペットを追加",
			filterPlaceholder: "スニペットを絞り込み",
			emptyState: "CSS スニペットはまだ追加されていません。",
			remove: "このスニペットを BRAT から削除",
			confirmRemoval: "もう一度クリックして削除を確認",
		},
		copyIdentifier: {
			copied: (identifier: string): string => `コピーしました：${identifier}`,
			failed: "識別子のコピーに失敗しました。クリップボードの権限を確認してください。",
		},
	},
	releaseAge: {
		name: "リリースの最小経過日数",
		globalDesc:
			"BRAT は、公開からこの日数以上経過したリリースのみをインストールします。問題のあるリリースや乗っ取られたリリースに気付く時間を確保できます。最新のものが新しすぎる場合、プラグインには条件を満たす中で最新のものを使用します。プラグインやテーマごとに別の日数を設定できます。0 で無効になります。",
		pluginDesc: "この日数以上経過したリリースのみを受け取ります。空欄の場合は既定値を使用します。",
		themeDesc: "最後の変更からこの日数以上経過した場合にのみ、このテーマを更新します。空欄の場合は既定値を使用します。",
		useDefault: (days: number): string => `既定（${days}）`,
		ownAge: (days: number): string => `（最小経過日数：${days} 日）`,
	},
	pauseUpdatesModal: {
		title: (repository: string): string => `更新を一時停止：${repository}`,
		pause: {
			name: "更新を一時停止",
			desc: "一時停止を解除するまで、BRAT はこの項目を更新しません。",
		},
		exceptionsHeading: "引き続き許可する操作",
		exceptions: {
			startup: {
				name: "起動時の確認",
				desc: "BRAT が起動時に更新を確認するときに更新します。",
			},
			updateAll: {
				name: "すべて更新",
				desc: "すべてを更新するコマンドの対象に含めます。",
			},
			manual: {
				name: "手動での更新",
				desc: "更新ボタンと、単一のプラグインを更新または再インストールするコマンドを引き続き使用できます。",
			},
			notices: {
				name: "通知",
				desc: "更新の確認のみを行ったときの新しいバージョンと、コミュニティストアへの公開を通知します。",
			},
		},
	},
	addBetaPluginModal: {
		buttons: {
			addPlugin: "プラグインを追加",
			changeVersion: "バージョンを変更",
			installing: "インストール中…",
			neverMind: "キャンセル",
			valid: "有効",
			invalid: "無効",
		},
		heading: {
			changePluginVersion: "プラグインのバージョンを変更：",
			githubRepositoryForBetaPlugin: "Beta プラグインの GitHub リポジトリ：",
		},
		repository: {
			label: "リポジトリ",
			placeholder: "リポジトリ（例：https://GitHub.com/githubusername/repository-name）",
			pasteTooltip: "クリップボードから貼り付け",
			enterAddressToValidate: "検証する GitHub リポジトリアドレスを入力してください。",
			addressRequired: "リポジトリアドレスが必要です。",
			validating: "リポジトリアドレスを検証中...",
			noReleasesFound: "エラー：このリポジトリにリリースが見つかりません。",
			notFound:
				"リポジトリが見つかりません。アドレスを確認するか、プライベートリポジトリにアクセスできる有効なトークンを指定してください。",
			accessDenied: "アクセスが拒否されました。個人アクセストークンを確認してください。",
			error: (message: string): string => `エラー：${message}`,
			rateLimitExceeded: (minutes: number): string => `GitHub API のレート制限を超過しました。${minutes} 分後にもう一度お試しください。`,
			rateLimitToast: (message: string): string =>
				`${message} BRAT 設定で個人アクセストークンを追加すると、より高い制限を利用できます。詳しくはドキュメントを参照してください。`,
			gitHubResponseToast: (message: string): string => `${message} `,
		},
		pluginId: {
			label: (id: string): string => `プラグイン ID：${id}`,
			changed: (oldId: string): string => `インストール済みのバージョンの ID（${oldId}）と異なります。`,
			alreadyUsed: (name: string): string => `インストール済みプラグイン ${name} が、すでにこの ID を使用しています。`,
		},
		version: {
			selectVersion: "バージョンを選択",
			selectVersionEllipsis: "バージョンを選択...",
			latestVersion: "最新バージョン",
			prereleaseSuffix: "（プレリリース）",
			releaseTypeName: "リリースの種類",
			releaseTypeDesc:
				"このプラグインでベータ版も受け取るかどうかを選択します。次のバージョンを試すには、安定版が出るまでベータ版をすぐに受け取り、その後は安定版のみに戻す設定を選べます。",
			releaseTypeDefault: (stableOnly: boolean): string => `既定（${stableOnly ? "安定版のみ" : "ベータ版を含む"}）`,
			releaseTypeStable: "安定版のみ",
			releaseTypeBeta: "ベータ版を含む",
			releaseTypeBetaUntilStable: "次の安定版までベータ版",
			useLatestName: "常に最新バージョンを使用",
			useLatestDesc: "このプラグインを最新リリースに保ち、自動的に更新します。オフにすると、一覧から特定のバージョンを固定できます。",
		},
		token: {
			name: "GitHub トークン",
			desc: "「Link…」ボタンから、このリポジトリの GitHub トークンとして使う保存済みシークレットをリンクします（任意）。",
			settingCleared: (repository: string): string => `${repository} のトークン設定をクリアしました`,
			settingUpdated: (repository: string): string => `${repository} のトークン設定を更新しました`,
		},
		enableAfterInstall: "インストール後にプラグインを有効化",
		alreadyInList: "このプラグインはすでに Beta テスト一覧にあります",
	},
	addBetaThemeModal: {
		heading: {
			githubRepositoryForBetaTheme: "Beta テーマの GitHub リポジトリ：",
		},
		alreadyInList: "このテーマはすでに Beta テスト一覧にあります",
	},
	themeMessages: {
		noThemeCssFile: "このリポジトリのルートパスには theme.css または theme-beta.css がないため、インストールできるテーマがありません。",
		noManifestFile: "このリポジトリのルートパスには manifest.json がないため、テーマをインストールできません。",
		unsafeThemeName: (repository: string, themeName: string): string =>
			`${repository}: テーマの manifest に安全でない名前（「${themeName}」）が指定されているため、このテーマはインストールできません。`,
		installed: (themeName: string, repository: string): string => `${repository} からテーマ ${themeName} をインストールしました。`,
		updated: (themeName: string, repository: string): string => `${repository} からテーマ ${themeName} を更新しました。`,
		removed: (repository: string): string =>
			`${repository} を BRAT のテーマ一覧から削除したため、今後は更新されません。ただし、テーマファイル自体は Vault に残ります。削除するには、設定 > 外観 からテーマを削除してください。`,
	},
	addSnippetModal: {
		title: "CSS スニペットを追加",
		address: "GitHub のリンク",
		addressDesc: ".css ファイルへのリンク。リポジトリを入力すると、その .css ファイルから選択できます。",
	},
	pickSnippetsModal: {
		title: "CSS スニペットを選択",
		selectAll: "すべて選択",
		alreadyInList: "すでに一覧にあります",
		add: (count: number): string => `選択した項目を追加 (${count})`,
	},
	snippetMessages: {
		installing: "CSS スニペットをインストールしています",
		installedCount: (installed: number, total: number): string =>
			`インストールして有効にした CSS スニペット：${total} 件中 ${installed} 件`,
		moreProblems: (count: number): string => `その他の問題：${count} 件。開発者コンソールを確認してください。`,
		invalidAddress: "GitHub リポジトリまたは .css ファイルへのリンクではありません。",
		unsafeName: (label: string): string => `${label}: ファイル名が長すぎるか、使用できない文字が含まれています。`,
		alreadyInList: "このスニペットはすでに一覧にあります。",
		sameFileName: (fileName: string, other: string): string =>
			`BRAT はすでに ${fileName} という名前のスニペットを管理しています：${other}。先に一覧から削除してください。`,
		notFound: (label: string): string => `${label} をダウンロードできませんでした。`,
		noCssFiles: (repository: string): string => `${repository} には .css ファイルがありません。`,
		overwriteTitle: "スニペットを上書きしますか？",
		overwrite: (fileName: string, label: string): string =>
			`Vault には ${fileName} という名前の別のスニペットがすでにあります。${label} に置き換えますか？現在の内容は失われます。`,
		overwriteButton: "上書き",
		installed: (label: string): string => `${label} をインストールして有効にしました。`,
		updated: (label: string): string => `${label} を更新しました。`,
		editedLocally: (label: string): string =>
			`${label} には更新がありますが、Vault 内のファイルが変更されているため更新しませんでした。更新するには、BRAT の一覧からスニペットを削除して、もう一度追加してください。`,
		checking: "CSS スニペットの更新を確認しています",
		checked: "すべての CSS スニペットを確認しました。",
		removed: (label: string): string =>
			`${label} を BRAT の一覧から削除したため、今後は更新されません。ファイルは Vault に残ります。無効にするには、設定 > 外観 を開いてください。`,
	},
	versionSuggestModal: {
		title: "バージョンを選択",
		placeholder: (repository: string): string => `${repository} のバージョンを検索`,
		versionLabel: (version: string): string => (version === "latest" ? "最新バージョン" : version),
		instructions: {
			navigateVersions: "バージョンを移動",
			selectVersion: "バージョンを選択",
			dismissModal: "モーダルを閉じる",
		},
		prereleaseSuffix: "（プレリリース）",
	},
} satisfies LocaleStrings;
