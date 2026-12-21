import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

const require = createRequire(path.join(process.cwd(), "package.json"));
const ts = require("typescript") as typeof import("typescript");

test("declarative setting types come from official Obsidian typings, not a local shim", () => {
	const configPath = path.join(process.cwd(), "tsconfig.json");
	const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
	assert.equal(configFile.error, undefined);
	const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, process.cwd());
	const program = ts.createProgram({
		rootNames: [path.join(process.cwd(), "src/ui/SettingsTab.ts"), path.join(process.cwd(), "src/types.d.ts")],
		options: { ...config.options, noEmit: true },
	});
	const settingsSource = program.getSourceFile(path.join(process.cwd(), "src/ui/SettingsTab.ts"));
	assert.ok(settingsSource, "SettingsTab.ts must be part of the TypeScript program");

	let settingDefinitionName: import("typescript").Identifier | undefined;
	for (const statement of settingsSource.statements) {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== "obsidian") continue;
		const bindings = statement.importClause?.namedBindings;
		if (!bindings || !ts.isNamedImports(bindings)) continue;
		const match = bindings.elements.find((element) => element.name.text === "SettingDefinition")?.name;
		if (match) settingDefinitionName = match;
	}
	assert.ok(settingDefinitionName, "SettingsTab must import SettingDefinition from obsidian");

	const checker = program.getTypeChecker();
	const importedSymbol = checker.getSymbolAtLocation(settingDefinitionName);
	assert.ok(importedSymbol, "SettingDefinition must resolve in the TypeScript checker");
	const resolvedSymbol = importedSymbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(importedSymbol) : importedSymbol;
	const declarationFiles = (resolvedSymbol.declarations ?? []).map((declaration) => declaration.getSourceFile().fileName);

	assert.ok(declarationFiles.length > 0, "SettingDefinition must have a declaration");
	assert.ok(
		declarationFiles.every((fileName) =>
			fileName.includes("@obsidian-typings/obsidian-public-1.13.4") || fileName.endsWith("node_modules/obsidian/obsidian.d.ts"),
		),
		`SettingDefinition must be provided only by official Obsidian typings; got: ${declarationFiles.join(", ")}`,
	);
});
