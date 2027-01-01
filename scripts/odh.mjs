#!/usr/bin/env node
// @odh:template scripts/odh.mjs v1
//
// Entry point for `npm run harness:*`. The real harness lives in `.odh/harness.mjs`
// after `init`, so this shim forwards to it. When the copy is missing — a fresh
// clone, a repo that only inherited the npm scripts, or a `.odh/` someone deleted
// — it says how to fetch it instead of printing a MODULE_NOT_FOUND stack.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const INSTALL = `curl -fsSL https://raw.githubusercontent.com/johannrichard/obsidian-dev-harness/main/install.sh | bash -s -- init --apply`;
const LOCAL = path.join(process.cwd(), ".odh", "harness.mjs");
const args = process.argv.slice(2);

if (existsSync(LOCAL)) {
	const result = spawnSync(process.execPath, [LOCAL, ...args], { stdio: "inherit" });
	process.exit(result.status ?? 1);
}

const wantsFetch = args.includes("--fetch");
const cleaned = args.filter((arg) => arg !== "--fetch");

console.error(
	[
		"The harness is not installed in this repo: .odh/harness.mjs is missing.",
		"",
		"Install it from the repository:",
		`  ${INSTALL}`,
		"",
		"Or fetch and run in one step:",
		`  node scripts/odh.mjs ${cleaned.join(" ")} --fetch`,
	].join("\n"),
);

if (!wantsFetch) process.exit(1);

const fetch = spawnSync("bash", ["-c", INSTALL], { stdio: "inherit" });
if (fetch.status !== 0) process.exit(fetch.status ?? 1);

if (!existsSync(LOCAL)) {
	console.error(`install finished but ${LOCAL} is still missing; run it from the repo root.`);
	process.exit(1);
}

const retry = spawnSync(process.execPath, [LOCAL, ...cleaned], { stdio: "inherit" });
process.exit(retry.status ?? 1);
