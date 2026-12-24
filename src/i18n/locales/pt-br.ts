import type { LocaleStrings } from "./en";

export const ptBr = {
	common: {
		and: " e ",
		promotional: {
			learnMore: "Saiba mais sobre o meu trabalho em:",
		},
	},
	settings: {
		general: {
			autoEnablePluginsAfterInstallation: {
				name: "Ativar plugins automaticamente após a instalação",
				desc: 'Se ativado, os plugins beta serão ativados automaticamente após a instalação por padrão. Observação: você pode mudar essa opção para cada plugin no formulário "Adicionar plugin".',
			},
			autoUpdatePluginsAtStartup: {
				name: "Atualizar plugins automaticamente ao iniciar",
				desc: "Se ativado, o BRAT verificará se há atualizações para todos os plugins beta sempre que o Obsidian for iniciado. Observação: isso não atualiza plugins com versão congelada.",
			},
			autoUpdateThemesAtStartup: {
				name: "Atualizar temas automaticamente ao iniciar",
				desc: "Se ativado, o BRAT verificará se há atualizações para todos os temas beta sempre que o Obsidian for iniciado.",
			},
			selectLatestPluginVersionByDefault: {
				name: "Selecionar a versão mais recente do plugin por padrão",
				desc: "Se ativado, a versão mais recente será selecionada por padrão ao adicionar um novo plugin.",
			},
			allowIncompatiblePlugins: {
				name: "Permitir plugins incompatíveis",
				desc: "Se ativado, será possível instalar plugins que exigem versões mais recentes do Obsidian. Também permite instalar em dispositivos móveis plugins exclusivos para computador.",
			},
		},
		monitoring: {
			heading: "Monitoramento",
			enableNotifications: {
				name: "Ativar notificações",
				desc: "O BRAT exibirá notificações sobre suas diversas atividades. Desative para não receber notificações.",
			},
			enableLogging: {
				name: "Ativar registro de log",
				desc: "As atualizações de plugins serão registradas no arquivo de log.",
			},
			bratLogFileLocation: {
				name: "Local do arquivo de log do BRAT",
				desc: "Os logs serão salvos neste arquivo. Não adicione .md ao nome do arquivo.",
				placeholder: "Exemplo: BRAT-log",
			},
			enableVerboseLogging: {
				name: "Ativar log detalhado",
				desc: "Inclui muito mais informações no log.",
			},
			debuggingMode: {
				name: "Modo de depuração",
				desc: "Registra no console um volume enorme de informações. Pode ser usado para solução de problemas e desenvolvimento.",
			},
		},
		githubPersonalAccessToken: {
			heading: "Token de acesso pessoal do GitHub",
			personalAccessToken: {
				name: "Token de acesso pessoal",
				desc: {
					prependText:
						"Defina um token de acesso pessoal para aumentar os limites de requisições a repositórios públicos no GitHub. Você pode criar um nas ",
					linkText: "configurações da sua conta do GitHub",
					appendText: " e depois adicioná-lo aqui. Consulte a documentação para mais detalhes.",
				},
			},
			clearPersonalAccessToken: "Limpar token de acesso pessoal",
			validate: "Validar",
		},
		betaPluginList: {
			heading: "Lista de plugins beta",
			filterPlaceholder: "Filtrar plugins",
			description: {
				intro:
					'A seguir está a lista de plugins beta adicionados pelo comando "Add a beta plugin for testing". Você pode adicionar a versão mais recente ou uma versão congelada. Uma versão congelada é uma versão específica de um plugin, com base na tag de lançamento.',
				editAndRemove:
					'Clique no botão "editar" ao lado de um plugin para alterar a versão instalada. Clique no botão "X" ao lado de um plugin para removê-lo da lista.',
				noteLabel: "Observação: ",
				noteText: "Remover da lista não exclui o plugin. Para excluí-lo, use a aba Plugins da comunidade nas configurações.",
			},
			addBetaPlugin: "Adicionar plugin beta",
			trackedVersion: (version: string, frozen: boolean): string => ` Versão acompanhada: ${version} ${frozen ? "(congelada)" : ""}`,
			incompatible: " (incompatível)",
			secretMissing: (secretName: string): string => ` Segredo não definido ou vazio: ${secretName}`,
			secretMissingTitle:
				"O nome do token está configurado, mas o segredo não foi encontrado. Adicione o segredo ou atualize a configuração do plugin.",
			secretMissingTooltip: (secretName: string): string =>
				`Segredo não encontrado: ${secretName}. Adicione o segredo ou atualize a configuração do plugin.`,
			checkAndUpdatePlugin: "Verificar e atualizar plugin",
			changeVersionAndUpdateSettings: "Alterar versão e atualizar configurações",
			removeThisBetaPlugin: "Remover este plugin beta",
			confirmRemoval: "Clique mais uma vez para confirmar a remoção",
			copyPluginIdentifier: "Copiar identificador do plugin",
		},
		betaThemeList: {
			heading: "Lista de temas beta",
			addBetaTheme: "Adicionar tema beta",
			filterPlaceholder: "Filtrar temas",
			deleteThisBetaTheme: "Excluir este tema beta",
			confirmRemoval: "Clique mais uma vez para confirmar a remoção",
			copyThemeIdentifier: "Copiar identificador do tema",
		},
		copyIdentifier: {
			copied: (identifier: string): string => `Copiado: ${identifier}`,
			failed: "Não foi possível copiar o identificador. Verifique as permissões da área de transferência.",
		},
	},
	addBetaPluginModal: {
		buttons: {
			addPlugin: "Adicionar plugin",
			changeVersion: "Alterar versão",
			installing: "Instalando …",
			neverMind: "Deixar para lá",
			valid: "Válido",
			invalid: "Inválido",
		},
		heading: {
			changePluginVersion: "Alterar versão do plugin: ",
			githubRepositoryForBetaPlugin: "Repositório do GitHub do plugin beta:",
		},
		repository: {
			label: "Repositório",
			placeholder: "Repositório (exemplo: https://GitHub.com/githubusername/repository-name)",
			enterAddressToValidate: "Insira o endereço de um repositório do GitHub para validá-lo.",
			addressRequired: "O endereço do repositório é obrigatório.",
			validating: "Validando o endereço do repositório...",
			noReleasesFound: "Erro: nenhum lançamento encontrado neste repositório.",
			notFound: "Repositório não encontrado. Verifique o endereço ou forneça um token válido para acessar um repositório privado.",
			accessDenied: "Acesso negado. Verifique o seu token de acesso pessoal.",
			error: (message: string): string => `Erro: ${message}`,
			rateLimitExceeded: (minutes: number): string =>
				`Limite de requisições da API do GitHub excedido. Tente novamente em ${minutes} minutos.`,
			rateLimitToast: (message: string): string =>
				`${message} Considere adicionar um token de acesso pessoal nas configurações do BRAT para ter limites maiores. Consulte a documentação para mais detalhes.`,
			gitHubResponseToast: (message: string): string => `${message} `,
		},
		version: {
			selectVersion: "Selecione uma versão",
			selectVersionEllipsis: "Selecione uma versão...",
			latestVersion: "Versão mais recente",
			prereleaseSuffix: "(Pré-lançamento)",
		},
		token: {
			name: "Token do GitHub",
			desc: "Selecione um segredo para usar como token deste repositório (opcional)",
			settingCleared: (repository: string): string => `Configuração de token removida para ${repository}`,
			settingUpdated: (repository: string): string => `Configuração de token atualizada para ${repository}`,
		},
		enableAfterInstall: "Ativar após instalar o plugin",
		alreadyInList: "Este plugin já está na lista de testes beta",
	},
	addBetaThemeModal: {
		heading: {
			githubRepositoryForBetaTheme: "Repositório do GitHub do tema beta:",
		},
		alreadyInList: "Este tema já está na lista de testes beta",
	},
	themeMessages: {
		noThemeCssFile: "Não há um arquivo theme.css ou theme-beta.css na raiz deste repositório, portanto não há tema para instalar.",
		noManifestFile: "Não há um arquivo manifest.json na raiz deste repositório, portanto o tema não pode ser instalado.",
		installed: (themeName: string, repository: string): string => `Tema ${themeName} instalado de ${repository}. `,
		updated: (themeName: string, repository: string): string => `Tema ${themeName} atualizado de ${repository}.`,
		removed: (repository: string): string =>
			`${repository} foi removido da lista de temas do BRAT e não será mais atualizado. No entanto, os arquivos do tema ainda existem no cofre. Para removê-los, vá em Configurações > Aparência e remova o tema.`,
	},
	versionSuggestModal: {
		title: "Selecione uma versão",
		placeholder: (repository: string): string => `Digite para buscar uma versão de ${repository}`,
		versionLabel: (version: string): string => version,
		instructions: {
			navigateVersions: "Navegar pelas versões",
			selectVersion: "Selecionar versão",
			dismissModal: "Fechar janela",
		},
		prereleaseSuffix: "(Pré-lançamento)",
	},
} satisfies LocaleStrings;
