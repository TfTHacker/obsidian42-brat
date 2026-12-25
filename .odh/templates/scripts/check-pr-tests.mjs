#!/usr/bin/env node
// @odh:template scripts/check-pr-tests.mjs v2
/**
 * Fails when a pull request changes product source without changing any tests.
 *
 * This is the non-negotiable half of the testing policy: an agent can produce
 * plausible code with no test, and a review of the diff rarely catches it. The
 * gate makes "no test" loud instead of invisible.
 *
 * Usage:
 *   node scripts/check-pr-tests.mjs [base-ref] [--files=a,b,c]
 *   node scripts/check-pr-tests.mjs --paths=src --paths=lib
 *
 * Waiver: a maintainer applies one of the labels in `waiverLabels`
 * (default: skip-test-check, no-tests-needed) and CI passes PR_LABELS in.
 *
 * Config (optional, in .obsidian-dev-harness.json):
 *   ci.sourcePrefixes  ["src/"]        directories that count as product code
 *   ci.testPrefixes    ["tests/"]      directories that count as tests
 *   ci.waiverLabels    ["skip-test-check"]
 */
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

const argv = process.argv.slice(2);
const filesArg = argv.find((arg) => arg.startsWith("--files="));
const pathArgs = argv.filter((arg) => arg.startsWith("--paths=")).map((arg) => arg.slice("--paths=".length));
const positional = argv.find((arg) => !arg.startsWith("--"));

let config = { ci: {} };
try {
	config = JSON.parse(await readFile(path.join(process.cwd(), ".obsidian-dev-harness.json"), "utf8"));
} catch {
	/* defaults below */
}

const sourcePrefixes = config.ci?.sourcePrefixes?.length ? config.ci.sourcePrefixes : ["src/"];
const testPrefixes = config.ci?.testPrefixes?.length ? config.ci.testPrefixes : ["tests/"];
const waiverLabels = new Set(config.ci?.waiverLabels ?? ["skip-test-check", "no-tests-needed"]);

const baseRef =
	positional || `origin/${process.env.GITHUB_BASE_REF || config.ci?.baseBranch || "main"}`;

const labels = (process.env.PR_LABELS || "")
	.split(",")
	.map((label) => label.trim())
	.filter(Boolean);
const waived = labels.some((label) => waiverLabels.has(label));

const changedFiles = filesArg
	? filesArg
			.slice("--files=".length)
			.split(",")
			.map((file) => file.trim())
			.filter(Boolean)
	: execFileSync("git", ["diff", "--name-only", "-z", `${baseRef}...HEAD`], { encoding: "utf8" })
			// -z turns off git's path quoting. Without it a non-ASCII path comes
			// back as "src/caf\303\251.ts", the quote defeats startsWith("src/"),
			// and the gate reports that no product code changed.
			.split("\0")
			.filter(Boolean);

const prefixes = pathArgs.length ? pathArgs : sourcePrefixes;
const sourceFiles = changedFiles.filter((file) => prefixes.some((prefix) => file.startsWith(prefix)));
const testFiles = changedFiles.filter((file) => testPrefixes.some((prefix) => file.startsWith(prefix)));

if (sourceFiles.length > 0 && testFiles.length === 0) {
	if (waived) {
		console.log("check-pr-tests: waived by maintainer label.");
		process.exit(0);
	}
	console.error("This pull request changes product source but does not change any tests.");
	console.error("");
	console.error("Changed source files:");
	for (const file of sourceFiles) console.error(`  - ${file}`);
	console.error("");
	console.error("Add or update a test under " + testPrefixes.join(", ") + " (see the testing policy in AGENTS.md).");
	console.error(
		`If no test is needed (pure refactor, docs, config), a maintainer can apply the "${[...waiverLabels][0]}" label.`,
	);
	process.exit(1);
}

if (sourceFiles.length === 0) {
	console.log("check-pr-tests: no product source changes; requirement does not apply.");
} else {
	console.log(`check-pr-tests: OK (${sourceFiles.length} source file(s), ${testFiles.length} test file(s) changed).`);
}
