/**
 * Headless unit-test runner for BRAT.
 *
 * No test framework is installed: this bundles each `tests/unit/*.test.ts` with
 * esbuild (already a devDependency) against an in-process mock of the Obsidian
 * API, then runs the bundles through Node's built-in `node:test` runner.
 *
 * The `obsidian` package specifier is aliased to `tests/mocks/obsidian.ts` so a
 * single module instance is shared between the test file and the code under
 * test (required for the requestUrl handler registry and Notice capture).
 */
import { mkdir, readdir, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const unitDir = path.join(repoRoot, "tests", "unit");
const outDir = path.join(repoRoot, "tests", ".unit-build");
const mockPath = path.join(repoRoot, "tests", "mocks", "obsidian.ts");

const entries = (await readdir(unitDir))
	.filter((file) => file.endsWith(".test.ts"))
	.sort()
	.map((file) => path.join(unitDir, file));

if (entries.length === 0) {
	console.error("No test files found in tests/unit/");
	process.exit(1);
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const bundles = [];
let bundleFailed = false;
for (const entry of entries) {
	const rel = path
		.relative(repoRoot, entry)
		.replace(/[\\/]/g, "-")
		.replace(/\.test\.ts$/, "");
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
			external: ["jsdom"],
			logLevel: "warning",
			sourcemap: false,
		});
		bundles.push(outfile);
	} catch (error) {
		bundleFailed = true;
		console.error(`BUNDLE FAILED: ${rel}\n${error.message}`);
	}
}

if (bundleFailed) {
	process.exit(1);
}

const result = spawnSync(
	process.execPath,
	["--test", "--test-reporter", "spec", ...bundles],
	{ stdio: "inherit", cwd: repoRoot },
);

if (result.status === null) {
	console.error("Test runner was terminated by a signal.");
	process.exit(1);
}
process.exit(result.status);
