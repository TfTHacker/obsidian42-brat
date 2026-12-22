// @odh:template scripts/run-unit-tests.mjs v3
/**
 * Headless unit-test runner for an Obsidian plugin.
 *
 * No test framework is installed: this bundles every `tests/unit/**\/*.test.ts`
 * with esbuild (already present in most plugin repos) against an in-process mock
 * of the Obsidian API, then runs the bundles through Node's built-in `node:test`.
 *
 * The bare `obsidian` specifier is aliased to `tests/mocks/obsidian.ts`, so the
 * test file and the code under test share ONE module instance. That matters:
 * the requestUrl handler registry and Notice capture only work if both sides
 * import the same object.
 *
 * Usage:
 *   npm run test:unit            (or: node scripts/run-unit-tests.mjs)
 *   node scripts/run-unit-tests.mjs --filter settings
 *   node scripts/run-unit-tests.mjs --keep     (keep tests/.unit-build)
 *
 * Exit codes: 0 all green, 1 red or no tests bundled, 2 harness/setup problem.
 * A suite that cannot start must never report success.
 */
import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const argv = process.argv.slice(2);
const keep = argv.includes("--keep");
const valueOf = (name, raw = false) => {
	const index = argv.indexOf(`--${name}`);
	return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--")
		? raw
			? argv[index + 1]
			: path.resolve(argv[index + 1])
		: null;
};
const filter = valueOf("filter", true);
// Local mode: the tests and this runner live outside the repo, so the project
// root and the test directory are supplied explicitly. `@plugin/x` resolves to
// `<root>/src/x` — that indirection is what lets a test file live anywhere.
const projectRoot = valueOf("root") ?? repoRoot;
const testsDir = valueOf("tests") ?? path.join(projectRoot, "tests");

function fail(code, message) {
	console.error(`\nrun-unit-tests: ${message}\n`);
	process.exit(code);
}

// --- esbuild resolution ---------------------------------------------------
// Resolve from the project root so a hoisted / workspace install still works.
const requireFromRoot = createRequire(path.join(projectRoot, "package.json"));
let esbuild;
try {
	esbuild = requireFromRoot("esbuild");
} catch {
	fail(
		2,
		"esbuild is not installed in this project. Install it (`npm i -D esbuild`) " +
			"or point NODE_PATH at an install that provides it.",
	);
}

const unitDir = path.join(testsDir, "unit");
const outDir = path.join(testsDir, ".unit-build");
const mockPath = path.join(testsDir, "mocks", "obsidian.ts");

// `@plugin/foo` → `<projectRoot>/src/foo`. Without this, a test file that lives
// outside the repo (local mode) could not import the code under test at all.
const pluginAlias = {
	name: "odh-plugin-alias",
	setup(build) {
		build.onResolve({ filter: /^@plugin(\/.*)?$/ }, (args) => {
			const subpath = args.path.replace(/^@plugin\/?/, "");
			const base = path.join(projectRoot, "src", subpath || "index");
			for (const candidate of [base, `${base}.ts`, `${base}.mts`, path.join(base, "index.ts")]) {
				if (existsSync(candidate) && !candidate.endsWith("/")) {
					try {
						if (statSync(candidate).isFile()) return { path: candidate };
					} catch {}
				}
			}
			return { path: base, errors: [{ text: `@plugin/${subpath} not found under ${path.join(projectRoot, "src")}` }] };
		});
	},
};

// --- collect entry points (recursive, stable order) -----------------------
async function collect(dir) {
	const entries = await readdir(dir, { withFileTypes: true }).catch(() => null);
	if (!entries) return [];
	const found = [];
	for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
			found.push(...(await collect(full)));
		} else if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.mts")) {
			found.push(full);
		}
	}
	return found;
}

let entries = await collect(unitDir);
if (filter) entries = entries.filter((file) => file.includes(filter));

if (entries.length === 0) {
	fail(1, `no test files found in ${path.relative(repoRoot, unitDir)}${filter ? ` matching "${filter}"` : ""}`);
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const registrationReporter = path.join(outDir, "registration-reporter.mjs");
const registrationOutput = path.join(outDir, "registrations.txt");
await writeFile(
	registrationReporter,
	`export default async function* registrations(source) {
	let fileSeen = false;
	let count = 0;
	for await (const event of source) {
		if (event.type !== "test:enqueue") continue;
		if (!fileSeen) {
			fileSeen = true;
			continue;
		}
		if (event.data.type === "test") count++;
	}
	yield String(count) + "\\n";
}
`,
);

// --- bundle ---------------------------------------------------------------
const bundles = [];
const failures = [];
for (const entry of entries) {
	const rel = path.relative(unitDir, entry).replace(/\.test\.(ts|mts)$/, "");
	const outfile = path.join(outDir, `${rel}.test.mjs`);
	try {
		await esbuild.build({
			entryPoints: [entry],
			bundle: true,
			platform: "node",
			format: "esm",
			target: ["node18"],
			outfile,
			alias: { obsidian: mockPath },
			plugins: [pluginAlias],
			// Bundled CommonJS dependencies (nunjucks, spacetime, …) call
			// require() at load time. The bundle is ESM, so supply a real
			// require through createRequire; without it Node throws
			// "Dynamic require of \"events\" is not supported".
			banner: {
				js: "import { createRequire as __odhCreateRequire } from \"node:module\"; const require = __odhCreateRequire(import.meta.url);",
			},
			// jsdom stays external: opt in per test, never bundle a DOM engine.
			external: ["jsdom", "electron"],
			logLevel: "warning",
			sourcemap: "inline",
			metafile: true,
		});
		// Guard against an unused import that esbuild drops. Test registrations
		// are counted from node:test events when the bundle runs; source or bundle
		// text cannot distinguish a real registration from a `.test()` call.
		const bundled = await readFile(outfile, "utf8");
		const hasRunner = bundled.includes("node:test");
		if (!hasRunner) {
			failures.push({
				file: path.relative(repoRoot, entry),
				message: "bundle registers no tests (no `node:test` import survived bundling)",
			});
			continue;
		}
		bundles.push(outfile);
	} catch (error) {
		failures.push({ file: path.relative(repoRoot, entry), message: error?.message ?? String(error) });
	}
}

if (failures.length > 0) {
	for (const failure of failures) {
		console.error(`\nBUNDLE FAILED: ${failure.file}\n${failure.message}`);
	}
	fail(1, `${failures.length} test file(s) failed to bundle`);
}

// --- run ------------------------------------------------------------------
// Run each bundle on its own so a bundle that registers nothing cannot hide
// behind the passing tests of its neighbours. `node --test` treats a file with
// no cases (or only an empty describe) as a passing file, so a per-bundle run
// with a per-bundle count is the only way to be sure each file asserts something.
const count = (output, label) => {
	const match = String(output ?? "").match(new RegExp(`(?:\\u2139|#)\\s*${label}\\s+(\\d+)`));
	return match ? Number(match[1]) : null;
};

let exitCode = 0;
let totalPassed = 0;
let totalFailed = 0;

for (const bundle of bundles) {
	const result = spawnSync(
		process.execPath,
		[
			"--test",
			"--test-reporter",
			"spec",
			"--test-reporter-destination",
			"stdout",
			"--test-reporter",
			registrationReporter,
			"--test-reporter-destination",
			registrationOutput,
			bundle,
		],
		{
			encoding: "utf8",
			cwd: repoRoot,
			maxBuffer: 64 * 1024 * 1024,
		},
	);
	process.stdout.write(result.stdout ?? "");
	process.stderr.write(result.stderr ?? "");

	if (result.error) fail(2, `could not start the test runner: ${result.error.message}`);
	if (result.status === null) fail(2, "test runner was terminated by a signal");

	const registrations = Number(await readFile(registrationOutput, "utf8"));
	if (!Number.isInteger(registrations)) fail(2, "could not count test registrations");
	const passed = count(result.stdout, "pass");
	const failedCount = count(result.stdout, "fail");
	if (passed !== null) totalPassed += passed;
	if (failedCount) totalFailed += failedCount;

	if (result.status !== 0) {
		exitCode = result.status;
		continue;
	}
	if (registrations < 1) {
		console.error(
			`\nEMPTY SUITE: ${path.relative(repoRoot, bundle)} registers no tests. ` +
				"`node --test` would report it as passing; the harness refuses that.",
		);
		exitCode = 1;
	}
}

if (!keep) await rm(outDir, { recursive: true, force: true });

console.log(
	`\nrun-unit-tests: ${entries.length} bundle(s) ${exitCode === 0 ? "green" : "RED"} (${totalPassed} passed${totalFailed ? `, ${totalFailed} failed` : ""})`,
);
process.exit(exitCode);
