// @odh:template tests/e2e/run-obsidian-cli.mjs v6
/**
 * E2E checks for the plugin against a LIVE Obsidian instance, driven through the
 * Obsidian CLI (`obsidian`). This is layer 2 of the harness: only behaviour that
 * needs a real app belongs here — plugin load, command registration,
 * settings/modal DOM, persistence, behaviour across a reload.
 *
 * HARD RULES (do not relax these):
 *   1. Only the vault named in `.obsidian-dev-harness.json` (`e2e.vault`) is ever
 *      touched. The script aborts if the resolved vault basename differs.
 *   1. This harness never touches an existing vault. It creates a marked test
 *      vault under the harness root and runs there. The default persistent mode
 *      keeps that vault between runs; `ephemeral` deletes it afterwards.
 *   2. The CLI exits 0 even on failure, so every command's output is inspected:
 *      a line matching /^\s*Error:/ is a failure.
 *   3. This never runs in CI. It needs desktop Obsidian.
 *
 * Usage:
 *   npm run test:e2e                 # no network
 *   npm run test:e2e -- --network    # additionally exercise a live fetch
 *
 * Extend WITHOUT editing this file: add `tests/e2e/checks/*.mjs` exporting
 * `checks: [{ name, run(ctx) }]`. They run after the built-in checks, so an
 * upgrade of this template can never clobber your assertions.
 */
import { spawnSync } from "node:child_process";
import { readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(HERE, "..", "..");
const OBSIDIAN = process.env.OBSIDIAN_CLI || "/usr/local/bin/obsidian";

const NETWORK_OPT_IN = process.argv.includes("--network");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class HarnessError extends Error {}

/** Assertion / environment failure: ends the run, exit code 1. */
function fail(message) {
	throw new HarnessError(message);
}

function assertEqual(actual, expected, message) {
	if (actual !== expected) {
		fail(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
	}
}

// --- CLI helpers ----------------------------------------------------------
// `config` is filled in below; these helpers read it at call time.

/** `vault=` must be the first argument, otherwise the CLI ignores the scope. */
function vaultCli(command, ...params) {
	const started = Date.now();
	const result = spawnSync(OBSIDIAN, [`vault=${vaultName}`, command, ...params], {
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
		// A wedged CLI (app showing a modal) ignores SIGTERM; SIGKILL is the only
		// signal that ends it, and without a timeout spawnSync blocks forever.
		timeout: 60_000,
		killSignal: "SIGKILL",
	});
	if (process.env.ODH_TRACE) {
		console.error(`[cli ${Date.now() - started}ms] ${command} ${params.join(" ")} → code ${result.status}`);
	}
	if (result.signal === "SIGKILL") fail(`obsidian ${command} did not answer within 60s (app busy?)`);
	return {
		stdout: (result.stdout ?? "").trimEnd(),
		stderr: (result.stderr ?? "").trimEnd(),
		code: result.status,
	};
}

function hasErrorMark(output) {
	return /(^|\n)\s*Error:/.test(output);
}

function assertNoError(output, context) {
	if (hasErrorMark(output)) {
		const line = output.split("\n").find((l) => /^\s*Error:/.test(l));
		fail(`${context}: ${line}`);
	}
}

/** Evaluate JS in Obsidian; the CLI prints `=> <value>` on success. */
function evalJs(code) {
	const { stdout } = vaultCli("eval", `code=${code}`);
	if (hasErrorMark(stdout)) fail(`eval failed (${code.slice(0, 80)}…): ${stdout.split("\n")[0]}`);
	const marker = stdout.indexOf("=> ");
	if (marker === -1) fail(`eval: no "=> " result marker in output: ${stdout.slice(0, 200)}`);
	return stdout.slice(marker + 3).trim();
}

function evalJson(code) {
	const raw = evalJs(code);
	try {
		return JSON.parse(raw);
	} catch {
		fail(`eval returned non-JSON: ${raw.slice(0, 200)}`);
	}
}

/**
 * Poll a probe until `wanted(value)` holds. Obsidian registers settings tabs,
 * exposes APIs and paints DOM asynchronously; a fixed sleep is a flake.
 */
async function poll(probe, wanted, attempts = 20, delay = 250) {
	let last;
	for (let i = 0; i < attempts; i++) {
		try {
			last = await probe();
		} catch (error) {
			last = `error: ${error.message}`;
		}
		if (wanted(last)) return last;
		await sleep(delay);
	}
	return last;
}

/**
 * Parse captured console lines, which Obsidian formats as "14:25:39 [ERROR] …".
 *
 * The buffer also records the CLI's own traffic ("Received CLI command {…}"),
 * which is not console output and would otherwise land as UNKNOWN noise.
 */
function parseConsole(output) {
	return output
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.filter((line) => !/Received CLI command|^Cleared \d+ console messages|^No console messages captured\.$/.test(line))
		.map((line) => {
			const match = line.match(/\[(ERROR|WARN|INFO|DEBUG|LOG)\]\s*(.*)$/i);
			return match
				? { level: match[1].toUpperCase(), message: match[2] }
				: { level: "UNKNOWN", message: line };
		});
}

// --- config ---------------------------------------------------------------

const DEFAULT_CONFIG = {
	plugin: {},
	build: { script: "build:dev", artifactDir: "build" },
	e2e: {
		vaultMode: "ephemeral",
		seed: null,
		resetVault: "never",
		allowConsoleErrors: [],
		allowConsoleWarnings: [],
	},
};

async function loadConfig() {
	let fromFile = {};
	const file = path.join(repoRoot, ".obsidian-dev-harness.json");
	try {
		fromFile = JSON.parse(await readFile(file, "utf8"));
	} catch {
		/* defaults are enough; the harness writes this file on init */
	}
	const manifest = JSON.parse(await readFile(path.join(repoRoot, "manifest.json"), "utf8"));
	const merged = {
		...DEFAULT_CONFIG,
		...fromFile,
		plugin: { ...DEFAULT_CONFIG.plugin, ...(fromFile.plugin ?? {}) },
		build: { ...DEFAULT_CONFIG.build, ...(fromFile.build ?? {}) },
		e2e: { ...DEFAULT_CONFIG.e2e, ...(fromFile.e2e ?? {}) },
	};
	merged.plugin.id = merged.plugin.id || manifest.id;
	merged.plugin.name = merged.plugin.name || manifest.name;
	merged.plugin.version = manifest.version;
	if (!merged.plugin.id) fail("manifest.json has no `id`");
	return merged;
}

const config = await loadConfig();
const PLUGIN_ID = config.plugin.id;
// The vault under test. Always one this harness created: `ephemeral` builds a
// fresh one per run, `persistent` reuses the marked vault from the last run.
let vaultName = `odh-e2e-${config.plugin.id}`;

async function odhVault(args) {
	const result = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "odh-vault.mjs"), ...args], {
		cwd: repoRoot,
		encoding: "utf8",
		timeout: 240_000,
		killSignal: "SIGKILL",
	});
	if (result.status !== 0) {
		fail(`odh-vault ${args[0]} failed:\n${result.stdout}\n${result.stderr}`);
	}
	return result.stdout.trim();
}

// --- test bookkeeping -----------------------------------------------------

const results = [];
const skipped = [];

async function check(name, fn) {
	try {
		await fn();
		results.push({ name, ok: true });
		process.stdout.write(`  \u2713 ${name}\n`);
	} catch (error) {
		if (error instanceof Skip) {
			skipped.push({ name, reason: error.message });
			process.stdout.write(`  - ${name} (skipped: ${error.message})\n`);
			return;
		}
		results.push({ name, ok: false, error });
		process.stdout.write(`  \u2717 ${name}: ${error.message}\n`);
	}
}

/** Throw inside a check to record it as skipped, with a reason. */
class Skip extends Error {}

function skip(reason) {
	throw new Skip(reason);
}

// --- backup / restore -----------------------------------------------------
// There is deliberately none. This harness never writes into an existing
// vault: it creates a marked test vault under the harness root, runs there, and
// deletes it. "Back up and restore somebody's real vault" is a promise a tool
// cannot keep when the app is writing to it at the same time.

let vaultPluginDir = null;

// --- lifecycle ------------------------------------------------------------

function preflight() {
	const probe = spawnSync(OBSIDIAN, ["--help"], { encoding: "utf8", timeout: 15_000, killSignal: "SIGKILL" });
	if (probe.status !== 0 && !(probe.stdout ?? "").includes("Obsidian CLI")) {
		throw new Error(
			`Obsidian CLI unavailable (${OBSIDIAN} --help failed). Is Obsidian installed and running?`,
		);
	}
}

async function resolveVault() {
	const { stdout } = vaultCli("vault", "info=path");
	assertNoError(stdout, "resolve vault path");
	const vaultPath = stdout.trim();
	if (!vaultPath) fail(`could not resolve the vault path for "${vaultName}"`);
	const info = await stat(vaultPath);
	if (!info.isDirectory()) fail(`vault path is not a directory: ${vaultPath}`);
	// Two independent checks: the name we asked for, and the marker that only
	// `odh-vault create` writes. A vault without the marker is somebody's real
	// vault, and this script must not run a single assertion in it.
	if (path.basename(vaultPath) !== vaultName) {
		fail(`refusing to touch unexpected vault: ${vaultPath} (expected "${vaultName}")`);
	}
	const markerPath = path.join(vaultPath, ".obsidian", "odh-test-vault.json");
	if (!(await stat(markerPath).catch(() => null))) {
		fail(
			`refusing to run in ${vaultPath}: no .obsidian/odh-test-vault.json marker. ` +
				"This harness only writes into test vaults it created.",
		);
	}
	return vaultPath;
}

async function buildPlugin() {
	const script = config.build.script;
	if (!script) fail("no build script configured (build.script)");
	const result = spawnSync("npm", ["run", script], {
		cwd: repoRoot,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
		// A watch build never exits. Without a timeout the harness hangs on a
		// script the author runs interactively, which looks like a frozen test.
		timeout: 300_000,
		killSignal: "SIGTERM",
	});
	if (result.signal || result.error?.code === "ETIMEDOUT") {
		fail(
			`npm run ${script} did not exit within 5 minutes — it is probably a watch build. ` +
				"Point build.script in .obsidian-dev-harness.json at a one-shot build " +
				"(a script that finishes, e.g. `build:beta` or `build:main`).",
		);
	}
	if (result.status !== 0) {
		fail(`npm run ${script} failed:\n${result.stdout}\n${result.stderr}`);
	}
	const dir = path.join(repoRoot, config.build.artifactDir);
	for (const file of ["main.js", "manifest.json"]) {
		try {
			await stat(path.join(dir, file));
		} catch {
			fail(
				`npm run ${script} did not produce ${path.relative(repoRoot, path.join(dir, file))} ` +
					"(check build.artifactDir in .obsidian-dev-harness.json)",
			);
		}
	}
	return dir;
}

async function installArtifacts(dir) {
	for (const file of ["main.js", "manifest.json", "styles.css"]) {
		const source = path.join(dir, file);
		const exists = await stat(source).then(
			() => true,
			() => false,
		);
		if (!exists) {
			if (file === "styles.css") continue;
			fail(`missing build artifact: ${source}`);
		}
		await writeFile(path.join(vaultPluginDir, file), await readFile(source));
	}
}

/**
 * Start console capture, and hand back a reader for it.
 *
 * `dev:console` shows a buffer that fills only while a CDP debugger is
 * attached, so `dev:debug on` is the switch that turns capture on. Measured on
 * Obsidian 1.13: the debugger does not pause the renderer — an uncaught async
 * throw while attached leaves the app answering `eval` in milliseconds — and
 * capture survives a plugin reload. One attach therefore covers the load whose
 * warnings matter. Detach in the run's `finally`; leaving it on changes nothing
 * visible, but it is not the state the developer left the app in.
 */
function enableConsoleCapture() {
	vaultCli("dev:debug", "on");
	const probe = vaultCli("dev:console", "limit=1").stdout;
	const ok = !/Debugger not attached|not found|Unknown command/i.test(probe);
	return {
		ok,
		entries(level) {
			if (!ok) return [];
			const args = level ? [`level=${level}`, "limit=200"] : ["limit=200"];
			const { stdout } = vaultCli("dev:console", ...args);
			if (/Debugger not attached/i.test(stdout)) return [];
			return parseConsole(stdout);
		},
	};
}

/** Read one line from the terminal, or return null after `timeout` ms. */
function readLineSync(timeout) {
	const read = spawnSync("bash", ["-c", `read -t ${Math.max(1, Math.round(timeout / 1000))} line; printf '%s' "$line"`], {
		encoding: "utf8",
		stdio: ["inherit", "pipe", "inherit"],
		timeout: timeout + 5_000,
		killSignal: "SIGKILL",
	});
	return (read.stdout ?? "").trim() || null;
}

async function ensureEnabled() {
	// A vault created from scratch starts in restricted mode: community plugins
	// are ignored no matter what community-plugins.json says, and the plugin
	// then never appears in app.plugins. Turn it off before touching the plugin.
	const restricted = vaultCli("plugins:restrict").stdout.toLowerCase();
	if (!/off|false|disabled/.test(restricted)) {
		// Restricted mode is one toggle in the app's settings. When a person is
		// watching, say where it is and give them the choice; a headless run has
		// no one to ask, so it flips the switch itself and says so.
		if (process.stdin.isTTY && !process.env.ODH_YES) {
			console.log("\nThis vault is in restricted mode, so community plugins do not load.");
			console.log("Turn it off in Obsidian: Settings \u2192 Community plugins \u2192 Turn off restricted mode,");
			console.log("or let this run do it: it will continue in 45s, or answer the prompt below.");
			process.stdout.write("Turn it off now? [Y/n] ");
			const answer = readLineSync(45_000);
			if (answer && /^n/i.test(answer.trim())) {
				fail("restricted mode is on; community plugins cannot load until it is turned off");
			}
			if (!answer) console.log("\nno answer \u2014 turning restricted mode off");
		}
		vaultCli("plugins:restrict", "off");
		// Leaving restricted mode reloads the app; while it does, the CLI knows no
		// commands at all and answers "Command … not found". Wait for it to settle.
		let settled = false;
		for (let attempt = 0; attempt < 20; attempt++) {
			await sleep(500);
			const state = vaultCli("plugins:restrict").stdout.toLowerCase();
			if (/off|false|disabled/.test(state)) {
				settled = true;
				break;
			}
		}
		if (!settled) fail("restricted mode did not turn off within 10s");
		await sleep(500);
	}
	const { stdout } = vaultCli("plugins:enabled", "filter=community", "versions");
	if (new RegExp(`^${PLUGIN_ID}\\t`, "m").test(stdout)) return;
	vaultCli("plugin:enable", `id=${PLUGIN_ID}`, "filter=community");
	await sleep(500);
}

/**
 * A persistent vault is the developer's test bench. If it is gone — deleted
 * outside a run, or never built — stop and ask instead of quietly rebuilding it
 * on top of whatever state the developer expected to find.
 */
async function confirmVaultExists(name, artifactDir) {
	const info = JSON.parse(await odhVault(["status", "--name", name]));
	if (info.exists) return;

	const createCmd = `node scripts/odh-vault.mjs create --name ${name} --plugin ${PLUGIN_ID} --artifact ${artifactDir}`;
	console.log(`\nThe test vault "${name}" does not exist at ${info.path}.`);
	console.log("A persistent vault is your bench: the harness keeps it, and does not rebuild it unasked.");

	// Three ways to say yes, and one way to say nothing: --create for a single
	// run, ODH_YES for scripts, a prompt when a person is watching. An
	// unattended run without either flag is not permission to build.
	let build = process.argv.includes("--create") || Boolean(process.env.ODH_YES);
	if (!build && process.stdin.isTTY) {
		process.stdout.write("Build a new test vault now? [y/N] ");
		const answer = readLineSync(45_000);
		build = Boolean(answer && /^y(es)?$/i.test(answer.trim()));
		if (!answer) console.log("\nno answer — not building");
	}

	if (!build) {
		console.log(`Build it with:\n  ${createCmd}`);
		console.log("or re-run with --create, or set ODH_YES=1.");
		fail("persistent test vault is missing, and it is not rebuilt without your say-so");
	}
	console.log("Building it now.\n");
}

async function reloadAndWaitLoaded() {
	const reload = vaultCli("plugin:reload", `id=${PLUGIN_ID}`);
	assertNoError(reload.stdout, "plugin reload");
	if (!/Reloaded/i.test(reload.stdout)) {
		fail(`plugin reload did not report success: ${reload.stdout}`);
	}
	const state = await poll(
		() => evalJs(`app.plugins.getPlugin('${PLUGIN_ID}') ? 'loaded' : 'null'`),
		(value) => value === "loaded",
		40,
	);
	assertEqual(state, "loaded", "plugin loaded after reload");
}

// --- main -----------------------------------------------------------------

async function main() {
	preflight();

	console.log("\u2500\u2500\u2500 e2e (Obsidian CLI) \u2500\u2500\u2500");
	console.log(`plugin: ${config.plugin.name} (${PLUGIN_ID}) v${config.plugin.version}`);
	console.log(`vault:  ${config.e2e.vaultMode ?? "persistent"}`);

	// Vault lifecycle. `persistent` is the default: a vault built for a plugin
	// is the developer's test bench, so it survives the run and accumulates
	// state. `ephemeral` (opt-in) builds a fresh vault per run and removes it.
	// There is no "use the user's vault" mode: an existing vault is never
	// written to, not even to back it up and restore it afterwards.
	const vaultMode = config.e2e.vaultMode ?? "persistent";
	if (vaultMode !== "ephemeral" && vaultMode !== "persistent") {
		fail(
			`e2e.vaultMode "${vaultMode}" is not supported. Use "ephemeral" or "persistent": ` +
				"the harness only ever writes into vaults it created itself.",
		);
	}
	let builtArtifactDir = null;
	let createdVault = false;
	{
		vaultName = config.e2e.ephemeralName || `odh-e2e-${PLUGIN_ID}`;
		builtArtifactDir = await buildPlugin();
		try {
			const args = ["create", "--name", vaultName, "--plugin", PLUGIN_ID, "--artifact", builtArtifactDir];
			if (vaultMode === "persistent") {
				args.push("--reuse");
				if (config.e2e.resetVault && config.e2e.resetVault !== "never") args.push("--reset", config.e2e.resetVault);
			}
			if (config.e2e.seed) args.push("--seed", config.e2e.seed);
			if (vaultMode === "persistent") await confirmVaultExists(vaultName, builtArtifactDir);
			const createOutput = await odhVault(args);
			createdVault = true;
			const created = JSON.parse(createOutput);
			await odhVault(["open", "--name", vaultName, "--timeout", "90"]);
			const managedRoot = await resolveVault();
			vaultPluginDir = path.join(managedRoot, ".obsidian", "plugins", PLUGIN_ID);
			console.log(`vault:  ${vaultName} (${vaultMode}${created.reused ? ", reused" : ""})`);
			if (created.seeded?.copied !== undefined) {
				console.log(`seed:   ${created.seeded.copied} file(s) from ${created.seeded.seed}${created.seeded.skipped ? `, ${created.seeded.skipped} skipped as too large` : ""}`);
			}
			console.log(`dir:    ${vaultPluginDir}`);
		} catch (error) {
			// A failed setup must never delete a vault this run did not create.
			// A persistent vault is the developer's bench: keep it and say how
			// to remove it. An ephemeral vault is removed only when this run
			// actually created it.
			if (vaultMode === "persistent") {
				if (String(error?.message ?? "").includes("odh-vault open failed")) {
					await odhVault(["open", "--name", vaultName, "--timeout", "90"]).catch(() => {});
				}
				if (createdVault) {
					console.log(`persistent vault "${vaultName}" was kept; remove it with --destroy-vault`);
				}
			} else if (vaultMode === "ephemeral") {
				// A half-created vault is ours to remove, but only if it carries
				// the marker: destroy without --force refuses anything else, so a
				// directory this run never created survives even here.
				await odhVault(["destroy", "--name", vaultName, "--restore-previous", ...(createdVault ? ["--force"] : [])]).catch(() =>
					odhVault(["reset", "--name", vaultName, "--all"]).catch(() => {}),
				);
			}
			throw error;
		}
	}

	// Console capture needs a debugger attached; it does not stall the app and it
	// survives the reload below, so turn it on before the plugin loads.
	const capture = enableConsoleCapture();
	const ctx = {
		config,
		pluginId: PLUGIN_ID,
		vault: vaultName,
		vaultPluginDir,
		vaultCli,
		evalJs,
		evalJson,
		poll,
		sleep,
		check,
		assertEqual,
		fail,
		skip,
		// A repo check that needs the network branches on this instead of
		// reading argv itself.
		network: NETWORK_OPT_IN,
		consoleCapture: capture.ok,
		consoleEntries: capture.entries,
		readPluginFile: (name) => readFile(path.join(vaultPluginDir, name), "utf8"),
		repoRoot,
	};

	try {
		builtArtifactDir = builtArtifactDir ?? (await buildPlugin());
		await installArtifacts(builtArtifactDir);
		await ensureEnabled();

		assertNoError(vaultCli("dev:errors", "clear").stdout, "dev:errors clear");
		vaultCli("dev:console", "clear"); // absent in some builds; the probe decides

		await reloadAndWaitLoaded();
		console.log("plugin reloaded with the fresh build\n");

		await check("plugin loads without errors", async () => {
			const { stdout } = vaultCli("dev:errors");
			if (stdout && stdout !== "No errors captured.") {
				fail(`dev:errors not clean:\n${stdout.split("\n").slice(0, 5).join("\n")}`);
			}
		});

		await check("loaded version matches manifest.json", async () => {
			const loaded = evalJs(`app.plugins.getPlugin('${PLUGIN_ID}').manifest.version`);
			assertEqual(loaded, config.plugin.version, "plugin version");
		});

		await check("every registered command belongs to this plugin", async () => {
			const { stdout } = vaultCli("commands", `filter=${PLUGIN_ID}`);
			const ids = stdout.split("\n").map((line) => line.trim()).filter(Boolean);
			if (ids.length === 0) return; // a plugin may register no commands
			const foreign = ids.filter((id) => !id.startsWith(`${PLUGIN_ID}:`));
			if (foreign.length > 0) {
				fail(`commands outside this plugin in filtered output: ${foreign.slice(0, 3).join(", ")}`);
			}
		});

		await check("settings tab renders when the plugin registers one", async () => {
			const registered = evalJs(
				`(app.setting.pluginTabs || []).some(function(t){ return t.id === '${PLUGIN_ID}'; }) ? 'yes' : 'no'`,
			);
			if (registered !== "yes") return; // no settings tab: nothing to assert
			const active = await poll(
				() => {
					evalJs("app.setting.open(); 'ok'");
					evalJs(`app.setting.openTabById('${PLUGIN_ID}'); 'ok'`);
					return evalJs(
						`(function(){ var t = app.setting.activeTab; return (t && t.id === '${PLUGIN_ID}') ? 'yes' : 'no'; })()`,
					);
				},
				(value) => value === "yes",
			);
			assertEqual(active, "yes", "settings tab became active");
			// Obsidian renders tab bodies lazily (and into a transient element when
			// the settings modal is popped out), so drive display() explicitly.
			const info = evalJson(
				`(function(){ var t = app.setting.activeTab; t.display(); var c = t.containerEl; return JSON.stringify({ rows: c.querySelectorAll('.setting-item').length, children: c.children.length }); })()`,
			);
			if (info.rows + info.children === 0) fail("settings tab container is empty after display()");
			evalJs("app.setting.close(); 'closed'");
			await sleep(250);
		});

		await check("no unexpected error-level console output", async () => {
			if (!capture.ok) skip("dev:console cannot capture in this Obsidian build");
			const entries = capture.entries("error");
			if (entries.length === 0) return;
			const allow = (config.e2e.allowConsoleErrors || []).map((pattern) => new RegExp(pattern));
			// UNKNOWN means a line the parser could not classify: that is a harness
			// problem, not a clean console.
			const unexpected = entries.filter((entry) => !allow.some((re) => re.test(entry.message)));
			if (unexpected.length > 0) {
				fail(
					`${unexpected.length} unexpected console line(s):\n  ` +
						unexpected.slice(0, 5).map((entry) => `[${entry.level}] ${entry.message}`).join("\n  ") +
						"\n(expected noise can be whitelisted in e2e.allowConsoleErrors)",
				);
			}
		});

		// Project-specific checks live outside this template on purpose.
		const checksDir = path.join(HERE, "checks");
		const modules = await readdir(checksDir).catch(() => []);
		for (const name of modules.filter((file) => file.endsWith(".mjs")).sort()) {
			const module = await import(pathToFileURL(path.join(checksDir, name)).href);
			const checks = Array.isArray(module.checks) ? module.checks : [];
			if (checks.length === 0) continue;
			console.log(`\n  [${name}]`);
			for (const item of checks) await check(item.name, () => item.run(ctx));
		}

		if (NETWORK_OPT_IN) {
			console.log("\n  [network]");
			await check("network: GitHub is reachable", async () => {
				const res = await fetch(
					"https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugins.json",
				);
				if (!res.ok) fail(`fetch returned ${res.status}`);
			});
		}
	} finally {
		const cleanup = async (label, step) => {
			try {
				await step();
			} catch (error) {
				console.error(`cleanup failed (${label}): ${error instanceof HarnessError ? error.message : error?.stack ?? error}`);
			}
		};
		await cleanup("plugin reload", () => vaultCli("plugin:reload", `id=${PLUGIN_ID}`));
		await cleanup("dev:errors clear", () => vaultCli("dev:errors", "clear"));
		await cleanup("dev:console clear", () => vaultCli("dev:console", "clear"));
		await cleanup("dev:debug off", () => {
			// Leave the app as the developer had it, even when a check threw.
			if (capture.ok) vaultCli("dev:debug", "off");
		});

		if (vaultMode === "ephemeral") {
			// Deregister, delete the throwaway vault, and put the user back in the
			// vault they were working in before the run (never writing into it).
			await cleanup("destroy ephemeral vault", async () => {
				console.log("\ndestroying ephemeral vault…");
				try {
					await odhVault(["destroy", "--name", vaultName, "--restore-previous", ...(createdVault ? ["--force"] : [])]);
					console.log("ephemeral vault removed; previous vault reopened");
				} catch (error) {
					console.error(`could not remove ${vaultName}: ${error.message}`);
					process.exitCode = 2;
				}
			});
		} else if (vaultMode === "persistent" && process.argv.includes("--destroy-vault")) {
			await cleanup("destroy persistent vault", async () => {
				console.log("\ndestroying the persistent vault, as asked with --destroy-vault…");
				try {
					await odhVault(["destroy", "--name", vaultName, "--restore-previous"]);
				} catch (error) {
					console.error(`could not remove ${vaultName}: ${error.message}`);
					process.exitCode = 2;
				}
			});
		} else if (vaultMode === "persistent") {
			// Keep the vault and everything the run produced: that accumulated
			// content is the point of persistent mode.
			console.log(`\npersistent vault kept at ${vaultPluginDir?.replace(/\/\.obsidian\/plugins\/.*$/, "") ?? vaultName}`);
		}
	}
}

main()
	.then(() => {
		const failed = results.filter((entry) => !entry.ok);
		console.log(
			`\n${results.length} checks, ${results.length - failed.length} passed, ${failed.length} failed` +
				(skipped.length ? `, ${skipped.length} skipped` : ""),
		);
		if (failed.length > 0) {
			for (const entry of failed) console.error(`  FAILED: ${entry.name}`);
			process.exitCode = 1;
		} else {
			console.log("all checks passed; test vault left as it should be.");
		}
	})
	.catch(async (error) => {
		console.error(`\nFATAL: ${error instanceof HarnessError ? error.message : error.stack}`);
		process.exitCode = 2;
		if (vaultPluginDir) {
			vaultCli("plugin:reload", `id=${PLUGIN_ID}`);
			}
	});