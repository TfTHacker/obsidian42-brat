#!/usr/bin/env node
// Fails when a pull request changes src/ without changing any tests/.
// Usage: node scripts/check-pr-tests.mjs [base-ref] [--files=a,b]
// Waiver: add the "skip-test-check" label (maintainers only).
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const filesArg = args.find((arg) => arg.startsWith("--files="));
const baseRef = args.find((arg) => !arg.startsWith("--")) || `origin/${process.env.GITHUB_BASE_REF || "beta"}`;
const runnerLabel = process.env.PR_LABELS || "";
const waiverLabels = new Set(["skip-test-check", "no-tests-needed"]);
const labels = runnerLabel.split(",").map((label) => label.trim()).filter(Boolean);

let changedFiles;
if (filesArg) {
	changedFiles = filesArg.slice("--files=".length).split(",").map((file) => file.trim()).filter(Boolean);
} else {
	const output = execFileSync("git", ["diff", "--name-only", "-z", `${baseRef}...HEAD`], {
		encoding: "utf8",
	});
	changedFiles = output.split("\0").filter(Boolean);
}

const srcFiles = changedFiles.filter((file) => file.startsWith("src/"));
const testFiles = changedFiles.filter((file) => file.startsWith("tests/"));
const waived = labels.some((label) => waiverLabels.has(label));

if (srcFiles.length > 0 && testFiles.length === 0 && !waived) {
	console.error("This pull request changes src/ but does not change any tests/.");
	console.error("");
	console.error("Changed source files:");
	for (const file of srcFiles) console.error(`  - ${file}`);
	console.error("");
	console.error("Add or update a test under tests/ following the TDD workflow in CONTRIBUTING.md.");
	console.error('If no test is needed (for example a pure refactor), ask a maintainer to add the "skip-test-check" label.');
	process.exit(1);
}

if (waived && srcFiles.length > 0 && testFiles.length === 0) {
	console.log("Check waived by maintainer label.");
} else if (srcFiles.length === 0) {
	console.log("No src/ changes; test requirement does not apply.");
} else if (testFiles.length === 0) {
	console.log("No test changes and no src/ changes; check passes.");
} else {
	console.log(`OK: src/ changes accompanied by ${testFiles.length} changed test file(s).`);
}
