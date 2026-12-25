#!/usr/bin/env node
// @odh:template scripts/odh-vault.mjs v2
/**
 * Disposable Obsidian vaults for e2e runs.
 *
 * Why: Obsidian's built-in Sandbox vault is NOT a clean room. Its reset only
 * fires when you open it from Help → Open Sandbox Vault, and even then it
 * restores the default notes without removing files or plugins you added
 * (forum.obsidian.md/t/restore-sandbox-vault-ii/75886). Real-world dev sandy
 * vaults accumulate other plugins, indexes and 500 MB of cache, so an e2e run
 * there proves less than it claims.
 *
 * This creates a throwaway vault that contains exactly one community plugin —
 * the one under test — registers it with Obsidian, opens it, and tears it down.
 *
 *   node scripts/odh-vault.mjs create  --name odh-e2e-myplugin --plugin my-plugin --artifact build
 *   node scripts/odh-vault.mjs open    --name odh-e2e-myplugin [--timeout 60]
 *   node scripts/odh-vault.mjs status  --name odh-e2e-myplugin
 *   node scripts/odh-vault.mjs destroy --name odh-e2e-myplugin [--restore-previous]
 *   node scripts/odh-vault.mjs list
 *
 * Safety: `create` backs up Obsidian's vault registry before touching it, and
 * every command takes `--no-register` (create a vault on disk without telling
 * Obsidian) so tests can drive it without mutating the user's app state.
 *
 * Vaults are created under `.odh/vaults/<name>` inside the repo (gitignored) so
 * they are easy to inspect and impossible to confuse with a real vault.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const command = argv.find((arg) => !arg.startsWith("--")) ?? "help";
const flag = (name) => argv.includes(`--${name}`);
const option = (name, fallback = null) => {
	const index = argv.indexOf(`--${name}`);
	return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : fallback;
};

const OBSIDIAN_CLI = process.env.OBSIDIAN_CLI || "/usr/local/bin/obsidian";
const REPO_ROOT = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout?.trim() || process.cwd();

/**
 * Where test vaults live. Never inside the repo, never next to real vaults: a
 * directory whose contents are disposable by definition.
 *   macOS   ~/Library/Application Support/obsidian-dev-harness/vaults
 *   Windows %LOCALAPPDATA%\obsidian-dev-harness\vaults
 *   Linux   $XDG_STATE_HOME/obsidian-dev-harness/vaults
 * Override with ODH_VAULT_ROOT (tests do this) or --vault-root.
 */
const SAFE_BASE =
	process.platform === "darwin"
		? path.join(os.homedir(), "Library", "Application Support", "obsidian-dev-harness")
		: process.platform === "win32"
			? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "obsidian-dev-harness")
			: path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "obsidian-dev-harness");

const VAULTS_ROOT = path.resolve(process.env.ODH_VAULT_ROOT || option("vault-root") || path.join(SAFE_BASE, "vaults"));
const MARKER = "odh-test-vault.json";

function die(message) {
	console.error(`odh-vault: ${message}`);
	process.exit(2);
}

const exists = (p) => stat(p).then(() => true, () => false);

/** Where Obsidian keeps its vault registry, per platform. */
function registryPath() {
	if (process.platform === "darwin") {
		return path.join(os.homedir(), "Library", "Application Support", "obsidian", "obsidian.json");
	}
	if (process.platform === "win32") {
		return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "obsidian", "obsidian.json");
	}
	return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "obsidian", "obsidian.json");
}

async function readRegistry() {
	const file = registryPath();
	const text = await readFile(file, "utf8").catch(() => null);
	if (text === null) die(`Obsidian registry not found at ${file} — has Obsidian been launched on this machine?`);
	try {
		return JSON.parse(text);
	} catch {
		die(`Obsidian registry at ${file} is not valid JSON; refusing to touch it`);
	}
}

async function writeRegistry(registry) {
	const file = registryPath();
	// Unique backup per operation: overwriting one .bak means the pre-run state
	// is gone after the second write (create then destroy). Backups live beside
	// the harness, never in the repo.
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const backupDir = path.join(SAFE_BASE, "registry-backups");
	const backup = path.join(backupDir, `obsidian.json.${stamp}.bak`);
	await mkdir(backupDir, { recursive: true });
	await cp(file, backup, { force: true });
	// Atomic: write beside the target, then rename over it. A crash mid-write
	// must never leave a truncated registry behind.
	const temp = `${file}.odh-tmp`;
	await writeFile(temp, JSON.stringify(registry));
	await rename(temp, file);
	return backup;
}

/** The vault the user most recently opened (registry `ts`, newest wins). */
function mostRecentVault(registry) {
	const entries = Object.entries(registry.vaults ?? {});
	if (entries.length === 0) return null;
	entries.sort((a, b) => (b[1].ts ?? 0) - (a[1].ts ?? 0));
	return { id: entries[0][0], ...entries[0][1] };
}

/**
 * Deterministic real-vs-test decision. A vault is a harness test vault only if
 * it lives inside VAULTS_ROOT **and** carries the marker file that `create`
 * writes. Anything else — the user's MASTER vault, a downloaded vault, a
 * directory that merely sits under the root — is treated as real and refused.
 * There is no --force for this: touching a real vault is never acceptable.
 */
function assertManagedVault(dir, action) {
	const root = path.resolve(VAULTS_ROOT);
	const resolved = path.resolve(dir);
	if (resolved !== root && !resolved.startsWith(root + path.sep)) {
		die(`refusing to ${action} ${resolved}: outside the test-vault root (${root})`);
	}
	const markerPath = path.join(resolved, ".obsidian", MARKER);
	if (!existsSync(markerPath)) {
		die(
			`refusing to ${action} ${resolved}: not a harness test vault (no .obsidian/${MARKER}). ` +
				"Existing vaults are never touched.",
		);
	}
}

function findVault(registry, name) {
	// Exact path match inside the test root only. A registry entry pointing
	// anywhere else is somebody's real vault: never looked up, never removed.
	const wanted = safeVaultDir(name);
	const entries = Object.entries(registry.vaults ?? {});
	const exact = entries.find(([, entry]) => entry.path && path.resolve(entry.path) === wanted);
	if (exact) return { id: exact[0], ...exact[1] };
	const collision = entries.find(([, entry]) => path.basename(entry.path ?? "") === name);
	if (collision) {
		die(
			`a different vault is also named "${name}" (${collision[1].path}); refusing to touch it. ` +
				`Use a unique name for the test vault.`,
		);
	}
	return null;
}

function vaultDir(name) {
	return safeVaultDir(name);
}

/** Resolve a vault name to a path that is guaranteed to be inside .odh/vaults. */
function safeVaultDir(name) {
	if (!name || !/^[a-z0-9][a-z0-9._-]*$/i.test(name)) die(`invalid vault name "${name}"`);
	const root = path.resolve(VAULTS_ROOT);
	const dir = path.resolve(root, name);
	if (path.dirname(dir) !== root) die(`refusing to touch ${dir}: outside ${root}`);
	return dir;
}

/** Copy note content (never config) from a seed vault into a fresh vault. */
async function seedContent(vaultPath, seedSpec) {
	let source = seedSpec;
	if (seedSpec === "sandbox") {
		const registry = await readRegistry();
		const sandbox = Object.values(registry.vaults ?? {}).find((entry) =>
			/^obsidian sandbox$/i.test(path.basename(entry.path ?? "")),
		);
		if (!sandbox) die('no vault named "Obsidian Sandbox" in the registry — pass --seed <dir> instead');
		source = sandbox.path;
	}
	source = path.resolve(source);
	if (!(await exists(source))) die(`seed vault not found: ${source}`);
	// Content only: .obsidian holds plugins, themes, caches and workspace state,
	// which is exactly the part that must NOT come along. Huge files (indexes,
	// video attachments) are skipped too — they only slow the run down.
	const SKIP = new Set([".obsidian", ".trash", ".git", "node_modules"]);
	const MAX_BYTES = 25 * 1024 * 1024;
	let copied = 0;
	let skipped = 0;

	async function walk(from, to) {
		for (const entry of await readdir(from, { withFileTypes: true })) {
			if (SKIP.has(entry.name)) continue;
			const src = path.join(from, entry.name);
			const dst = path.join(to, entry.name);
			if (entry.isDirectory()) {
				await mkdir(dst, { recursive: true });
				await walk(src, dst);
				continue;
			}
			const info = await stat(src);
			if (info.size > MAX_BYTES) {
				skipped++;
				continue;
			}
			await cp(src, dst, { force: true });
			copied++;
		}
	}

	await walk(source, vaultPath);
	return { seed: source, copied, skipped };
}

/** A vault that is only this plugin: no themes, no snippets, no other plugins. */
async function create() {
	const name = option("name");
	const pluginId = option("plugin");
	const artifactDir = path.resolve(option("artifact", "build"));
	const reuse = flag("reuse");
	const reset = option("reset", null);
	if (!name || !pluginId) die("create needs --name <vault> and --plugin <plugin-id>");
	if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) die(`invalid vault name "${name}"`);
	if (reset && !["content", "config", "all"].includes(reset)) die('--reset must be content, config or all');

	const dir = vaultDir(name);
	const existed = await exists(dir);
	if (existed) {
		// Ownership, not containment. A directory under the vault root may be a
		// real vault whose root the user pointed here, so the marker decides:
		// without it, replacing or adopting the directory would destroy notes
		// the harness never created. --force is the caller's explicit override.
		if (!existsSync(path.join(dir, ".obsidian", MARKER)) && !flag("force")) {
			die(
				`refusing to replace ${dir}: not a harness test vault (no .obsidian/${MARKER}). ` +
					"Pass --force only if this directory can be replaced.",
			);
		}
	}
	if (existed && !reuse) {
		await rm(dir, { recursive: true, force: true });
	} else if (existed && reset === "all") {
		await rm(dir, { recursive: true, force: true });
	} else if (existed && reset === "content") {
		// Keep .obsidian (settings worth preserving across runs), drop the notes.
		for (const entry of await readdir(dir)) {
			if (entry === ".obsidian") continue;
			await rm(path.join(dir, entry), { recursive: true, force: true });
		}
	} else if (existed && reset === "config") {
		await rm(path.join(dir, ".obsidian"), { recursive: true, force: true });
	}

	const configDir = path.join(dir, ".obsidian", "plugins", pluginId);
	await mkdir(configDir, { recursive: true });
	// The marker is what makes this vault provably disposable. Every mutating
	// command requires it, so a directory that merely sits under the root (or a
	// real vault someone moved there) is never mistaken for a test vault.
	await writeFile(
		path.join(dir, ".obsidian", MARKER),
		JSON.stringify({ harness: "obsidian-dev-harness", vault: name, pluginId, createdAt: new Date().toISOString() }, null, 2),
	);

	// On reuse, keep whatever the previous run left in the vault settings.
	const configExists = await exists(path.join(dir, ".obsidian", "community-plugins.json"));
	if (!configExists) {
		// Only the plugin under test is a community plugin. No themes, no
		// snippets, no leftover CSS: the run starts from Obsidian's own defaults.
		await writeFile(path.join(dir, ".obsidian", "community-plugins.json"), JSON.stringify([pluginId], null, 2));
		await writeFile(
			path.join(dir, ".obsidian", "core-plugins.json"),
			JSON.stringify(
				{ "file-explorer": true, switcher: true, "global-search": false, graph: false, canvas: false, "command-palette": true },
				null,
				2,
			),
		);
		await writeFile(path.join(dir, ".obsidian", "appearance.json"), JSON.stringify({ cssTheme: "" }, null, 2));
		await writeFile(path.join(dir, ".obsidian", "app.json"), JSON.stringify({ alwaysUpdateLinks: true }, null, 2));
	} else {
		// Never silently drop another plugin from a persistent vault, but make it
		// visible: the vault is only pristine while this list has one entry.
		const enabled = JSON.parse(await readFile(path.join(dir, ".obsidian", "community-plugins.json"), "utf8").catch(() => "[]"));
		if (!enabled.includes(pluginId)) {
			enabled.push(pluginId);
			await writeFile(path.join(dir, ".obsidian", "community-plugins.json"), JSON.stringify(enabled, null, 2));
		}
	}

	for (const file of ["main.js", "manifest.json", "styles.css"]) {
		const source = path.join(artifactDir, file);
		if (!(await exists(source))) {
			if (file === "main.js" || file === "manifest.json") die(`missing build artifact ${source} — build first`);
			// A reused vault keeps whatever the previous build installed. A
			// stylesheet this build no longer ships would otherwise be loaded
			// instead of the current artifact set.
			await rm(path.join(configDir, file), { force: true });
			continue;
		}
		await cp(source, path.join(configDir, file));
	}

	let seeded = null;
	const seedSpec = option("seed", null);
	if (seedSpec) {
		// Seed only into an empty vault: re-seeding a persistent vault would
		// resurrect files the user deliberately deleted.
		const hasContent = (await readdir(dir)).some((entry) => entry !== ".obsidian");
		if (!hasContent) seeded = await seedContent(dir, seedSpec);
		else seeded = { skippedSeed: true, reason: "vault already has content" };
	} else if (!existed) {
		// A single note keeps the file explorer and any "active file" logic happy.
		await writeFile(path.join(dir, "welcome.md"), "# Test vault\n\nCreated by obsidian-dev-harness for e2e runs.\n");
	}

	let registered = null;
	if (!flag("no-register")) {
		const registry = await readRegistry();
		const existing = findVault(registry, name);
		const id = existing?.id ?? crypto.randomBytes(8).toString("hex");
		registry.vaults = registry.vaults ?? {};
		registry.vaults[id] = { path: dir, ts: Date.now(), open: false };
		const backup = await writeRegistry(registry);
		registered = { id, registryBackup: backup };
		// The app reads obsidian.json only at launch, so introduce the vault to it
		// now: restart once here rather than fail later inside the run.
		registered.visible = (await ensureVisible(name)).visible;
	}

	console.log(JSON.stringify({ name, path: dir, pluginId, reused: existed && reuse, seeded, registered }, null, 2));
}

/** Wipe a persistent vault's content, or its config, without losing the vault. */
async function reset() {
	const name = option("name");
	if (!name) die("reset needs --name <vault>");
	const dir = vaultDir(name);
	const what = flag("all") ? "all" : flag("config") ? "config" : "content";
	if (what === "all") {
		// "all" means the vault itself: deregister and delete rather than leaving
		// an empty directory that Obsidian still lists.
		if (await exists(dir)) {
			assertManagedVault(dir, "delete the vault");
			await rm(dir, { recursive: true, force: true });
		}
		const registry = await readRegistry();
		const entry = findVault(registry, name);
		if (entry) {
			delete registry.vaults[entry.id];
			await writeRegistry(registry);
		}
		console.log(JSON.stringify({ name, path: dir, reset: what, deregistered: Boolean(entry) }, null, 2));
		return;
	}
	if (!(await exists(dir))) die(`no vault at ${dir}`);
	assertManagedVault(dir, `reset the vault's ${what}`);
	if (what === "config") {
		// Keep the marker: it is what lets a later destroy clean this vault up.
		// Losing it turns a disposable vault into an unmanageable directory.
		const markerPath = path.join(dir, ".obsidian", MARKER);
		const marker = existsSync(markerPath) ? await readFile(markerPath, "utf8") : null;
		await rm(path.join(dir, ".obsidian"), { recursive: true, force: true });
		if (marker !== null) {
			await mkdir(path.join(dir, ".obsidian"), { recursive: true });
			await writeFile(markerPath, marker);
		}
	} else {
		for (const entry of await readdir(dir)) {
			if (entry === ".obsidian") continue;
			await rm(path.join(dir, entry), { recursive: true, force: true });
		}
	}
	console.log(JSON.stringify({ name, path: dir, reset: what }, null, 2));
}

/** True once the running app lists the vault (it caches obsidian.json). */
async function waitRegistered(name, timeout = 15_000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		const probe = spawnSync(OBSIDIAN_CLI, ["vaults"], { encoding: "utf8", timeout: 8_000, killSignal: "SIGKILL" });
		const names = (probe.stdout ?? "").split("\n").map((line) => line.trim());
		if (names.includes(name)) return true;
		await new Promise((resolve) => setTimeout(resolve, 400));
	}
	return false;
}

/**
 * Make the app aware of a vault registered on disk.
 *
 * Obsidian reads obsidian.json once, at launch: a vault registered afterwards
 * is invisible to it, and `obsidian://open?path=` then raises a "Vault not
 * found" modal that blocks every later CLI call. The CLI has no vault-create
 * command, but it does have `restart`, which reloads the registry. Restart is
 * the only way to introduce a vault without the user touching the app.
 */
async function ensureVisible(name, { allowRestart = true } = {}) {
	if (await waitRegistered(name, 6_000)) return { visible: true, restarted: false };
	if (!allowRestart) return { visible: false, restarted: false };
	const restarted = spawnSync(OBSIDIAN_CLI, ["restart"], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
	if (restarted.status !== 0) return { visible: false, restarted: false, error: restarted.stderr };
	const visible = await waitRegistered(name, 45_000);
	return { visible, restarted: true };
}

/** Open a vault by path and wait until the CLI reports it as active. */
async function switchTo(activeName, dir, timeout = 60) {
	const uri = `obsidian://open?path=${encodeURIComponent(dir)}`;
	const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
	const args = process.platform === "win32" ? ["/c", "start", "", uri] : [uri];
	// Obsidian reads obsidian.json at launch and matches `?path=` against that
	// list. A vault registered after the app started is unknown to it, and
	// `obsidian://open?path=` then raises a "Vault not found" modal that blocks
	// every later CLI call. Check first; failing here costs a re-run, not the app.
	if (!(await waitRegistered(activeName, 6_000))) {
		const ensured = await ensureVisible(activeName);
		if (!ensured.visible) {
			die(
				`Obsidian does not list vault "${activeName}" and a restart did not make it appear ` +
					`(${ensured.error ?? "no error reported"}). The vault exists at ${dir}. ` +
					"Nothing was opened, so no dialog was raised.",
			);
		}
	}
	// Every external call gets a timeout: a stuck CLI (Obsidian showing a
	// dialog, or mid-switch) must not hang the whole run.
	const launched = spawnSync(opener, args, { encoding: "utf8", timeout: 15_000, killSignal: "SIGKILL" });
	if (launched.status !== 0) die(`could not open ${uri}: ${launched.stderr || launched.status}`);

	// Obsidian needs a moment to switch vaults; poll the CLI rather than sleep.
	const deadline = Date.now() + timeout * 1000;
	let last = "";
	while (Date.now() < deadline) {
		const probe = spawnSync(OBSIDIAN_CLI, [`vault=${activeName}`, "vault", "info=path"], {
			encoding: "utf8",
			timeout: 10_000,
		});
		last = (probe.stdout ?? "").trim();
		if (last.includes(dir)) return true;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	return { timeout: true, last };
}

/** Open the vault through Obsidian's URI scheme and wait until the CLI sees it. */
async function open() {
	const name = option("name");
	const timeout = Number(option("timeout", "60"));
	if (!name) die("open needs --name <vault>");
	const dir = vaultDir(name);
	if (!(await exists(dir))) die(`no vault at ${dir} — run create first`);
	assertManagedVault(dir, "open the vault");
	const result = await switchTo(name, dir, timeout);
	if (result !== true) {
		die(
			`vault "${name}" did not become active within ${timeout}s.\n` +
				`Is Obsidian running and is the Obsidian CLI enabled (Settings → General → CLI)?\n` +
				`last CLI output: ${String(result.last).split("\n").slice(0, 3).join(" | ")}`,
		);
	}
	console.log(JSON.stringify({ name, path: dir, opened: true }, null, 2));
}

async function status() {
	const name = option("name");
	if (!name) die("status needs --name <vault>");
	const dir = vaultDir(name);
	const registry = await readRegistry();
	const entry = findVault(registry, name);
	const plugins = await readdir(path.join(dir, ".obsidian", "plugins")).catch(() => []);
	console.log(
		JSON.stringify(
			{ name, path: dir, exists: await exists(dir), registered: Boolean(entry), pluginFolders: plugins },
			null,
			2,
		),
	);
}

async function destroy() {
	const name = option("name");
	if (!name) die("destroy needs --name <vault>");
	const dir = vaultDir(name);
	if (await exists(dir)) assertManagedVault(dir, "delete the vault");
	// A machine that never launched Obsidian has no registry, and that is no
	// reason to refuse cleanup: nothing is registered, so nothing needs
	// deregistering. The directory is still removed, and only if it is ours.
	const registry = (await exists(registryPath())) ? await readRegistry() : { vaults: {} };
	const entry = findVault(registry, name);

	// Pick the vault the user was in BEFORE this run started: newest `ts`, and
	// never the managed vault itself (create stamped it with Date.now()).
	const candidates = Object.entries(registry.vaults ?? {})
		.filter(([id, candidate]) => id !== entry?.id && path.resolve(candidate.path ?? "/") !== dir)
		.sort((a, b) => (b[1].ts ?? 0) - (a[1].ts ?? 0));
	const previous = entry && flag("restore-previous") && candidates.length ? candidates[0][1] : null;

	// Switch FIRST. Deleting the directory Obsidian is displaying leaves it
	// pointing at nothing, and the next CLI command fails in confusing ways.
	if (previous) {
		const switched = await switchTo(path.basename(previous.path), previous.path, 30);
		if (switched !== true) {
			die(
				`could not switch Obsidian back to ${previous.path} before deleting ${name}.\n` +
					"The vault is still registered and its files are untouched. Close Obsidian, or rerun with --force.",
			);
		}
	} else if (entry && !flag("force")) {
		die(
			`no other vault to switch to before deleting "${name}". ` +
				"Register another vault, or pass --force to delete anyway while Obsidian has it open.",
		);
	}

	if (entry) {
		delete registry.vaults[entry.id];
		await writeRegistry(registry);
	}
	if (!flag("keep-files")) await rm(dir, { recursive: true, force: true });
	// The app keeps listing a vault whose files are gone until it relaunches,
	// and a later `open` on that stale entry raises a blocking dialog. Relaunch
	// once so the list matches the disk again.
	let cleared = false;
	if (entry && (await waitRegistered(name, 1_500))) {
		spawnSync(OBSIDIAN_CLI, ["restart"], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
		await new Promise((resolve) => setTimeout(resolve, 4_000));
		cleared = !(await waitRegistered(name, 5_000));
	}
	console.log(
		JSON.stringify(
			{ name, deregistered: Boolean(entry), removed: !flag("keep-files"), reopened: previous?.path ?? null, cleared },
			null,
			2,
		),
	);
}

async function list() {
	const registry = await readRegistry();
	const rows = Object.entries(registry.vaults ?? {}).map(([id, entry]) => ({
		id,
		name: path.basename(entry.path ?? ""),
		path: entry.path,
		ts: entry.ts ?? null,
	}));
	console.log(JSON.stringify(rows, null, 2));
}

switch (command) {
	case "create":
		await create();
		break;
	case "open":
		await open();
		break;
	case "status":
		await status();
		break;
	case "reset":
		await reset();
		break;
	case "destroy":
		await destroy();
		break;
	case "list":
		await list();
		break;
	default:
		console.log(
			"odh-vault <create|open|status|reset|destroy|list> --name <vault> [--plugin <id>] [--artifact dir]\n" +
				"          [--seed <dir|sandbox>] [--reuse] [--reset content|config|all]\n" +
				"          [--no-register] [--restore-previous] [--keep-files]",
		);
}