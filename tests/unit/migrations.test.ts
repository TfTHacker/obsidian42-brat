import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { App } from "obsidian";
import { migrateTokensToSecretStorage } from "../../src/migrations";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";

interface FakeAdapter {
	read: (path: string) => Promise<string>;
	write: (path: string, data: string) => Promise<void>;
}

interface FakeAppOptions {
	read?: FakeAdapter["read"];
	write?: FakeAdapter["write"];
}

function makeFakeApp(options: FakeAppOptions = {}): {
	app: App;
	files: Map<string, string>;
	secrets: Map<string, string>;
} {
	const files = new Map<string, string>();
	const secrets = new Map<string, string>();
	const adapter: FakeAdapter = {
		read:
			options.read ??
			(async (path: string) => {
				if (files.has(path)) return files.get(path) as string;
				throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
			}),
		write:
			options.write ??
			(async (path: string, data: string) => {
				files.set(path, data);
			}),
	};
	const app = {
		vault: { adapter },
		secretStorage: {
			listSecrets(): string[] {
				return [...secrets.keys()];
			},
			getSecret(name: string): string | null {
				return secrets.has(name) ? (secrets.get(name) as string) : null;
			},
			setSecret(name: string, value: string): void {
				secrets.set(name, value);
			},
		},
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as unknown as App;
	return { app, files, secrets };
}

function makeSettings(): Settings {
	return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
}

const PLUGIN_DIR = ".obsidian/plugins/obsidian42-brat";

test("migrates the global token to brat-gh-global", async () => {
	const { app, secrets } = makeFakeApp();
	const settings = makeSettings();
	settings.personalAccessToken = "ghp_global_value";
	let saved = 0;
	await migrateTokensToSecretStorage(
		app,
		settings,
		async () => {
			saved++;
		},
		PLUGIN_DIR,
	);
	assert.equal(settings.globalTokenName, "brat-gh-global");
	assert.equal(settings.personalAccessToken, "");
	assert.equal(secrets.get("brat-gh-global"), "ghp_global_value");
	assert.ok(saved >= 1);
});

test("normalizes a per-repo token id to lowercase-dashed (<=64 chars)", async () => {
	const { app, secrets } = makeFakeApp();
	const settings = makeSettings();
	settings.pluginSubListFrozenVersion = [
		{ repo: "Owner/Repo.Name_With Space", version: "latest", token: "ghp_xyz" },
	];
	await migrateTokensToSecretStorage(app, settings, async () => {}, PLUGIN_DIR);
	const key = [...secrets.keys()][0];
	assert.match(key, /^[a-z0-9-]+$/);
	assert.ok(key.length <= 64);
	assert.equal(key, "brat-gh-owner-repo-name-with-space");
	const frozen = settings.pluginSubListFrozenVersion[0];
	assert.equal(frozen.tokenName, key);
	assert.equal(frozen.token, undefined);
});

test("reuses an existing secret with the same value (dedupe)", async () => {
	const { app, secrets } = makeFakeApp();
	secrets.set("existing-secret", "ghp_shared_value");
	const settings = makeSettings();
	settings.personalAccessToken = "ghp_shared_value";
	await migrateTokensToSecretStorage(app, settings, async () => {}, PLUGIN_DIR);
	assert.equal(settings.globalTokenName, "existing-secret");
	assert.equal(secrets.get("existing-secret"), "ghp_shared_value");
	assert.equal(secrets.has("brat-gh-global"), false);
});

test("an applied migration log prevents a rerun", async () => {
	const { app, files } = makeFakeApp();
	files.set(
		`${PLUGIN_DIR}/brat-migrations.json`,
		JSON.stringify({ appliedMigrations: ["tokens-to-secretstorage-v1"] }),
	);
	const settings = makeSettings();
	settings.personalAccessToken = "ghp_abc";
	let saved = 0;
	await migrateTokensToSecretStorage(
		app,
		settings,
		async () => {
			saved++;
		},
		PLUGIN_DIR,
	);
	assert.equal(saved, 0);
	assert.equal(settings.personalAccessToken, "ghp_abc");
});

test("no tokens means no saveSettings call", async () => {
	const { app } = makeFakeApp();
	const settings = makeSettings();
	let saved = 0;
	await migrateTokensToSecretStorage(
		app,
		settings,
		async () => {
			saved++;
		},
		PLUGIN_DIR,
	);
	assert.equal(saved, 0);
});

test("malformed migration log JSON is rebuilt and tokens migrate safely", async () => {
	const { app, files, secrets } = makeFakeApp();
	const logPath = `${PLUGIN_DIR}/brat-migrations.json`;
	files.set(logPath, "{not valid JSON");
	const settings = makeSettings();
	settings.personalAccessToken = "ghp_after_bad_log";
	let saved = 0;

	await migrateTokensToSecretStorage(
		app,
		settings,
		async () => {
			saved++;
		},
		PLUGIN_DIR,
	);

	assert.equal(saved, 1);
	assert.equal(settings.globalTokenName, "brat-gh-global");
	assert.equal(settings.personalAccessToken, "");
	assert.equal(secrets.get("brat-gh-global"), "ghp_after_bad_log");
	assert.deepEqual(JSON.parse(files.get(logPath) as string), {
		appliedMigrations: ["tokens-to-secretstorage-v1"],
	});
});

test("migration log write failures are swallowed and logged after token migration", async (t) => {
	const consoleError = t.mock.method(console, "error", () => {});
	const { app, files, secrets } = makeFakeApp({
		write: async () => {
			throw new Error("disk full");
		},
	});
	const settings = makeSettings();
	settings.personalAccessToken = "ghp_survives_log_failure";
	let saved = 0;

	await migrateTokensToSecretStorage(
		app,
		settings,
		async () => {
			saved++;
		},
		PLUGIN_DIR,
	);

	assert.equal(saved, 1);
	assert.equal(settings.globalTokenName, "brat-gh-global");
	assert.equal(settings.personalAccessToken, "");
	assert.equal(
		secrets.get("brat-gh-global"),
		"ghp_survives_log_failure",
	);
	assert.equal(files.has(`${PLUGIN_DIR}/brat-migrations.json`), false);
	assert.equal(consoleError.mock.calls.length, 1);
	assert.match(
		String(consoleError.mock.calls[0].arguments[0]),
		/Failed to mark migration tokens-to-secretstorage-v1 complete/,
	);
});

test("long repository names produce a truncated secret id without a trailing dash", async () => {
	const { app, secrets } = makeFakeApp();
	const settings = makeSettings();
	settings.pluginSubListFrozenVersion = [
		{
			repo: `Owner/${"a".repeat(80)}`,
			version: "latest",
			token: "ghp_long_repo",
		},
	];

	await migrateTokensToSecretStorage(app, settings, async () => {}, PLUGIN_DIR);

	const expectedKey = `brat-gh-owner-${"a".repeat(50)}`;
	assert.equal(expectedKey.length, 64);
	assert.equal(settings.pluginSubListFrozenVersion[0].tokenName, expectedKey);
	assert.equal(settings.pluginSubListFrozenVersion[0].token, undefined);
	assert.equal(secrets.get(expectedKey), "ghp_long_repo");
	assert.equal(expectedKey.endsWith("-"), false);
});

test("a failed settings save leaves no completion marker and can be retried", async (t) => {
	t.mock.method(console, "error", () => {});
	const { app, files, secrets } = makeFakeApp();
	const firstSettings = makeSettings();
	firstSettings.personalAccessToken = "ghp_retry_after_save_failure";
	const logPath = `${PLUGIN_DIR}/brat-migrations.json`;

	await migrateTokensToSecretStorage(
		app,
		firstSettings,
		async () => {
			throw new Error("settings write failed");
		},
		PLUGIN_DIR,
	);

	assert.equal(files.has(logPath), false);
	assert.equal(
		secrets.get("brat-gh-global"),
		"ghp_retry_after_save_failure",
	);

	// A failed save means persisted settings still contain the legacy token on reload.
	const reloadedSettings = makeSettings();
	reloadedSettings.personalAccessToken = "ghp_retry_after_save_failure";
	let saved = 0;
	await migrateTokensToSecretStorage(
		app,
		reloadedSettings,
		async () => {
			saved++;
		},
		PLUGIN_DIR,
	);

	assert.equal(saved, 1);
	assert.equal(reloadedSettings.globalTokenName, "brat-gh-global");
	assert.equal(reloadedSettings.personalAccessToken, "");
	assert.equal(secrets.size, 1);
	assert.deepEqual(JSON.parse(files.get(logPath) as string), {
		appliedMigrations: ["tokens-to-secretstorage-v1"],
	});
});
