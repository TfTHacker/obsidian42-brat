#!/usr/bin/env node
/**
 * obsidian-dev-harness — install, audit and upgrade a two-layer test harness in
 * an existing Obsidian plugin repository.
 *
 * Commands
 *   detect                 classify the repo and report what it has (JSON)
 *   audit                  every required/recommended harness piece, with gaps
 *   init    [--apply]      install whatever is missing (dry-run by default)
 *   upgrade [--apply]      bring managed files up to the shipped template version
 *   verify  [--e2e]        run the project's own harness
 *   review  [--lint]       what the community directory's scanner would object to
 *   record  <kind>         publish a spec, key-test mapping or verification record
 *   deploy  [--restore]    build + install into the sandbox vault + reload
 *
 * Flags: --root <dir>  --json  --with-ci  --force  --vault <name>
 *
 * Exit codes: 0 clean, 1 gaps found / step failed, 2 harness misuse.
 *
 * The engine is idempotent: a second `init --apply` on a prepared repo performs
 * zero writes. Files carrying an `@odh:template <path> v<n>` header are managed
 * and are only replaced when the shipped version is newer (a `.odh-bak` copy is
 * kept). Files without a header are never overwritten; they are reported.
 */
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import os from "node:os";
import { copyFile, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);

const HARNESS_VERSION = "1.10.1";
const SELF_DIR = path.dirname(fileURLToPath(import.meta.url));
// Resolution order matters: a vendored copy at `<repo>/.odh/harness.mjs` finds
// its templates at `.odh/templates`; the skill copy finds them one level up.
// Getting this wrong makes `harness:audit` fail in every repo that ran init.
const TPL_DIR = existsSync(path.join(SELF_DIR, "templates"))
	? path.join(SELF_DIR, "templates")
	: path.join(path.resolve(SELF_DIR, ".."), "templates");

/**
 * Local mode: the whole harness for one plugin, kept outside the repository so
 * the working tree stays clean for people who do not want test scaffolding in
 * it. `promote` moves it in later, using the normal init path.
 */
const LOCAL_BASE =
	process.platform === "darwin"
		? path.join(os.homedir(), "Library", "Application Support", "obsidian-dev-harness")
		: process.platform === "win32"
			? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "obsidian-dev-harness")
			: path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "obsidian-dev-harness");
const WORKSPACES = path.resolve(process.env.ODH_WORKSPACE_ROOT || path.join(LOCAL_BASE, "workspaces"));

// --- tiny CLI helpers -----------------------------------------------------

const argv = process.argv.slice(2);
// Options that take a value; anything else starting with -- is a boolean flag.
const VALUE_OPTIONS = new Set([
	"--root", "--seed", "--reset", "--vault-root",
	"--records", "--pr", "--issue", "--body-file", "--name", "--commit", "--attach",
]);
function parseArgs(args) {
	const positionals = [];
	const flags = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg.startsWith("--")) {
			flags.push(arg);
			// Skip the value so it is never mistaken for the command name.
			if (VALUE_OPTIONS.has(arg) && args[i + 1] && !args[i + 1].startsWith("--")) i++;
		} else {
			positionals.push(arg);
		}
	}
	return { positionals, flags };
}
const parsed = parseArgs(argv);
const command = parsed.flags.includes("--help") || parsed.flags.includes("-h")
	? "help"
	: parsed.positionals[0] ?? "audit";
const flag = (name) => parsed.flags.includes(`--${name}`);
const option = (name, fallback = null) => {
	const index = argv.indexOf(`--${name}`);
	return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : fallback;
};
const APPLY = flag("apply");
const AS_JSON = flag("json");
const FORCE = flag("force");
const WITH_CI = flag("with-ci");

function die(message) {
	console.error(`harness: ${message}`);
	process.exit(2);
}

const exists = (p) => stat(p).then(() => true, () => false);
const readText = (p) => readFile(p, "utf8").catch(() => null);

function print(message = "") {
	if (!AS_JSON) console.log(message);
}

// --- repo root ------------------------------------------------------------

function resolveRoot() {
	const explicit = option("root");
	if (explicit) return path.resolve(explicit);
	const git = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
	if (git.status === 0 && git.stdout.trim()) return git.stdout.trim();
	return process.cwd();
}

const ROOT = resolveRoot();
const rel = (file) => path.relative(ROOT, file) || ".";
const abs = (file) => path.join(ROOT, file);

// --- template registry ----------------------------------------------------
// mode: managed   = owned by the harness, replaced on upgrade when the header
//                   version is older (local edits without a header are kept)
//       missing   = created when absent, never modified afterwards
//       block     = a marker-delimited section appended to a shared file
//       ci        = managed, installed only when a .github/workflows exists
//                   or --with-ci is given

const TEMPLATES = [
	{ id: "unit-runner", src: "scripts/run-unit-tests.mjs", dest: "scripts/run-unit-tests.mjs", mode: "managed", required: true },
	{ id: "unit-mock", src: "tests/mocks/obsidian.ts", dest: "tests/mocks/obsidian.ts", mode: "missing", required: true },
	{ id: "harness-test", src: "tests/unit/harness.test.ts", dest: "tests/unit/harness.test.ts", mode: "missing", required: false },
	{ id: "e2e-runner", src: "tests/e2e/run-obsidian-cli.mjs", dest: "tests/e2e/run-obsidian-cli.mjs", mode: "managed", required: false },
	{ id: "odh-shim", src: "scripts/odh.mjs", dest: "scripts/odh.mjs", mode: "managed", required: true },
	{ id: "vault-tool", src: "scripts/odh-vault.mjs", dest: "scripts/odh-vault.mjs", mode: "managed", required: false },
	{ id: "pr-gate", src: "scripts/check-pr-tests.mjs", dest: "scripts/check-pr-tests.mjs", mode: "managed", required: false },
	{ id: "ci-workflow", src: ".github/workflows/pr-tests.yml", dest: ".github/workflows/pr-tests.yml", mode: "ci", required: false },
	{ id: "contributing", src: "CONTRIBUTING.md", dest: "CONTRIBUTING.md", mode: "missing", required: false },
	{ id: "work-records", src: "docs/README.md", dest: "docs/README.md", mode: "missing", required: false },
	{ id: "agents-block", src: "AGENTS-testing.block.md", dest: "AGENTS.md", mode: "block", required: true },
	{ id: "e2e-checks-example", src: "tests/e2e/checks/example.mjs", dest: "tests/e2e/checks/example.mjs", mode: "missing", required: false, examplesOnly: true },
];

const HEADER_RE = /@odh:template\s+\S+\s+v(\d+)/;
const BLOCK_RE = /<!--\s*odh:begin testing v(\d+)\s*-->/;

async function templateInfo(entry) {
	const source = await readText(path.join(TPL_DIR, entry.src));
	if (source === null) die(`template missing from the skill: templates/${entry.src}`);
	const match = source.match(HEADER_RE) ?? source.match(BLOCK_RE);
	return { source, version: match ? Number(match[1]) : 1 };
}

/** Header version of an installed file, or null when it is not harness-managed. */
async function installedVersion(entry) {
	const text = await readText(abs(entry.dest));
	if (text === null) return { present: false, version: null, text: null };
	if (entry.mode === "block") {
		const match = text.match(BLOCK_RE);
		return { present: true, version: match ? Number(match[1]) : null, text };
	}
	const head = text.split("\n").slice(0, 5).join("\n");
	const match = head.match(HEADER_RE);
	return { present: true, version: match ? Number(match[1]) : null, text };
}

// --- records ---------------------------------------------------------------
// A change's durable record belongs where the change is discussed, not in the
// working tree: an issue and a pull request already have a home for it, and a
// dated file per spec accumulates in the diff instead. GitHub's artifact
// preview makes that concrete - a Markdown document on the issue or pull
// request, updating in place under the same name. Files are the fallback for a
// repository with no tracker.

const RECORD_KINDS = ["spec", "key-tests", "verification"];

/** owner/repo and host from the origin remote, or null outside a repository. */
async function originRemote() {
	const out = spawnSync("git", ["remote", "get-url", "origin"], { cwd: ROOT, encoding: "utf8" });
	if (out.status !== 0) return null;
	const url = (out.stdout ?? "").trim();
	const match = url.match(/^(?:git@|ssh:\/\/git@|https?:\/\/)([^/:]+)[/:]([^/]+)\/(.+)$/);
	if (!match) return null;
	return { host: match[1].toLowerCase(), owner: match[2], repo: match[3].replace(/\.git$/, "") };
}

/**
 * artifacts = the host publishes Markdown documents on issues and pull requests
 * tracker   = the record is an issue body or comment
 * files     = no tracker, so `docs/` holds it
 *
 * Detection, not a question: `--records` overrides it for a repository whose
 * tracker is switched off or whose records must survive the tracker.
 */
function recordsMode(remote) {
	const forced = option("records");
	if (forced !== null) {
		if (!["artifacts", "tracker", "files"].includes(forced)) die(`--records takes artifacts, tracker or files (got "${forced}")`);
		return forced;
	}
	if (!remote) return "files";
	return remote.host === "github.com" ? "artifacts" : "tracker";
}

// --- repo detection -------------------------------------------------------

async function readJson(file) {
	const text = await readText(abs(file));
	if (text === null) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

async function detectBuild(pkg) {
	const scripts = pkg?.scripts ?? {};
	// Preference order matters: `build:dev` and `dev` are usually watch builds in
	// Obsidian plugin repos, and a watch build never returns, so an automated
	// run that picks one hangs. Prefer a one-shot script when the repo has both.
	const BUILD_PREFERENCE = ["build:beta", "build:prod", "build:production", "build", "build:dev", "dev"];
	const script = BUILD_PREFERENCE.find((name) => scripts[name]) ?? null;
	let artifactDir = "build";
	for (const candidate of ["build", "dist", "out", "."]) {
		if (await exists(abs(path.join(candidate, "main.js")))) {
			artifactDir = candidate;
			break;
		}
	}
	if (artifactDir === "build" && !(await exists(abs("build")))) {
		// No prior build output: read the bundler config for its outfile.
		for (const config of ["esbuild.config.mjs", "esbuild.config.js", "esbuild.config.ts"]) {
			const text = await readText(abs(config));
			if (!text) continue;
			const match = text.match(/outfile:\s*["'`]([^"'`]+)["'`]/);
			if (match && !match[1].includes("${")) {
				artifactDir = path.dirname(match[1]) || ".";
				break;
			}
		}
		// Rollup names the destination differently: `output.file` for one bundle,
		// `output.dir` for a directory. Without this a rollup repository that
		// builds into the root is recorded as building into build/.
		if (artifactDir === "build") {
			for (const config of ["rollup.config.mjs", "rollup.config.js", "rollup.config.ts"]) {
				const text = await readText(abs(config));
				if (!text) continue;
				const file = text.match(/file:\s*["'`]([^"'`${}]+)["'`]/);
				const dir = text.match(/dir:\s*["'`]([^"'`${}]+)["'`]/);
				const target = file ? path.dirname(file[1]) || "." : dir ? dir[1] : null;
				if (target) {
					artifactDir = target;
					break;
				}
			}
		}
	}
	return { script, artifactDir };
}

async function detect() {
	const manifest = await readJson("manifest.json");
	const versions = await readJson("versions.json");
	const pkg = await readJson("package.json");
	const state = await readJson(".obsidian-dev-harness.json");
	const build = await detectBuild(pkg);

	const pieces = [];
	for (const entry of TEMPLATES) {
		const installed = await installedVersion(entry);
		const tpl = await templateInfo(entry);
		pieces.push({
			id: entry.id,
			dest: entry.dest,
			mode: entry.mode,
			required: entry.required,
			present: installed.present,
			installedVersion: installed.version,
			templateVersion: tpl.version,
			managed: installed.version !== null,
			outdated: installed.present && installed.version !== null && installed.version < tpl.version,
		});
	}

	const unitTests = await readdir(abs("tests/unit")).catch(() => []);
	const unitTestFiles = unitTests.filter((file) => /\.test\.(ts|mts|js|mjs)$/.test(file));
	const e2eChecks = await readdir(abs("tests/e2e/checks")).catch(() => []);
	const scripts = pkg?.scripts ?? {};

	const harnessPresent = pieces.some((piece) => piece.present);
	const outdated = pieces.filter((piece) => piece.outdated);
	const remote = await originRemote();
	const records = recordsMode(remote);

	return {
		root: ROOT,
		isPlugin: Boolean(manifest?.id && manifest?.version),
		plugin: manifest
			? { id: manifest.id, name: manifest.name, version: manifest.version, minAppVersion: manifest.minAppVersion }
			: null,
		hasVersionsJson: Boolean(versions),
		build,
		package: {
			name: pkg?.name ?? null,
			scripts,
			hasTypecheck: Boolean(scripts.typecheck),
			hasLint: Boolean(scripts.lint),
			esbuild: Boolean(pkg?.devDependencies?.esbuild ?? pkg?.dependencies?.esbuild),
			competingRunner: ["vitest", "jest", "mocha", "ava"].filter(
				(name) => pkg?.devDependencies?.[name] ?? pkg?.dependencies?.[name] ?? scripts[name],
			),
		},
		harness: {
			present: harnessPresent,
			mode: !harnessPresent ? "init" : outdated.length > 0 ? "upgrade" : "current",
			recordedVersion: state?.harnessVersion ?? null,
			shippedVersion: HARNESS_VERSION,
			outdated: outdated.map((piece) => piece.dest),
		},
		tests: {
			unitFiles: unitTestFiles.length,
			e2eChecks: e2eChecks.filter((file) => file.endsWith(".mjs")).length,
			hasExampleHarnessTest: unitTestFiles.includes("harness.test.ts"),
		},
		remote,
		records,
		config: state,
		pieces,
	};
}

// --- audit ----------------------------------------------------------------

async function audit(detected) {
	const checks = [];
	const add = (id, ok, required, detail) => checks.push({ id, ok: Boolean(ok), required, detail });
	const piece = (id) => detected.pieces.find((entry) => entry.id === id);

	add("manifest", detected.isPlugin, true, detected.isPlugin ? `${detected.plugin.name} (${detected.plugin.id})` : "manifest.json missing id/version");
	add("versions.json", detected.hasVersionsJson, true, detected.hasVersionsJson ? "present" : "missing");
	add("build script", Boolean(detected.build.script), true, detected.build.script ? `npm run ${detected.build.script}` : "no build/dev script in package.json");
	add("test:unit script", detected.package.scripts["test:unit"], true, detected.package.scripts["test:unit"] ?? "missing (npm run test:unit)");
	add("unit runner", piece("unit-runner").present, true, piece("unit-runner").present ? "scripts/run-unit-tests.mjs" : "missing");
	add("obsidian mock", piece("unit-mock").present, true, piece("unit-mock").present ? "tests/mocks/obsidian.ts" : "missing");
	add("unit tests", detected.tests.unitFiles > 0, true, `${detected.tests.unitFiles} file(s) in tests/unit`);
	add("AGENTS.md testing policy", piece("agents-block").installedVersion !== null, true,
		piece("agents-block").installedVersion !== null
			? `managed block v${piece("agents-block").installedVersion}`
			: piece("agents-block").present
				? "AGENTS.md exists but has no managed testing block (review it, then init --apply or edit by hand)"
				: "missing");
	add("e2e runner", piece("e2e-runner").present, false, piece("e2e-runner").present ? "tests/e2e/run-obsidian-cli.mjs" : "missing (UI behaviour untested)");
	add("PR test gate", piece("pr-gate").present, false, piece("pr-gate").present ? "scripts/check-pr-tests.mjs" : "missing");
	add("CI workflow", piece("ci-workflow").present, false, piece("ci-workflow").present ? ".github/workflows/pr-tests.yml" : "missing");
	add("typecheck script", detected.package.hasTypecheck, false, detected.package.hasTypecheck ? "npm run typecheck" : "none (add tsc --noEmit)");
	add("lint script", detected.package.hasLint, false, detected.package.hasLint ? "npm run lint" : "none");
	add("state file", Boolean(detected.config), false, detected.config ? ".obsidian-dev-harness.json" : "missing (run init --apply)");
	add("harness current", detected.harness.outdated.length === 0, false,
		detected.harness.outdated.length === 0 ? `v${detected.harness.shippedVersion}` : `outdated: ${detected.harness.outdated.join(", ")}`);
	// The harness only ever writes into test vaults it created. A config that
	// points at the user's own vault is a safety violation, not a style issue.
	const vaultMode = detected.config?.e2e?.vaultMode ?? "ephemeral";
	add("test vault isolation", vaultMode !== "existing", true,
		vaultMode === "existing"
			? "e2e.vaultMode is \"existing\": the harness must not write into an existing vault (use ephemeral or persistent)"
			: `vaultMode: ${vaultMode}`);

	// A runner that pins a vault name cannot honour ephemeral mode: it will look
	// for a vault the harness never created. Catch that mismatch here instead of
	// letting the e2e run fail with a confusing "vault not found".
	const runnerPath = detected.config?.e2e?.script;
	const runnerSource = runnerPath ? ((await readText(abs(runnerPath))) ?? "") : "";
	const pinsVaultName = /const\s+VAULT_NAME\s*=\s*["'`]/.test(runnerSource);
	add("e2e runner lifecycle", !(pinsVaultName && vaultMode !== "existing"), false,
		pinsVaultName && vaultMode !== "existing"
			? `runner pins its own vault name while e2e.vaultMode is "${vaultMode}" — port the checks to tests/e2e/checks/*.mjs and install the template runner (references/migrating-e2e.md)`
			: pinsVaultName
				? "runner pins a vault name (consistent with the configured mode)"
				: "runner creates the vault it uses");

	const gaps = checks.filter((entry) => !entry.ok && entry.required);
	const warnings = checks.filter((entry) => !entry.ok && !entry.required);
	return { ...detected, checks, gaps: gaps.map((g) => g.id), warnings: warnings.map((w) => w.id), ok: gaps.length === 0 };
}

// --- planning -------------------------------------------------------------

function buildConfig(detected, overrides = {}) {
	return {
		harnessVersion: HARNESS_VERSION,
		records: detected.records,
		plugin: {
			id: detected.plugin?.id ?? null,
			name: detected.plugin?.name ?? null,
		},
		build: {
			// The configured values win over detection. Detection reads a clean
			// checkout badly: with no main.js on disk it falls back to "build",
			// which would overwrite a repository that builds into ".". An upgrade
			// refreshes the harness, not the repository's decisions.
			script: detected.config?.build?.script ?? detected.build.script ?? "build",
			artifactDir: detected.config?.build?.artifactDir ?? detected.build.artifactDir,
		},
		unit: {
			dir: "tests/unit",
			runner: "scripts/run-unit-tests.mjs",
			mock: "tests/mocks/obsidian.ts",
			runnerKind: detected.package.competingRunner.length ? detected.package.competingRunner[0] : "node:test",
		},
		e2e: {
			script: "tests/e2e/run-obsidian-cli.mjs",
			// Persistent by default: a vault built for a plugin is the developer's
			// test bench, so it survives the run and accumulates state. Ephemeral
			// is opt-in, for repos that want a clean vault every time.
			vaultMode: detected.config?.e2e?.vaultMode === "ephemeral" ? "ephemeral" : "persistent",
			seed: detected.config?.e2e?.seed ?? null,
			resetVault: detected.config?.e2e?.resetVault ?? "never",
			allowConsoleErrors: detected.config?.e2e?.allowConsoleErrors ?? [],
			allowConsoleWarnings: detected.config?.e2e?.allowConsoleWarnings ?? [],
		},
		ci: {
			workflow: ".github/workflows/pr-tests.yml",
			sourcePrefixes: detected.config?.ci?.sourcePrefixes ?? ["src/"],
			testPrefixes: detected.config?.ci?.testPrefixes ?? ["tests/"],
			waiverLabels: detected.config?.ci?.waiverLabels ?? ["skip-test-check", "no-tests-needed"],
			baseBranch: detected.config?.ci?.baseBranch ?? "main",
		},
	};
}

function deepMerge(base, patch) {
	if (Array.isArray(base) || Array.isArray(patch)) return patch ?? base;
	if (typeof base !== "object" || base === null || typeof patch !== "object" || patch === null) return patch ?? base;
	const out = { ...base };
	for (const [key, value] of Object.entries(patch)) out[key] = key in base ? deepMerge(base[key], value) : value;
	return out;
}

async function plan(detected, { examples = false } = {}) {
	const actions = [];
	const notes = [];

	const hasCiDir = await exists(abs(".github/workflows"));
	// A repo that ships its own mock predates the template; do not assume its API.
	const MOCK_MANAGED = (await readText(abs("tests/mocks/obsidian.ts")))?.includes("@odh:template") ?? false;

	for (const entry of TEMPLATES) {
		if (entry.examplesOnly && !examples) continue;
		const meta = detected.pieces.find((piece) => piece.id === entry.id);
		const tpl = await templateInfo(entry);

		// The docs/ layout is for a repository with no tracker. Do not install
		// it beside an issue tracker: the record belongs with the discussion.
		if (entry.id === "work-records" && detected.records !== "files") {
			if (!meta.present) notes.push(`${entry.dest}: not installed (records live on the tracker: ${detected.records})`);
			continue;
		}

		if (entry.mode === "ci" && !hasCiDir && !WITH_CI) {
			notes.push(`${entry.dest}: skipped (no .github/workflows; pass --with-ci to create it)`);
			continue;
		}

		if (!meta.present) {
			// The sample test asserts mock helpers that only the template mock
			// exports (`__hasNotice`). Installing it against a repo's own older
			// mock breaks the suite, so leave that to a human.
			if (entry.id === "harness-test" && (await exists(abs("tests/mocks/obsidian.ts"))) && !MOCK_MANAGED) {
				notes.push(
					`${entry.dest}: skipped — this repo brings its own tests/mocks/obsidian.ts, and the sample test ` +
						`uses template-only helpers. Write a test against your own mock instead (or adopt the template mock).`,
				);
				continue;
			}
			actions.push({ kind: "create", dest: entry.dest, template: entry.src, version: tpl.version, why: "missing" });
			continue;
		}
		if (entry.mode === "missing") continue; // never touched once present
		if (entry.mode === "block") {
			if (meta.installedVersion === null) {
				// A hand-written Testing section plus a managed block would mean two
				// competing policies. Report it, do not silently append a duplicate.
				const existing = (await readText(abs(entry.dest))) ?? "";
				const hasTestingSection = /^#{1,6}\s+(testing|test strategy|quality|qa)\b/im.test(existing);
				if (existing.trim() && hasTestingSection && !FORCE) {
					notes.push(
						`${entry.dest}: has a hand-written testing section and no managed block — review the existing policy, ` +
							`then either adopt the block manually or rerun with --force to append it`,
					);
				} else {
					actions.push({ kind: "append-block", dest: entry.dest, template: entry.src, version: tpl.version, why: hasTestingSection ? "--force: append alongside the hand-written section" : "AGENTS.md exists without the managed block" });
				}
			} else if (meta.installedVersion < tpl.version) {
				actions.push({ kind: "replace-block", dest: entry.dest, template: entry.src, version: tpl.version, why: `block v${meta.installedVersion} → v${tpl.version}` });
			}
			continue;
		}
		// managed
		if (meta.installedVersion === null) {
			notes.push(`${entry.dest}: present but not harness-managed (no @odh header) — left alone; see references/ for a manual merge, or pass --force`);
			if (FORCE) actions.push({ kind: "overwrite", dest: entry.dest, template: entry.src, version: tpl.version, why: "--force" });
			continue;
		}
		if (meta.installedVersion < tpl.version) {
			actions.push({ kind: "update", dest: entry.dest, template: entry.src, version: tpl.version, why: `v${meta.installedVersion} → v${tpl.version}` });
		}
	}

	// package.json scripts
	const scripts = detected.package.scripts ?? {};
	const wanted = {};
	if (!scripts["test:unit"]) wanted["test:unit"] = "node scripts/run-unit-tests.mjs";
	if (!scripts.test) wanted.test = "npm run test:unit";
	const hasE2eRunner = detected.pieces.find((piece) => piece.id === "e2e-runner").present || actions.some((a) => a.dest === "tests/e2e/run-obsidian-cli.mjs");
	if (hasE2eRunner && !scripts["test:e2e"]) wanted["test:e2e"] = "node tests/e2e/run-obsidian-cli.mjs";
	wanted["harness:audit"] = "node scripts/odh.mjs audit";
	wanted["harness:review"] = "node scripts/odh.mjs review";
	wanted["harness:record"] = "node scripts/odh.mjs record";
	wanted["harness:upgrade"] = "node scripts/odh.mjs upgrade --apply";
	for (const [key, value] of Object.entries(wanted)) {
		if (scripts[key] === value) continue;
		if (scripts[key] && scripts[key] !== value) {
			notes.push(`package.json: script "${key}" exists with a different command (${scripts[key]}) — left alone`);
			continue;
		}
		actions.push({ kind: "json-script", dest: "package.json", key, value, why: `add script ${key}` });
	}

	// gitignore
	const gitignore = (await readText(abs(".gitignore"))) ?? "";
	const wantedIgnores = ["tests/.unit-build/", "tests/e2e/.backup/", ".odh/backup/", ".odh/vaults/", ".odh/obsidian.json.bak"].filter((line) => !gitignore.split("\n").some((row) => row.trim() === line));
	if (wantedIgnores.length > 0) {
		actions.push({ kind: "gitignore", dest: ".gitignore", lines: wantedIgnores, why: `ignore ${wantedIgnores.join(", ")}` });
	}

	// state — merge over what is already there so hand-added keys survive
	const nextConfig = buildConfig(detected, { vault: option("vault") ?? undefined });
	const mergedConfig = deepMerge(detected.config ?? {}, nextConfig);
	if (JSON.stringify(mergedConfig) !== JSON.stringify(detected.config ?? {})) {
		actions.push({
			kind: "write-state",
			dest: ".obsidian-dev-harness.json",
			content: mergedConfig,
			why: detected.config ? `update recorded configuration` : "record detected configuration",
		});
	}

	// self-owning copy of this CLI, so `harness:*` works without the skill
	const selfCopy = await readText(abs(".odh/harness.mjs"));
	const ownSource = await readText(fileURLToPath(import.meta.url));
	if (selfCopy !== ownSource) {
		actions.push({ kind: "copy-self", dest: ".odh/harness.mjs", why: "vendor the harness CLI into the repo" });
	}

	return { actions, notes, config: nextConfig };
}

// --- applying -------------------------------------------------------------

async function writeWithBackup(dest, content) {
	const target = abs(dest);
	await mkdir(path.dirname(target), { recursive: true });
	if (await exists(target)) {
		const current = await readText(target);
		if (current === content) return false;
		await copyFile(target, `${target}.odh-bak`);
		// A backup beside the file is fine; a backup in the repository root is
		// litter that shows up in `git status`. Move it under the ignored .odh/.
		const keep = path.join(ROOT, ".odh", "backup", `${path.basename(target)}.${Date.now()}.bak`);
		await mkdir(path.dirname(keep), { recursive: true });
		await rename(`${target}.odh-bak`, keep);
	}
	await writeFile(target, content);
	return true;
}

/**
 * Add one entry to the "scripts" object, keeping the file byte-identical
 * elsewhere. Returns null when the object cannot be located unambiguously - a
 * regex over a single-line object happily swallows its closing brace, which is
 * how adding a script once deleted the one before it.
 */
function insertScriptLine(raw, key, value) {
	const keyAt = raw.search(/"scripts"\s*:/);
	if (keyAt < 0) return null;
	const open = raw.indexOf("{", raw.indexOf(":", keyAt));
	if (open < 0) return null;
	let depth = 0;
	let inString = false;
	let close = -1;
	for (let i = open; i < raw.length; i++) {
		const char = raw[i];
		if (inString) {
			if (char === "\\") i++;
			else if (char === '"') inString = false;
			continue;
		}
		if (char === '"') inString = true;
		else if (char === "{") depth++;
		else if (char === "}") {
			depth--;
			if (depth === 0) {
				close = i;
				break;
			}
		}
	}
	if (close < 0) return null;

	const body = raw.slice(open + 1, close);
	const lineStart = raw.lastIndexOf("\n", keyAt);
	const objectIndent = lineStart >= 0 ? raw.slice(lineStart + 1, keyAt).match(/^[ \t]*/)[0] : "";
	const closingIndent = raw.slice(raw.lastIndexOf("\n", close) + 1, close).match(/^[ \t]*/)?.[0] ?? `${objectIndent}  `;
	const entryIndent = body.match(/\n([ \t]+)"/)?.[1] ?? `${closingIndent}  `;
	const entry = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;

	const trimmed = body.replace(/\s+$/, "");
	const lines = trimmed.split("\n");
	if (lines.length <= 1) {
		// Single line: expand it rather than appending a run of entries.
		const existing = trimmed.trim().replace(/,$/, "");
		const rebuilt = `${existing ? `\n${entryIndent}${existing},` : ""}\n${entryIndent}${entry}\n${closingIndent}`;
		const next = raw.slice(0, open + 1) + rebuilt + raw.slice(close);
		return JSON.parse(next) ? next : null;
	}
	const head = lines.slice(0, -1).join("\n");
	const last = lines[lines.length - 1].replace(/,\s*$/, "");
	const rebuilt = `${head}\n${last},\n${entryIndent}${entry}\n${closingIndent}`;
	const next = raw.slice(0, open + 1) + rebuilt + raw.slice(close);
	try {
		JSON.parse(next);
	} catch {
		return null;
	}
	return next;
}

async function applyAction(action) {
	switch (action.kind) {
		case "create":
		case "update":
		case "overwrite": {
			const { source } = await templateInfo({ src: action.template });
			await writeWithBackup(action.dest, source);
			return `${action.kind} ${action.dest}`;
		}
		case "copy-self": {
			// Vendor BOTH the CLI and its templates: a CLI without templates
			// cannot audit or upgrade anything.
			await writeWithBackup(action.dest, await readFile(fileURLToPath(import.meta.url), "utf8"));
			const templateTarget = abs(path.join(".odh", "templates"));
			await mkdir(templateTarget, { recursive: true });
			const sources = await readdir(TPL_DIR, { recursive: true, withFileTypes: true });
			for (const entry of sources) {
				if (!entry.isFile()) continue;
				const relative = path.relative(TPL_DIR, path.join(entry.parentPath ?? entry.path, entry.name));
				const target = path.join(templateTarget, relative);
				await mkdir(path.dirname(target), { recursive: true });
				await copyFile(path.join(TPL_DIR, relative), target);
			}
			return `copy-self ${action.dest} (+ templates → .odh/templates)`;
		}
		case "append-block":
		case "replace-block": {
			const block = await readText(path.join(TPL_DIR, TEMPLATES.find((t) => t.src === action.template).src));
			const existing = (await readText(abs(action.dest))) ?? "";
			const begin = existing.indexOf("<!-- odh:begin testing");
			const end = existing.indexOf("<!-- odh:end testing -->");
			let next;
			if (begin >= 0 && end > begin) {
				next = existing.slice(0, begin) + block.trimEnd() + existing.slice(end + "<!-- odh:end testing -->".length);
			} else {
				next = `${existing.trimEnd()}\n\n${block.trimEnd()}\n`;
			}
			await writeWithBackup(action.dest, next);
			return `${action.kind} ${action.dest}`;
		}
		case "json-script": {
			const target = abs(action.dest);
			const raw = (await readText(target)) ?? "{}\n";
			const data = JSON.parse(raw);
			data.scripts = data.scripts ?? {};
			if (data.scripts[action.key] && data.scripts[action.key] !== action.value) return `skipped ${action.dest} (${action.key} differs)`;

			// Insert one line instead of re-serialising. A JSON round trip
			// rewrites the whole file - indentation, key order, blank lines - so
			// a one-line addition arrives as a hundred-line diff.
			const inserted = insertScriptLine(raw, action.key, action.value);
			if (inserted !== null) {
				await writeWithBackup(action.dest, inserted);
				return `json-script ${action.dest}#${action.key}`;
			}
			// A shape the scanner does not understand: fall back to a parse and
			// rewrite with the file's own indentation.
			const indent = raw.includes('\n\t"') ? "\t" : "  ";
			await writeWithBackup(action.dest, `${JSON.stringify(data, null, indent)}\n`);
			return `json-script ${action.dest}#${action.key}`;
		}
		case "gitignore": {
			const existing = (await readText(abs(action.dest))) ?? "";
			const addition = `\n# obsidian-dev-harness\n${action.lines.join("\n")}\n`;
			await writeWithBackup(action.dest, existing.trimEnd() + addition);
			return `gitignore ${action.dest}`;
		}
		case "write-state": {
			await writeWithBackup(action.dest, `${JSON.stringify(action.content, null, 2)}\n`);
			return `write-state ${action.dest}`;
		}
		default:
			return `unknown action ${action.kind}`;
	}
}

// --- local mode ------------------------------------------------------------

/**
 * Install the harness beside the repo instead of inside it.
 *
 * Some repositories do not want test scaffolding in the tree — a maintainer
 * reviewing a PR should not have to argue about `.github/workflows` or a
 * `tests/` directory that the project never agreed to. Local mode gives one
 * developer the full harness with an empty `git status`, and `promote` moves it
 * into the repo when the project decides it wants it.
 */
async function localMode() {
	const manifest = JSON.parse(await readFile(abs("manifest.json"), "utf8"));
	const id = String(manifest.id ?? "").replace(/[^a-z0-9._-]/gi, "-");
	if (!id) throw new Error("manifest.json has no id");
	const ws = path.join(WORKSPACES, id);

	const copy = async (from, to, { once = false } = {}) => {
		const target = path.join(ws, to);
		// Files the developer owns are written once. A second `local` run
		// refreshes the managed scripts, but never a mock or an example check
		// the developer has extended.
		if (once && (await exists(target))) return;
		await mkdir(path.dirname(target), { recursive: true });
		await copyFile(path.join(TPL_DIR, from), target);
	};

	await copy("scripts/run-unit-tests.mjs", "scripts/run-unit-tests.mjs");
	await copy("scripts/odh.mjs", "scripts/odh.mjs");
	await copy("scripts/odh-vault.mjs", "scripts/odh-vault.mjs");
	await copy("scripts/check-pr-tests.mjs", "scripts/check-pr-tests.mjs");
	await copy("tests/mocks/obsidian.ts", "tests/mocks/obsidian.ts", { once: true });
	await copy("tests/e2e/run-obsidian-cli.mjs", "tests/e2e/run-obsidian-cli.mjs");
	await copy("tests/e2e/checks/example.mjs", "tests/e2e/checks/example.mjs", { once: true });

	await mkdir(path.join(ws, "tests", "unit"), { recursive: true });
	// A first green that does not depend on the plugin's own code: it proves the
	// bundler, the mock and the runner are wired before anyone writes a real test.
	await writeFile(
		path.join(ws, "tests", "unit", "harness.test.ts"),
		'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { Notice, __hasNotice } from "obsidian";\n\ntest("the harness runs and the Obsidian mock loads", () => {\n	new Notice("harness ok");\n	assert.equal(__hasNotice("harness ok"), true);\n});\n',
		{ flag: "wx" },
	).catch(async (error) => {
		if (error.code !== "EEXIST") throw error;
	});

	const state = {
		mode: "local",
		repoRoot: ROOT,
		pluginId: id,
		createdAt: new Date().toISOString(),
		harnessVersion: HARNESS_VERSION,
	};
	await mkdir(ws, { recursive: true });
	await writeFile(path.join(ws, "harness.json"), `${JSON.stringify(state, null, 2)}\n`);
	await writeFile(
		path.join(ws, "README.md"),
		`# Local harness for ${manifest.name ?? id}\n\n` +
			`This lives outside the repository on purpose: nothing here is committed.\n\n` +
			"```bash\n" +
			`node ${path.join(ws, "scripts", "run-unit-tests.mjs")} --root ${ROOT} --tests ${path.join(ws, "tests")}\n` +
			`node ${path.join(ws, "scripts", "odh-vault.mjs")} create --name odh-e2e-${id} --plugin ${id} --artifact build\n` +
			"```\n\n" +
			`When the project wants the harness in the tree: \`node ${SELF} promote --workspace ${ws}\`.\n`,
	);

	print(`local workspace: ${ws}`);
	print(`repo untouched:  ${ROOT}`);
	print("");
	print("unit tests:");
	print(`  node "${path.join(ws, "scripts", "run-unit-tests.mjs")}" --root "${ROOT}" --tests "${path.join(ws, "tests")}"`);
	print("promote into the repo when the project wants it:");
	print(`  node "${SELF}" promote --workspace "${ws}"`);
	return 0;
}

/** Move a local workspace into the repository (the normal init path). */
async function promote() {
	const ws = path.resolve(option("workspace") ?? "");
	const statePath = path.join(ws, "harness.json");
	if (!existsSync(statePath)) throw new Error(`no harness.json in ${ws} — is this a local workspace?`);
	const state = JSON.parse(await readFile(statePath, "utf8"));
	if (!state.repoRoot) throw new Error(`${statePath} does not record a repoRoot`);
	if (!existsSync(path.join(state.repoRoot, "manifest.json"))) {
		throw new Error(`repoRoot no longer looks like a plugin repo: ${state.repoRoot}`);
	}

	const result = spawnSync(process.execPath, [SELF, "init", "--apply", "--root", state.repoRoot], {
		encoding: "utf8",
	});
	process.stdout.write(result.stdout ?? "");
	process.stderr.write(result.stderr ?? "");
	if (result.status !== 0) return result.status ?? 2;

	await writeFile(statePath, `${JSON.stringify({ ...state, mode: "promoted", promotedAt: new Date().toISOString() }, null, 2)}\n`);
	print("");
	print(`promoted into ${state.repoRoot}`);
	print(`the workspace is kept for comparison: ${ws}`);
	return 0;
}

// --- commands -------------------------------------------------------------

function renderDetect(detected) {
	print(`repo        ${detected.root}`);
	print(`plugin      ${detected.isPlugin ? `${detected.plugin.name} (${detected.plugin.id}) v${detected.plugin.version}` : "NOT an Obsidian plugin"}`);
	print(`build       ${detected.build.script ?? "none"} → ${detected.build.artifactDir}/main.js`);
	print(`harness     ${detected.harness.present ? `${detected.harness.mode} (recorded v${detected.harness.recordedVersion ?? "?"}, shipped v${detected.harness.shippedVersion})` : "absent"}`);
	print(`unit tests  ${detected.tests.unitFiles} file(s); e2e checks ${detected.tests.e2eChecks}`);
	if (detected.package.competingRunner.length) {
		print(`note        other test runner(s) installed: ${detected.package.competingRunner.join(", ")}`);
	}
	print("");
	print("pieces:");
	for (const piece of detected.pieces) {
		const state = !piece.present ? "missing" : piece.outdated ? `v${piece.installedVersion} (outdated)` : piece.managed ? `v${piece.installedVersion}` : "present (unmanaged)";
		print(`  ${piece.dest.padEnd(34)} ${state}`);
	}
}

function renderAudit(report) {
	print(`harness audit — ${report.root}`);
	print(`plugin: ${report.plugin ? `${report.plugin.name} (${report.plugin.id})` : "not detected"}`);
	print("");
	for (const entry of report.checks) {
		const mark = entry.ok ? "ok  " : entry.required ? "GAP " : "warn";
		print(`  ${mark} ${entry.id.padEnd(24)} ${entry.detail}`);
	}
	print("");
	print(report.ok ? `required pieces complete; harness ${report.harness.mode} (v${report.harness.shippedVersion})` : `${report.gaps.length} required gap(s): ${report.gaps.join(", ")}`);
	if (report.warnings.length) print(`optional gaps: ${report.warnings.join(", ")}`);
}

function renderPlan({ actions, notes }) {
	if (actions.length === 0) {
		print("nothing to do — the harness is already current.");
	} else {
		print(`${actions.length} action(s)${APPLY ? "" : " (dry run; pass --apply to write)"}:`);
		for (const action of actions) print(`  ${action.kind.padEnd(14)} ${action.dest}  — ${action.why}`);
	}
	for (const note of notes) print(`  note: ${note}`);
}

async function runVerify(withE2e) {
	const steps = [["test:unit", ["run", "test:unit"]]];
	if (withE2e) steps.push(["test:e2e", ["run", "test:e2e"]]);
	const outcomes = [];
	for (const [name, args] of steps) {
		print(`\n$ npm ${args.join(" ")}`);
		const result = spawnSync("npm", args, {
			cwd: ROOT,
			// In JSON mode the child's stdout would corrupt the JSON document, so
			// capture it and carry it in the result instead.
			stdio: AS_JSON ? "pipe" : "inherit",
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
		});
		if (AS_JSON) {
			const tail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-25).join("\n");
			outcomes.push({ step: name, ok: result.status === 0, exitCode: result.status, outputTail: tail });
		} else {
			outcomes.push({ step: name, ok: result.status === 0 });
		}
		if (result.status !== 0) break;
	}
	return outcomes;
}

// --- store review ---------------------------------------------------------

/**
 * What the community directory scans, expressed as checks a repo can run.
 *
 * The directory runs an ESLint configuration built on eslint-plugin-obsidianmd
 * plus release-level checks (build verification, artifact attestation,
 * vulnerable dependencies) and publishes the result as a Scorecard. This does
 * not reproduce the scanner: it checks the parts a repository owns — versions,
 * configuration, manifest wording, attestation, hygiene — and hands the rest to
 * the project's own lint.
 *
 * Levels: fail exits 1, warn does not. A missing floor is a fail because the
 * scanner is already stricter than an old plugin reports; wording is a fail
 * because the submission bot rejects it.
 */
const REVIEW_FLOOR = "0.6.0";
const DEPRECATED_PACKAGES = ["builtin-modules"];

function parseVersion(text) {
	const match = String(text ?? "").match(/(\d+)\.(\d+)\.(\d+)/);
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function versionAtLeast(have, want) {
	const a = parseVersion(have);
	const b = parseVersion(want);
	if (!a || !b) return false;
	for (let i = 0; i < 3; i += 1) {
		if (a[i] !== b[i]) return a[i] > b[i];
	}
	return true;
}

async function readJsonIfPresent(rel) {
	const file = abs(rel);
	if (!(await exists(file))) return null;
	return JSON.parse(await readFile(file, "utf8"));
}

async function review() {
	const checks = [];
	const add = (id, level, detail, fix) => checks.push({ id, level, detail, fix });

	const pkg = (await readJsonIfPresent("package.json")) ?? {};
	const manifest = (await readJsonIfPresent("manifest.json")) ?? {};
	const config = (await readJsonIfPresent(".obsidian-dev-harness.json")) ?? {};
	const floor = config.review?.eslintFloor ?? REVIEW_FLOOR;

	// 1. The lint plugin the directory grades with.
	const declared = pkg.devDependencies?.["eslint-plugin-obsidianmd"] ?? pkg.dependencies?.["eslint-plugin-obsidianmd"];
	if (!declared) {
		add("eslint-plugin", "fail", "eslint-plugin-obsidianmd is not a dependency", "npm i -D eslint-plugin-obsidianmd");
	} else if (!versionAtLeast(declared, floor)) {
		add("eslint-plugin", "fail", `declared ${declared}, directory runs ${floor}+`, `npm i -D eslint-plugin-obsidianmd@^${floor}`);
	} else {
		add("eslint-plugin", "pass", `declared ${declared}`);
	}

	const installedPath = abs("node_modules/eslint-plugin-obsidianmd/package.json");
	if (await exists(installedPath)) {
		const installed = JSON.parse(await readFile(installedPath, "utf8")).version;
		if (!versionAtLeast(installed, floor)) {
			add("eslint-installed", "warn", `installed ${installed}, directory runs ${floor}+`, "npm install");
		} else {
			add("eslint-installed", "pass", `installed ${installed}`);
		}
	} else {
		add("eslint-installed", "warn", "dependencies not installed", "npm ci");
	}

	// 2. The config that makes those rules run.
	const configFiles = (await readdir(ROOT)).filter((name) => /^eslint\.config\.(mjs|mts|cjs|cts|js|ts)$/.test(name));
	if (configFiles.length === 0) {
		add("eslint-config", "fail", "no flat ESLint config at the repo root", "add eslint.config.mjs (see references/store-review.md)");
	} else {
		const text = await readFile(abs(configFiles[0]), "utf8");
		if (!/obsidianmd\.configs\.recommended/.test(text)) {
			add("eslint-config", "fail", `${configFiles[0]} does not spread obsidianmd.configs.recommended`, "add the recommended config");
		} else if (!/projectService/.test(text)) {
			add("eslint-config", "warn", `${configFiles[0]} has no parserOptions.projectService; type-aware rules report nothing`, "add parserOptions.projectService");
		} else {
			add("eslint-config", "pass", `${configFiles[0]} uses the recommended config with type information`);
		}
		// The harness writes .mjs into .odh/, and the recommended config lints
		// .mjs: without an ignore, `eslint .` dies on a file that is not the
		// plugin's.
		if (!/\.odh/.test(text)) {
			add("eslint-ignores-odh", "fail", `${configFiles[0]} does not ignore .odh/, so eslint . fails on harness templates`, 'add ".odh" to globalIgnores');
		} else {
			add("eslint-ignores-odh", "pass", ".odh/ ignored");
		}
	}

	// 3. The lint command the checks need to actually run. A repo may chain
	// scripts (`lint` → `lint:biome && lint:eslint`), so any lint script that
	// invokes eslint at the root counts.
	const lintScripts = Object.entries(pkg.scripts ?? {}).filter(([name]) => /^lint/.test(name));
	const rootLint = lintScripts.find(([, cmd]) => /\beslint \./.test(cmd));
	if (lintScripts.length === 0) {
		add("lint-script", "warn", "no lint script", 'add "lint": "eslint ."');
	} else if (!rootLint) {
		add("lint-script", "warn", `no lint script runs eslint at the root: ${lintScripts.map(([n]) => n).join(", ")}`, 'run "eslint ." so manifest.json and LICENSE are linted too');
	} else {
		add("lint-script", "pass", `${rootLint[0]}: ${rootLint[1]}`);
	}

	// 4. Manifest wording: the submission bot rejects these.
	const description = String(manifest.description ?? "");
	if (!description) {
		add("manifest-description", "fail", "manifest.json has no description", "add one, 250 characters or fewer, ending in a period");
	} else {
		const problems = [];
		if (!description.trim().endsWith(".")) problems.push("does not end with a period");
		if (description.length > 250) problems.push(`${description.length} characters, limit 250`);
		if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(description)) problems.push("contains an emoji");
		if (problems.length > 0) add("manifest-description", "fail", problems.join("; "), "rewrite the description");
		else add("manifest-description", "pass", `${description.length} characters, ends with a period`);
	}

	const name = String(manifest.name ?? "");
	if (name && /^[^a-z]+$/.test(name) && /[A-Z]/.test(name)) {
		add("manifest-name", "warn", `"${name}" is all capitals`, "the directory warns about names in all caps");
	} else if (name) {
		add("manifest-name", "pass", name);
	}

	if (!parseVersion(manifest.minAppVersion)) {
		add("manifest-minapp", "fail", "minAppVersion is missing or malformed", "set the oldest Obsidian the plugin supports");
	} else {
		add("manifest-minapp", "pass", `minAppVersion ${manifest.minAppVersion}`);
	}

	// 5. Release mechanics: attestation is what the Review tab reports as passed.
	const workflowDir = abs(".github/workflows");
	const workflows = (await exists(workflowDir)) ? (await readdir(workflowDir)).filter((f) => /\.ya?ml$/.test(f)) : [];
	let attestation = null;
	for (const file of workflows) {
		const text = await readFile(path.join(workflowDir, file), "utf8");
		if (/actions\/attest|attest-build-provenance/.test(text)) {
			attestation = { file, main: /main\.js/.test(text) };
			break;
		}
	}
	if (!attestation) {
		add("attestation", "warn", "no GitHub artifact attestation in any workflow", "actions/attest-build-provenance for main.js and styles.css");
	} else if (!attestation.main) {
		add("attestation", "warn", `${attestation.file} attests some assets but does not name main.js`, "include main.js in the attestation subject path");
	} else {
		add("attestation", "pass", `${attestation.file} attests the release assets`);
	}

	const trackedMain = spawnSync("git", ["ls-files", "--error-unmatch", "main.js"], { cwd: ROOT, encoding: "utf8" });
	if (trackedMain.status === 0) {
		add("build-output", "fail", "main.js is committed", "git rm --cached main.js and add it to .gitignore");
	} else {
		add("build-output", "pass", "main.js is not committed");
	}

	// 6. Hygiene the Health score reads.
	for (const [id, file] of [["readme", "README.md"], ["license", "LICENSE"], ["contributing", "CONTRIBUTING.md"]]) {
		const present = await exists(abs(file));
		if (present) add(id, "pass", `${file} present`);
		else add(id, id === "contributing" ? "warn" : "fail", `${file} missing`, `add ${file}`);
	}

	// 7. Dependencies the directory flags.
	const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
	const deprecated = DEPRECATED_PACKAGES.filter((name) => allDeps[name]);
	if (deprecated.length > 0) {
		add("deprecated-packages", "warn", deprecated.join(", "), "replace with Node.js built-ins");
	} else {
		add("deprecated-packages", "pass", "no flagged packages");
	}

	// 8. Optional: the project's own lint, which is where deprecated Obsidian
	// APIs show up. Slow, so it runs only when asked.
	if (flag("lint")) {
		const run = spawnSync("npx", ["eslint", ".", "--format", "json"], {
			cwd: ROOT,
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
			timeout: 300_000,
		});
		let parsed = null;
		try {
			parsed = JSON.parse(run.stdout || "[]");
		} catch {
			parsed = null;
		}
		if (!parsed) {
			const tail = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim().split("\n").slice(-4).join(" ");
			add("eslint-run", "fail", `eslint did not complete: ${tail}`, "fix the config so lint runs");
		} else {
			const errors = parsed.reduce((sum, file) => sum + file.errorCount, 0);
			const warnings = parsed.reduce((sum, file) => sum + file.warningCount, 0);
			const byRule = new Map();
			for (const file of parsed) {
				for (const message of file.messages) {
					const key = message.ruleId ?? "unlabelled";
					byRule.set(key, (byRule.get(key) ?? 0) + 1);
				}
			}
			const worst = [...byRule.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([rule, n]) => `${rule} ×${n}`);
			const detail = `${errors} error(s), ${warnings} warning(s)${worst.length ? ` — ${worst.join(", ")}` : ""}`;
			add("eslint-run", errors > 0 ? "fail" : warnings > 0 ? "warn" : "pass", detail, errors > 0 ? "npm run lint" : "");
		}
	}

	const failed = checks.filter((c) => c.level === "fail");
	const warned = checks.filter((c) => c.level === "warn");
	const report = { root: ROOT, checks, ok: failed.length === 0, failed: failed.map((c) => c.id), warned: warned.map((c) => c.id) };

	if (AS_JSON) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		print(`store review — ${ROOT}`);
		print(`floor: eslint-plugin-obsidianmd ${floor}${flag("lint") ? "" : " (pass --lint to run eslint)"}`);
		print("");
		for (const entry of checks) {
			print(`  ${entry.level === "pass" ? "ok  " : entry.level === "fail" ? "FAIL" : "warn"} ${entry.id.padEnd(22)} ${entry.detail}`);
			if (entry.level !== "pass" && entry.fix) print(`       ${" ".repeat(22)} ${entry.fix}`);
		}
		print("");
		print(report.ok ? `${checks.length - warned.length} check(s) pass${warned.length ? `, ${warned.length} warning(s)` : ""}` : `${failed.length} blocking issue(s): ${failed.map((c) => c.id).join(", ")}`);
	}
	return report.ok ? 0 : 1;
}

// --- record ---------------------------------------------------------------

function gh(args) {
	return spawnSync("gh", args, { cwd: ROOT, encoding: "utf8" });
}

/**
 * Which artifact routes this gh can actually take.
 *
 * Pull request artifacts are a separate extension (`gh extension list`).
 * Issue artifacts ship in gh core from 2.108 as a preview command, so the
 * extension list can never answer for them - probe the command itself. Probed
 * once per run: three spawns per record() would be waste, and a preview can
 * change between runs but not inside one.
 */
let capabilityCache;
function recordCapabilities() {
	if (capabilityCache) return capabilityCache;
	const ext = gh(["extension", "list"]);
	const pr = ext.status === 0 && /gh-pr-artifact/.test(ext.stdout ?? "");
	const issue = gh(["issue", "artifact", "--help"]).status === 0;
	capabilityCache = { pr, issue };
	return capabilityCache;
}

/** Issue artifacts carry no commit: read the list to find the record by name. */
function listIssueArtifacts(target) {
	const out = gh(["issue", "artifact", "list", String(target), "--json", "number,name"]);
	if (out.status !== 0) return null;
	try {
		const parsedList = JSON.parse(out.stdout ?? "[]");
		return Array.isArray(parsedList) ? parsedList : null;
	} catch {
		return null;
	}
}

/** A full commit OID is what the artifact API accepts; expand a short one. */
function fullCommit(short) {
	if (!short) return null;
	if (/^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(short)) return short;
	const out = spawnSync("git", ["rev-parse", short], { cwd: ROOT, encoding: "utf8" });
	if (out.status !== 0) die(`cannot resolve "${short}" to a commit in this repository`);
	const oid = (out.stdout ?? "").trim();
	if (!/^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(oid)) die(`git rev-parse returned "${oid}", which is not a full commit OID`);
	return oid;
}

function currentPullRequest() {
	const out = gh(["pr", "view", "--json", "number,url"]);
	if (out.status !== 0) return null;
	try {
		const data = JSON.parse(out.stdout ?? "{}");
		return data.url ?? (data.number ? String(data.number) : null);
	} catch {
		return null;
	}
}

/**
 * Find this harness's own record comment for a name: the first comment whose
 * body starts with the marker. Returning the id is what lets `record` edit a
 * spec in place instead of posting a second, competing copy.
 */
function findRecordComment(repoSlug, number, marker) {
	const listing = gh(["api", `repos/${repoSlug}/issues/${number}/comments`, "--paginate"]);
	if (listing.status !== 0) return null;
	let comments;
	try {
		comments = JSON.parse(listing.stdout ?? "[]");
	} catch {
		return null;
	}
	if (!Array.isArray(comments)) return null;
	const match = comments.find((entry) => typeof entry?.body === "string" && entry.body.startsWith(marker));
	return match ? String(match.id) : null;
}

/**
 * Publish one record. An artifact replaces itself when republished under the
 * same name, which is why the spec keeps one object across both gates instead
 * of accumulating dated files.
 *
 * Where no artifact route exists - another host, an old gh, a missing
 * extension - the record goes up as a comment, and the comment is edited in
 * place on the next run. Say which happened; never imply an artifact was
 * published when it was not.
 */
async function record() {
	const kind = parsed.positionals[1];
	if (!kind || !RECORD_KINDS.includes(kind)) {
		die(`usage: harness record ${RECORD_KINDS.join("|")} --body-file <file> [--pr <url|number> | --issue <number>] [--commit <oid>] [--attach <file>[,<file>]] [--dry-run]`);
	}
	const bodyFile = option("body-file");
	if (!bodyFile) die("--body-file <file> is required (the Markdown you want to publish)");
	if (!(await exists(path.resolve(ROOT, bodyFile)))) die(`no such file: ${bodyFile}`);

	const issueOption = option("issue");
	const prOption = option("pr");
	const target = prOption ?? issueOption ?? currentPullRequest();
	if (!target) die("no pull request found for this branch - pass --pr <url|number> or --issue <number>");

	const name = option("name") ?? kind;
	const commit = fullCommit(option("commit"));
	const attachments = (option("attach") ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
	const onIssue = Boolean(issueOption) && !prOption;
	const capabilities = recordCapabilities();

	// Issue artifacts have an edit history, not a commit pin. Dropping --commit
	// silently would let the caller believe the record names a commit.
	if (onIssue && commit) die("issue artifacts are not pinned to a commit - omit --commit for --issue");

	const artifactPath = onIssue ? capabilities.issue : capabilities.pr;
	const attachArgs = attachments.flatMap((file) => ["--attach", file]);

	let plan;
	if (artifactPath && onIssue) {
		// Issue artifacts are edited by number, not by name, so the existing
		// record is found through the list before deciding create or edit.
		const listed = listIssueArtifacts(target);
		const existing = listed?.find((entry) => entry?.name === name);
		plan = existing
			? {
					mode: "issue-artifact",
					updates: true,
					argv: ["issue", "artifact", "edit", String(target), String(existing.number), "--body-file", bodyFile, ...attachArgs],
				}
			: {
					mode: "issue-artifact",
					updates: false,
					argv: ["issue", "artifact", "create", String(target), "--name", name, "--body-file", bodyFile, ...attachArgs],
				};
	} else if (artifactPath) {
		plan = {
			mode: "artifact",
			argv: [
				"pr-artifact", "publish", String(target),
				"--name", name,
				"--body-file", bodyFile,
				...(commit ? ["--commit", commit] : []),
				...attachArgs,
			],
		};
	} else {
		plan = {
			mode: "comment",
			argv: [
				onIssue ? "issue" : "pr", "comment", String(target),
				"--body-file", bodyFile,
			],
		};
	}

	// A record is one document per name, not a diary. On the comment route the
	// harness marks its own comment and edits it in place, so a second run of
	// `record spec` replaces the spec instead of stacking a second copy.
	const marker = `<!-- odh-record ${name} -->`;
	const commentNumber = String(target).match(/(\d+)\/?$/)?.[1];
	const repoSlug = gh(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]).stdout?.trim() ?? "";
	const previousComment = plan.mode === "comment" && commentNumber && repoSlug ? findRecordComment(repoSlug, commentNumber, marker) : null;

	if (plan.mode === "comment") {
		// Compose the marked body once, so create and update publish byte-identical text.
		const markedBody = path.join(os.tmpdir(), `odh-record-${name.replace(/[^\w.-]/g, "-")}.md`);
		await writeFile(markedBody, `${marker}\n${await readFile(path.resolve(ROOT, bodyFile), "utf8")}`);
		plan.argv = previousComment
			? ["api", "--method", "PATCH", `repos/${repoSlug}/issues/comments/${previousComment}`, "-F", `body=@${markedBody}`]
			: [(onIssue ? "issue" : "pr"), "comment", String(target), "--body-file", markedBody];
		plan.updates = Boolean(previousComment);
	}

	if (flag("dry-run")) {
		const payload = { kind, name, target, mode: plan.mode, updated: Boolean(plan.updates), command: `gh ${plan.argv.join(" ")}`, commit, attachments };
		if (AS_JSON) console.log(JSON.stringify(payload, null, 2));
		else {
			const what = plan.updates ? " (updating the existing record)" : "";
			print(`would publish "${name}" as a ${plan.mode}${what}\n  gh ${plan.argv.join(" ")}`);
		}
		return 0;
	}

	const run = gh(plan.argv);
	if (run.status !== 0) {
		const detail = (run.stderr ?? "").trim() || (run.stdout ?? "").trim() || `gh exited ${run.status}`;
		process.stderr.write(`harness: publishing "${name}" failed: ${detail}\n`);
		return 1;
	}

	// Verify by reading back: a zero exit is not evidence the record exists.
	if (plan.mode === "artifact") {
		const listed = gh(["pr-artifact", "list", String(target)]);
		const confirmed = listed.status === 0 && new RegExp(`(^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`).test(listed.stdout ?? "");
		if (!confirmed) {
			process.stderr.write(`harness: gh reported success but "${name}" is not in the pull request's artifact list\n`);
			return 1;
		}
	} else if (plan.mode === "issue-artifact") {
		// Names are not unique on an issue, so one name means one artifact. Two
		// would mean the update path created a rival copy of the record.
		const after = listIssueArtifacts(target);
		const copies = (after ?? []).filter((entry) => entry?.name === name).length;
		if (copies === 0) {
			process.stderr.write(`harness: gh reported success but "${name}" is not in the issue's artifact list\n`);
			return 1;
		}
		if (copies > 1) {
			process.stderr.write(`harness: the issue holds ${copies} artifacts named "${name}"\n`);
			return 1;
		}
	} else if (repoSlug && commentNumber) {
		// One marked comment per name. Two would mean the update path posted a
		// second copy instead of editing the first.
		const listing = gh(["api", `repos/${repoSlug}/issues/${commentNumber}/comments`, "--paginate"]);
		let copies = 0;
		try {
			const comments = JSON.parse(listing.stdout ?? "[]");
			copies = Array.isArray(comments) ? comments.filter((entry) => typeof entry?.body === "string" && entry.body.startsWith(marker)).length : 0;
		} catch {
			copies = 1; // unreadable listing is not proof of a duplicate
		}
		if (copies > 1) {
			process.stderr.write(`harness: the record comment was duplicated (${copies} copies of "${name}")\n`);
			return 1;
		}
	}

	const verb = plan.updates ? "updated" : "published";
	const where =
		plan.mode === "artifact"
			? `artifact "${name}" on ${target}`
			: plan.mode === "issue-artifact"
				? `artifact "${name}" on issue ${target}`
				: onIssue
					? `comment on ${target} (this gh cannot publish issue artifacts - gh 2.108 or later can)`
					: `comment on ${target} (no artifact tab available - install github/gh-pr-artifact to publish an artifact)`;
	if (AS_JSON) console.log(JSON.stringify({ kind, name, target, mode: plan.mode, updated: Boolean(plan.updates), verified: true }, null, 2));
	else print(`${verb} ${kind} as ${where}`);
	return 0;
}

// --- main -----------------------------------------------------------------

const detected = await detect();

switch (command) {
	case "detect": {
		if (AS_JSON) console.log(JSON.stringify(detected, null, 2));
		else renderDetect(detected);
		break;
	}
	case "audit": {
		const report = await audit(detected);
		if (AS_JSON) console.log(JSON.stringify(report, null, 2));
		else renderAudit(report);
		process.exitCode = report.ok ? 0 : 1;
		break;
	}
	case "review": {
		process.exitCode = await review();
		break;
	}
	case "record": {
		process.exitCode = await record();
		break;
	}
	case "init":
	case "upgrade": {
		if (!detected.isPlugin) die("not an Obsidian plugin repo (manifest.json with id/version not found)");
		const { actions, notes, config } = await plan(detected, { examples: flag("examples") });
		if (AS_JSON) console.log(JSON.stringify({ command, actions, notes, apply: APPLY }, null, 2));
		else renderPlan({ actions, notes });
		if (APPLY && actions.length > 0) {
			print("");
			for (const action of actions) print(`  → ${await applyAction(action)}`);
			print(`\nharness v${config.harnessVersion} installed. Next: npm install (if needed), then npm run test:unit.`);
			const installed = await audit(await detect());
			if (!installed.ok) {
				print(`\nstill missing: ${installed.gaps.join(", ")}`);
				process.exitCode = 1;
			}
		}
		break;
	}
	case "verify": {
		const outcomes = await runVerify(flag("e2e"));
		if (AS_JSON) console.log(JSON.stringify({ outcomes }, null, 2));
		process.exitCode = outcomes.every((o) => o.ok) ? 0 : 1;
		break;
	}
	case "local": {
		process.exitCode = await localMode();
		break;
	}
	case "promote": {
		process.exitCode = await promote();
		break;
	}
	case "deploy": {
		// Small convenience for hands-on testing: build, install, reload. The
		// thorough version of this lives in tests/e2e/run-obsidian-cli.mjs.
		const vault = option("vault") ?? detected.config?.e2e?.vault ?? "Obsidian Sandbox";
		const obsidian = process.env.OBSIDIAN_CLI || "/usr/local/bin/obsidian";
		const pluginId = detected.plugin?.id;
		if (!pluginId) die("no plugin id");
		const buildScript = detected.config?.build?.script ?? detected.build.script;
		const artifactDir = detected.config?.build?.artifactDir ?? detected.build.artifactDir;

		const vaultInfo = spawnSync(obsidian, [`vault=${vault}`, "vault", "info=path"], { encoding: "utf8" });
		const vaultPath = (vaultInfo.stdout ?? "").trim().split("=> ").pop();
		if (!vaultPath || path.basename(vaultPath) !== vault) die(`could not resolve vault "${vault}" (is Obsidian running?)`);
		const pluginDir = path.join(vaultPath, ".obsidian", "plugins", pluginId);

		if (flag("restore")) {
			const backup = abs(".odh/backup");
			if (!(await exists(backup))) die("no backup in .odh/backup to restore");
			for (const file of await readdir(backup)) {
				await copyFile(path.join(backup, file), path.join(pluginDir, file));
			}
			const reload = spawnSync(obsidian, [`vault=${vault}`, "plugin:reload", `id=${pluginId}`], { encoding: "utf8" });
			print(`restored ${backup} → ${pluginDir}`);
			if (reload.status !== 0) {
				process.stderr.write(`deploy: restore copied the backup but plugin:reload failed (exit ${reload.status}); the running plugin still holds the previous build.\n`);
				process.exitCode = 1;
			}
			break;
		}

		const build = spawnSync("npm", ["run", buildScript], { cwd: ROOT, stdio: "inherit" });
		if (build.status !== 0) die(`npm run ${buildScript} failed`);

		await mkdir(abs(path.join(".odh", "backup")), { recursive: true });
		await mkdir(pluginDir, { recursive: true });
		for (const file of ["main.js", "manifest.json", "styles.css", "data.json"]) {
			const source = path.join(ROOT, artifactDir, file);
			if (file === "data.json") continue; // never ship settings
			if (!(await exists(source))) continue;
			if (await exists(path.join(pluginDir, file))) {
				await copyFile(path.join(pluginDir, file), abs(path.join(".odh", "backup", file)));
			}
			await copyFile(source, path.join(pluginDir, file));
			print(`  ${file} → ${path.join(pluginDir, file)}`);
		}
		const enabled = spawnSync(obsidian, [`vault=${vault}`, "plugins:enabled", "filter=community", "versions"], { encoding: "utf8" });
		if (!new RegExp(`^${pluginId}\	`, "m").test(enabled.stdout ?? "")) {
			const enable = spawnSync(obsidian, [`vault=${vault}`, "plugin:enable", `id=${pluginId}`, "filter=community"], { encoding: "utf8" });
			if (enable.status !== 0) {
				process.stderr.write(
					`deploy: could not enable ${pluginId} (exit ${enable.status}). The files are already in ${pluginDir}; nothing was rolled back.\n${(enable.stderr ?? "").trim()}\n`,
				);
				process.exitCode = 1;
			}
		}
		const reload = spawnSync(obsidian, [`vault=${vault}`, "plugin:reload", `id=${pluginId}`], { encoding: "utf8" });
		if (reload.status !== 0) {
			// A failed reload is the one failure a developer would otherwise
			// miss: the copy succeeded, so the next test run exercises the old
			// bundle in memory and reports on code that is no longer on disk.
			process.stderr.write(
				`deploy: plugin:reload failed (exit ${reload.status}). The files are already in ${pluginDir}; nothing was rolled back, and the running plugin still holds the previous build.\n${(reload.stderr ?? "").trim()}\n`,
			);
			process.exitCode = 1;
		} else {
			print((reload.stdout ?? "").trim() || "reloaded");
		}
		const errors = spawnSync(obsidian, [`vault=${vault}`, "dev:errors"], { encoding: "utf8" });
		print((errors.stdout ?? "").trim());
		break;
	}
	case "help":
	case "--help": {
		print(
			"obsidian-dev-harness <detect|audit|init|upgrade|local|promote|verify|deploy>\n" +
				"  [--apply] [--json] [--root dir] [--with-ci] [--force] [--examples]\n" +
				"  [--vault-root dir] [--workspace dir]",
		);
		break;
	}
	default:
		die(`unknown command "${command}" (detect, audit, init, upgrade, verify, deploy)`);
}
