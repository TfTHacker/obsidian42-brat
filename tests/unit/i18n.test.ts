import { strict as assert } from "node:assert";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { getTranslations } from "../../src/i18n";
import { en } from "../../src/i18n/locales/en";

type LocaleTree = Record<string, unknown>;

function flatten(tree: LocaleTree, prefix = ""): Map<string, unknown> {
	const leaves = new Map<string, unknown>();
	for (const [key, value] of Object.entries(tree)) {
		const keyPath = prefix ? `${prefix}.${key}` : key;
		if (value && typeof value === "object" && !Array.isArray(value)) {
			for (const [nestedKey, nestedValue] of flatten(value as LocaleTree, keyPath)) {
				leaves.set(nestedKey, nestedValue);
			}
		} else {
			leaves.set(keyPath, value);
		}
	}
	return leaves;
}

const english = flatten(en as unknown as LocaleTree);
const localeDir = path.resolve(process.cwd(), "src/i18n/locales");
const localeCodes = readdirSync(localeDir)
	.filter((name) => name.endsWith(".ts"))
	.map((name) => name.slice(0, -".ts".length))
	.sort();

test("locale registry resolves every locale file", () => {
	assert.ok(localeCodes.includes("en"), "the English locale file is missing");
	for (const code of localeCodes) {
		if (code === "en") continue;
		assert.notEqual(
			getTranslations(code),
			en,
			`${code}.ts is not registered in src/i18n/index.ts`,
		);
	}
});

test("every locale defines the same keys as English", () => {
	const failures: Record<string, { missing: string[]; extra: string[] }> = {};
	for (const code of localeCodes) {
		const keys = flatten(getTranslations(code) as unknown as LocaleTree);
		const missing = [...english.keys()].filter((key) => !keys.has(key)).sort();
		const extra = [...keys.keys()].filter((key) => !english.has(key)).sort();
		if (missing.length > 0 || extra.length > 0) failures[code] = { missing, extra };
	}
	assert.deepEqual(failures, {});
});

test("every locale value matches the English value type and is non-empty", () => {
	const failures: string[] = [];
	for (const code of localeCodes) {
		for (const [key, value] of flatten(getTranslations(code) as unknown as LocaleTree)) {
			const expected = english.get(key);
			if (typeof value !== typeof expected) {
				failures.push(`${code}.${key}: expected ${typeof expected}, got ${typeof value}`);
			} else if (typeof value === "string" && value.trim().length === 0) {
				failures.push(`${code}.${key}: empty string`);
			}
		}
	}
	assert.deepEqual(failures, []);
});

test("locale resolution handles exact codes, aliases, and fallback", () => {
	assert.equal(getTranslations("en"), en);
	assert.equal(getTranslations("DE"), getTranslations("de"));
	assert.equal(getTranslations("zh-hans"), getTranslations("zh-cn"));
	assert.equal(getTranslations("pt"), getTranslations("pt-br"));
	assert.equal(getTranslations("pt_BR"), getTranslations("pt-br"));
	assert.equal(getTranslations("de-AT"), getTranslations("de"));
	assert.equal(getTranslations("zz"), en);
});
