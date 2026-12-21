import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

interface Manifest {
	version: string;
	minAppVersion: string;
}

interface PackageJson {
	scripts: Record<string, string>;
	devDependencies: Record<string, string>;
}

function readJson<T>(relativePath: string): T {
	return JSON.parse(readFileSync(path.join(process.cwd(), relativePath), "utf8")) as T;
}

test("manifest, package typings, and typecheck script use the Obsidian 1.13.4 baseline", () => {
	const manifest = readJson<Manifest>("manifest.json");
	const packageJson = readJson<PackageJson>("package.json");

	assert.equal(manifest.minAppVersion, "1.13.4");
	assert.ok(packageJson.devDependencies["@obsidian-typings/obsidian-public-1.13.4"]);
	assert.equal(packageJson.scripts.typecheck, "tsc --noEmit");
});

test("versions.json remains a valid version-to-minAppVersion map", () => {
	const versions = readJson<Record<string, string>>("versions.json");

	for (const [version, minAppVersion] of Object.entries(versions)) {
		assert.match(version, /^\d+\.\d+\.\d+/);
		assert.match(minAppVersion, /^\d+\.\d+\.\d+/);
	}
});

test("release workflow retains unit tests and typechecks before building", () => {
	const workflow = readFileSync(path.join(process.cwd(), ".github/workflows/semantic-release.yml"), "utf8");
	const unitTestStep = workflow.indexOf("run: npm run test:unit");
	const typecheckStep = workflow.indexOf("run: npm run typecheck");
	const buildStep = workflow.indexOf("run: npm run build:${RELEASE_CHANNEL}");

	assert.ok(unitTestStep >= 0, "release workflow must run the unit suite");
	assert.ok(typecheckStep >= 0, "release workflow must run the typecheck");
	assert.ok(buildStep > typecheckStep, "typecheck must run before the release build");
	assert.ok(typecheckStep > unitTestStep, "unit tests must remain in the release gate");
});

test("release workflow commits versions.json together with manifest.json", () => {
	const workflow = readFileSync(path.join(process.cwd(), ".github/workflows/semantic-release.yml"), "utf8");

	assert.match(workflow, /git diff --quiet -- manifest\.json versions\.json/);
	assert.match(workflow, /git add manifest\.json versions\.json/);
});
