import { globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
	globalIgnores([
		"node_modules",
		"build",
		"main.js",
		"esbuild.config.mjs",
		"versions.json",
		"package.json",
		"package-lock.json",
		"tsconfig.json",
		// Test harness: headless unit tests import an esbuild-aliased
		// `obsidian` mock, and the e2e/unit runners are plain Node scripts.
		"tests",
		"scripts",
	]),
	{
		languageOptions: {
			globals: {
				...globals.browser,
			},
			parserOptions: {
				projectService: {
					allowDefaultProject: ["eslint.config.mts", "manifest.json"],
				},
				tsconfigRootDir: import.meta.dirname,
				extraFileExtensions: [".json"],
			},
		},
	},
	...obsidianmd.configs.recommended,
	{
		rules: {
			"obsidianmd/ui/sentence-case": [
				"warn",
				{
					acronyms: ["BRAT"],
					brands: ["BRAT", "TFTHacker", "johannrichard"],
				},
			],
		},
	},
);
