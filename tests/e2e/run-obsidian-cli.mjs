/**
 * E2E smoke test for BRAT against a live Obsidian instance via the Obsidian CLI.
 *
 * HARD RULE: this script may only ever touch the vault named "Obsidian Sandbox".
 * It back ups that vault's `.obsidian/plugins/obsidian42-brat/` directory before
 * touching anything and restores it (in-place, hardlink-preserving) in `finally`,
 * so the sandbox is left byte-for-byte as it started (plus a plugin reload).
 *
 * The Obsidian CLI exits 0 even on failure, so every command's output is
 * inspected and a line starting with "Error:" is treated as a failure.
 *
 * Run: npm run test:e2e           (no network)
 *      npm run test:e2e -- --network  (also exercise a GitHub fetch)
 */
import { spawnSync } from "node:child_process";
import { cp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OBSIDIAN = "/usr/local/bin/obsidian";
const VAULT_NAME = "Obsidian Sandbox";
const PLUGIN_ID = "obsidian42-brat";
const NETWORK_OPT_IN = process.argv.includes("--network");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const buildDir = path.join(repoRoot, "build");
const backupDir = path.join(repoRoot, "tests", "e2e", ".backup");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let vaultPluginDir = null;
let backupTaken = false;

// --- CLI helpers ----------------------------------------------------------

function cli(...args) {
	const result = spawnSync(OBSIDIAN, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
	return { stdout: (result.stdout ?? "").trimEnd(), code: result.status };
}

/** Run an Obsidian CLI command scoped to the sandbox vault. */
function vaultCli(command, ...params) {
	return cli(`vault=${VAULT_NAME}`, command, ...params);
}

function hasErrorMark(output) {
	return /(^|\n)\s*Error:/.test(output);
}

function assertNoError(output, context) {
	if (hasErrorMark(output)) {
		throw new Error(`${context}: ${output.split("\n")[0]}`);
	}
}

/** Evaluate JS in Obsidian and return the value after the `=> ` marker. */
function evalJs(code) {
	const { stdout } = vaultCli("eval", `code=${code}`);
	if (hasErrorMark(stdout)) {
		throw new Error(`eval failed (${code.slice(0, 80)}...): ${stdout.split("\n")[0]}`);
	}
	const marker = stdout.indexOf("=> ");
	if (marker === -1) {
		throw new Error(`eval: no result marker in output: ${stdout.slice(0, 200)}`);
	}
	return stdout.slice(marker + 3).trim();
}

// --- Test bookkeeping -----------------------------------------------------

const results = [];
async function check(name, fn) {
	try {
		await fn();
		results.push({ name, ok: true });
		process.stdout.write(`  \u2713 ${name}\n`);
	} catch (error) {
		results.push({ name, ok: false, error });
		process.stdout.write(`  \u2717 ${name}: ${error.message}\n`);
	}
}

function fail(message) {
	throw new Error(message);
}

function assertEqual(actual, expected, message) {
	if (actual !== expected) {
		fail(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
	}
}

function closeModalAndSettings() {
	evalJs(
		`(function(){ var bg=document.querySelector('.modal-bg'); if(bg){ bg.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true})); bg.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})); } app.setting.close(); return 'closed'; })()`,
	);
}

async function displaySettingsTab() {
	for (let i = 0; i < 12; i++) {
		evalJs(`app.setting.open(); app.setting.openTabById('${PLUGIN_ID}'); 'ok'`);
		await sleep(250);
		const active = evalJs(
			`(function(){ var t=app.setting.activeTab; return t && t.id==='${PLUGIN_ID}' ? 'yes' : 'no'; })()`,
		);
		if (active === "yes") {
			evalJs(`app.setting.activeTab.display(); 'displayed'`);
			return;
		}
	}
	fail("settings tab did not become active");
}

// --- Backup / restore -----------------------------------------------------

async function takeBackup() {
	await rm(backupDir, { recursive: true, force: true });
	// cp without a pre-existing dest copies the *contents* of the plugin dir
	// directly into backupDir (flat), which restoreBackup() iterates.
	await cp(vaultPluginDir, backupDir, { recursive: true });
	backupTaken = true;
}

async function restoreBackup() {
	if (!backupTaken) return;
	// Restore in-place (writeFile truncates the existing inode), preserving any
	// hardlinks the developer has set up between build/ and the vault plugin dir.
	const entries = await readdir(backupDir);
	for (const name of entries) {
		const src = path.join(backupDir, name);
		const dst = path.join(vaultPluginDir, name);
		const srcStat = await stat(src);
		if (srcStat.isDirectory()) continue;
		await writeFile(dst, await readFile(src));
	}
}

function preflight() {
	const probe = cli("--help");
	if (probe.code !== 0 && !probe.stdout.includes("Usage: Obsidian CLI")) {
		fail(
			"Obsidian CLI unavailable: could not run `/usr/local/bin/obsidian --help`. " +
				"Is Obsidian installed and running? Install the Obsidian CLI and ensure the app is open before running test:e2e.",
		);
	}
}

async function resolveVault() {
	const { stdout } = vaultCli("vault", "info=path");
	assertNoError(stdout, "resolve vault path");
	const vaultPath = stdout.trim();
	if (!vaultPath) fail("could not resolve vault path for \"Obsidian Sandbox\"");
	const s = await stat(vaultPath);
	if (!s.isDirectory()) fail(`vault path is not a directory: ${vaultPath}`);
	// Triple-check the resolved vault is exactly the approved sandbox.
	if (path.basename(vaultPath) !== VAULT_NAME) {
		fail(`refusing to touch unexpected vault: ${vaultPath}`);
	}
	return vaultPath;
}

async function buildBeta() {
	const result = spawnSync("npm", ["run", "build:beta"], {
		cwd: repoRoot,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});
	if (result.status !== 0) {
		fail(`build:beta failed:\n${result.stdout}\n${result.stderr}`);
	}
	for (const file of ["main.js", "manifest.json", "styles.css"]) {
		try {
			await stat(path.join(buildDir, file));
		} catch {
			fail(`build:beta did not produce build/${file}`);
		}
	}
}

async function installBuildIntoSandbox() {
	for (const file of ["main.js", "manifest.json", "styles.css"]) {
		// read-then-write (not cp) so this is safe even when the two paths are the
		// same file via a hardlink.
		const contents = await readFile(path.join(buildDir, file));
		await writeFile(path.join(vaultPluginDir, file), contents);
	}
}

async function ensureEnabled() {
	const { stdout } = vaultCli("plugins:enabled", "filter=community", "versions");
	if (new RegExp(`^${PLUGIN_ID}\\t`, "m").test(stdout)) return;
	vaultCli("plugin:enable", `id=${PLUGIN_ID}`, "filter=community");
	await sleep(500);
}

async function reloadAndWaitLoaded() {
	const reload = vaultCli("plugin:reload", `id=${PLUGIN_ID}`);
	assertNoError(reload.stdout, "plugin reload");
	if (!reload.stdout.includes("Reloaded")) {
		fail(`plugin reload did not report success: ${reload.stdout}`);
	}
	for (let i = 0; i < 40; i++) {
		const state = evalJs(
			`(function(){ var p = app.plugins.getPlugin('${PLUGIN_ID}'); return p ? 'loaded' : 'null'; })()`,
		);
		if (state === "loaded") return;
		await sleep(250);
	}
	fail(`plugin did not become loaded after reload`);
}

async function main() {
	preflight();

	console.log("\u2500\u2500\u2500 BRAT e2e (Obsidian CLI) \u2500\u2500\u2500");
	console.log(`vault: ${VAULT_NAME}`);

	// Resolve + verify the sandbox vault path before doing anything else.
	const vaultRoot = await resolveVault();
	const pluginDirLink = path.join(vaultRoot, ".obsidian", "plugins", PLUGIN_ID);
	const pluginDirStat = await stat(pluginDirLink).catch(() => null);
	if (!pluginDirStat?.isDirectory()) {
		fail(`sandbox plugin dir not found: ${pluginDirLink}`);
	}
	// The developer's sandbox symlinks this dir to the repo's build/ directory.
	// Operate on the real path so backup/restore copies actual file contents
	// rather than re-creating the symlink.
	vaultPluginDir = await realpath(pluginDirLink);
	console.log(`plugin dir: ${pluginDirLink} -> ${vaultPluginDir}`);

	// Network opt-in (before any assertions; skipped by default).
	if (NETWORK_OPT_IN) {
		console.log("network test: enabled (--network)");
	} else {
		console.log("network test: skipped (pass --network to also exercise a GitHub fetch)");
	}

	await takeBackup();
	console.log("backed up sandbox plugin dir (data.json + main.js + manifest + styles)");

	try {
		await buildBeta();
		await installBuildIntoSandbox();
		await ensureEnabled();

		// Clear the dev console/error buffers before operations so we can assert a
		// clean slate afterwards.
		vaultCli("dev:debug", "on");
		vaultCli("dev:errors", "clear");
		vaultCli("dev:console", "clear");

		await reloadAndWaitLoaded();
		console.log("plugin reloaded with the fresh build");

		// 1. No errors after reload
		await check("plugin reloads with no errors", async () => {
			const { stdout } = vaultCli("dev:errors");
			if (stdout && stdout !== "No errors captured.") {
				fail(`dev:errors not clean: ${stdout.split("\n").slice(0, 5).join("\n")}`);
			}
		});

		// 2. Version matches build/manifest.json
		await check("loaded version matches manifest.json", async () => {
			const manifest = JSON.parse(
				await readFile(path.join(buildDir, "manifest.json"), "utf8"),
			);
			const loaded = evalJs(
				`app.plugins.getPlugin('${PLUGIN_ID}').manifest.version`,
			);
			assertEqual(loaded, manifest.version, "plugin version");
		});

		// 3. Expected command IDs exist
		await check("expected obsidian42-brat:* commands exist", async () => {
			const { stdout } = vaultCli("commands", `filter=${PLUGIN_ID}`);
			const names = stdout
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean);
			const expected = [
				"obsidian42-brat:AddBetaPlugin",
				"obsidian42-brat:checkForUpdatesAndUpdate",
				"obsidian42-brat:GrabBetaTheme",
				"obsidian42-brat:updateBetaThemes",
			];
			for (const id of expected) {
				if (!names.includes(id)) fail(`missing command id: ${id}`);
			}
			if (!names.every((n) => n.startsWith(`${PLUGIN_ID}:`))) {
				fail(`unexpected non-BRAT command in filtered output: ${stdout.split("\n")[0]}`);
			}
		});

		// 4. window.bratAPI exists (set ~500ms after onLayoutReady; poll briefly)
		await check("window.bratAPI exists", async () => {
			let type = "undefined";
			for (let i = 0; i < 12; i++) {
				type = evalJs("typeof window.bratAPI");
				if (type === "object") break;
				await sleep(250);
			}
			assertEqual(type, "object", "typeof window.bratAPI");
		});

		// 5. Settings tab renders. The tab is registered asynchronously after
		//    loadSettings() resolves, so retry open+activate until it sticks.
		await check("settings tab renders (brat-settings + heading + plugin items)", async () => {
			let active = false;
			for (let i = 0; i < 12; i++) {
				evalJs(
					`app.setting.open(); app.setting.openTabById('${PLUGIN_ID}'); 'ok'`,
				);
				await sleep(300);
				const isActive = evalJs(
					`(function(){ var t = app.setting.activeTab; return (t && t.id === '${PLUGIN_ID}') ? 'yes' : 'no'; })()`,
				);
				if (isActive === "yes") {
					active = true;
					break;
				}
			}
			if (!active) fail("settings tab did not become active after retries");
			// Obsidian 1.16 renders the tab lazily (and, when the settings modal is
			// popped out, into a transient element), so invoke display() directly to
			// exercise the exact SettingsTab.display() code path under test.
			const info = JSON.parse(
				evalJs(
					`(function(){ var t = app.setting.activeTab; t.display(); var c = t.containerEl; var pl = app.plugins.getPlugin('${PLUGIN_ID}').settings.pluginList; return JSON.stringify({id: t.id, hasBratClass: c.classList.contains('brat-settings'), hasHeading: (c.innerText||'').indexOf('Beta plugin list') >= 0, itemCount: c.querySelectorAll('.brat-plugin-item').length, pluginListLen: pl.length}); })()`,
				),
			);
			assertEqual(info.id, PLUGIN_ID, "active settings tab id");
			if (!info.hasBratClass) fail("settings container missing .brat-settings");
			if (!info.hasHeading) fail("settings heading 'Beta plugin list' not found");
			assertEqual(info.itemCount, info.pluginListLen, ".brat-plugin-item count");
		});
		evalJs(`app.setting.close(); 'closed'`);
		await sleep(300);

		// 6. A real toggle click persists and survives a plugin reload.
		await check("settings toggle click persists across plugin reload", async () => {
			let active = false;
			for (let i = 0; i < 12; i++) {
				evalJs(
					`app.setting.open(); app.setting.openTabById('${PLUGIN_ID}'); 'ok'`,
				);
				await sleep(300);
				const isActive = evalJs(
					`(function(){ var t = app.setting.activeTab; return (t && t.id === '${PLUGIN_ID}') ? 'yes' : 'no'; })()`,
				);
				if (isActive === "yes") {
					active = true;
					break;
				}
			}
			if (!active) fail("settings tab did not become active for toggle test");
			const before =
				evalJs(`app.plugins.getPlugin('${PLUGIN_ID}').settings.enableAfterInstall ? 'true' : 'false'`) ===
				"true";
			const toggle = JSON.parse(
				evalJs(
					`(function(){ var t=app.setting.activeTab; t.display(); var el=t.containerEl.querySelector('.setting-item .checkbox-container'); if(!el) return JSON.stringify({found:false}); return JSON.stringify({found:true,enabled:el.classList.contains('is-enabled')}); })()`,
				),
			);
			if (!toggle.found) fail("enableAfterInstall toggle not found");
			assertEqual(toggle.enabled, before, "toggle initial DOM state");
			evalJs(
				`(function(){ var el=app.setting.activeTab.containerEl.querySelector('.setting-item .checkbox-container'); el.click(); return el.classList.contains('is-enabled') ? 'true' : 'false'; })()`,
			);
			await sleep(500);

			const expected = !before;
			const data = JSON.parse(await readFile(path.join(vaultPluginDir, "data.json"), "utf8"));
			assertEqual(data.enableAfterInstall, expected, "data.json enableAfterInstall after toggle click");
			const inMemory = evalJs(
				`app.plugins.getPlugin('${PLUGIN_ID}').settings.enableAfterInstall ? 'true' : 'false'`,
			);
			assertEqual(inMemory === "true", expected, "in-memory enableAfterInstall after toggle click");

			evalJs(`app.setting.close(); 'closed'`);
			await reloadAndWaitLoaded();
			const reloaded = evalJs(
				`app.plugins.getPlugin('${PLUGIN_ID}').settings.enableAfterInstall ? 'true' : 'false'`,
			);
			assertEqual(reloaded === "true", expected, "enableAfterInstall after plugin reload");
		});
		evalJs(`app.setting.close(); 'closed'`);
		await sleep(300);

		// 7. AddBetaPlugin command opens the modal
		await check("AddBetaPlugin command opens the brat modal", async () => {
			const exec = vaultCli("command", `id=${PLUGIN_ID}:AddBetaPlugin`);
			assertNoError(exec.stdout, "AddBetaPlugin command");
			await sleep(500);
			const { stdout } = vaultCli(
				"dev:dom",
				"selector=.modal .brat-modal",
				"total",
			);
			if (stdout === "No elements found." || Number(stdout) < 1) {
				fail(`brat modal not found in DOM: ${stdout}`);
			}
		});
		// 8. An empty repository is rejected locally, without a GitHub request.
		await check("empty repository shows modal validation without network", async () => {
			const dispatched = evalJs(
				`(function(){ var form=document.querySelector('.modal .brat-modal'); if(!form) return 'no-modal'; var input=form.querySelector('.repository-setting input[type="text"]'); if(!input) return 'no-input'; input.value=''; input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new Event('change',{bubbles:true})); input.dispatchEvent(new FocusEvent('blur')); return 'blurred'; })()`,
			);
			assertEqual(dispatched, "blurred", "empty repository blur");
			await sleep(300);
			const validation = JSON.parse(
				evalJs(
					`(function(){ var form=document.querySelector('.modal .brat-modal'); var status=form && form.querySelector('.validation-status'); var button=form && form.querySelector('.modal-button-container button.mod-cta'); return JSON.stringify({text:status ? status.textContent : '',hasError:status ? status.classList.contains('validation-status-error') : false,addDisabled:button ? button.disabled : false}); })()`,
				),
			);
			if (!validation.text) fail("empty repository validation message not shown");
			if (!validation.hasError) fail("validation status missing .validation-status-error");
			if (!validation.addDisabled) fail("Add plugin button is enabled for an empty repository");
		});
		// 9. Malformed repository addresses are rejected by local input handling.
		//    Do not blur the input: blur intentionally starts the release lookup.
		await check("malformed repository addresses disable Add without network", async () => {
			for (const address of ["not a repo", "javascript:alert(1)/repo"]) {
				const validation = JSON.parse(
					evalJs(
						`(function(){ var form=document.querySelector('.modal .brat-modal'); if(!form) return JSON.stringify({found:false}); var input=form.querySelector('.repository-setting input[type="text"]'); input.value=${JSON.stringify(address)}; input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new Event('change',{bubbles:true})); var button=form.querySelector('.modal-button-container button.mod-cta'); return JSON.stringify({found:true,value:input.value,addDisabled:button.disabled}); })()`,
					),
				);
				if (!validation.found) fail("Add plugin modal not found");
				assertEqual(validation.value, address, "malformed repository input value");
				if (!validation.addDisabled) fail(`Add plugin button is enabled for ${address}`);
			}
		});

		// Close the modal by clicking its backdrop (dispatch through the DOM so the
		// keymap scope is released the way Obsidian itself does).
		closeModalAndSettings();
		await sleep(300);

		// 10. A plugin protocol URL pre-fills the real modal. Its deferred release
		//     lookup is deliberately suppressed so this check cannot use network.
		await check("protocol handler pre-fills plugin modal without network", async () => {
			try {
				const info = JSON.parse(
					evalJs(
						`(function(){ var originalSetTimeout=window.setTimeout; var suppressed=0; window.setTimeout=function(fn,delay){ if(delay===100){ suppressed++; return 0; } return originalSetTimeout.apply(window,arguments); }; try { var p=app.plugins.getPlugin('${PLUGIN_ID}'); p.obsidianProtocolHandler({action:'brat',plugin:'owner/repo'}); } finally { window.setTimeout=originalSetTimeout; } var modal=document.querySelector('.modal'); var form=modal && modal.querySelector('.brat-modal'); var input=form && form.querySelector('.repository-setting input[type="text"]'); var heading=modal && modal.querySelector('h4'); return JSON.stringify({found:!!form,value:input?input.value:'',heading:heading?heading.textContent:'',suppressed:suppressed}); })()`,
					),
				);
				if (!info.found) fail("plugin protocol URL did not open .brat-modal");
				assertEqual(info.value, "owner/repo", "protocol repository input");
				if (!info.heading.includes("owner/repo")) fail("protocol repository missing from modal heading");
				if (info.suppressed < 1) fail("deferred release lookup was not intercepted");
			} finally {
				closeModalAndSettings();
				await sleep(250);
			}
		});

		// 11. Theme protocol URLs pre-fill the theme modal and do not fetch on open.
		await check("protocol handler pre-fills theme modal without network", async () => {
			try {
				const info = JSON.parse(
					evalJs(
						`(function(){ var p=app.plugins.getPlugin('${PLUGIN_ID}'); p.obsidianProtocolHandler({action:'brat',theme:'owner/theme'}); var modal=document.querySelector('.modal'); var form=modal && modal.querySelector('.brat-modal'); var input=form && form.querySelector('input[type="text"]'); var heading=modal && modal.querySelector('h4'); return JSON.stringify({found:!!form,value:input?input.value:'',heading:heading?heading.textContent:''}); })()`,
					),
				);
				if (!info.found) fail("theme protocol URL did not open .brat-modal");
				assertEqual(info.value, "owner/theme", "protocol theme input");
				if (!info.heading) fail("theme modal heading not rendered");
			} finally {
				closeModalAndSettings();
				await sleep(250);
			}
		});

		// 12. obsidian://brat with no plugin/theme shows a Notice and does no fetch.
		await check("protocol handler rejects a missing repository without network", async () => {
			const invoked = evalJs(
				`(function(){ var message='Could not locate the repository from the URL.'; Array.from(document.querySelectorAll('.notice')).forEach(function(n){if((n.innerText||'').indexOf(message)>=0)n.remove();}); var p=app.plugins.getPlugin('${PLUGIN_ID}'); var notifications=p.settings.notificationsEnabled; p.settings.notificationsEnabled=true; try { p.obsidianProtocolHandler({action:'brat',plugin:'',theme:''}); } finally { p.settings.notificationsEnabled=notifications; } return 'invoked'; })()`,
			);
			assertEqual(invoked, "invoked", "protocol handler invocation");
			let result = { notice: false, modal: false };
			for (let i = 0; i < 12; i++) {
				result = JSON.parse(
					evalJs(
						`(function(){ var notices=Array.from(document.querySelectorAll('.notice')); return JSON.stringify({notice:notices.some(function(n){return (n.innerText||'').indexOf('Could not locate the repository from the URL.')>=0;}),modal:!!document.querySelector('.modal .brat-modal')}); })()`,
					),
				);
				if (result.notice) break;
				await sleep(250);
			}
			if (!result.notice) fail("missing-repository Notice not shown");
			if (result.modal) fail("missing-repository protocol URL unexpectedly opened a modal");
		});

		// 13. Seed disposable list entries, reload them from disk, and exercise the
		//     plugin filter. Startup updates are disabled for this seeded reload.
		await check("seeded plugin entries filter without network", async () => {
			evalJs(
				`(async function(){ var p=app.plugins.getPlugin('${PLUGIN_ID}'); p.settings.pluginList=p.settings.pluginList.filter(function(r){return r!=='brat-e2e/filter-target';}); p.settings.pluginList.unshift('brat-e2e/filter-target'); p.settings.pluginSubListFrozenVersion=p.settings.pluginSubListFrozenVersion.filter(function(v){return v.repo!=='brat-e2e/filter-target';}); p.settings.pluginSubListFrozenVersion.unshift({repo:'brat-e2e/filter-target',version:'latest',tokenName:'brat-e2e-missing-secret'}); p.settings.themesList=p.settings.themesList.filter(function(t){return t.repo!=='brat-e2e/theme-target';}); p.settings.themesList.unshift({repo:'brat-e2e/theme-target',lastUpdate:'e2e'}); p.settings.globalTokenName=''; p.settings.updateAtStartup=false; p.settings.updateThemesAtStartup=false; await p.saveSettings(); return 'seeded'; })()`,
			);
			await sleep(400);
			closeModalAndSettings();
			await reloadAndWaitLoaded();
			await displaySettingsTab();
			const filtered = JSON.parse(
				evalJs(
					`(function(){ var c=app.setting.activeTab.containerEl; var input=c.querySelector('input[type="search"]'); if(!input) return JSON.stringify({found:false}); function set(value){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));} function items(){return Array.from(c.querySelectorAll('.brat-plugin-item'));} set('no-match'); var all=items(); var noMatchHidden=all.filter(function(el){return el.hasAttribute('hidden');}).length; set('filter-target'); var matchVisible=items().filter(function(el){return !el.hasAttribute('hidden');}).length; set(''); var clearedVisible=items().filter(function(el){return !el.hasAttribute('hidden');}).length; return JSON.stringify({found:true,total:all.length,noMatchHidden:noMatchHidden,matchVisible:matchVisible,clearedVisible:clearedVisible}); })()`,
				),
			);
			if (!filtered.found || filtered.total < 1) fail("plugin filter or seeded item not found");
			assertEqual(filtered.noMatchHidden, filtered.total, "non-matching plugin items hidden");
			assertEqual(filtered.matchVisible, 1, "matching plugin items visible");
			assertEqual(filtered.clearedVisible, filtered.total, "cleared plugin filter visibility");
		});

		// 14. A configured secret name without a secret blocks updates locally.
		await check("missing secret warning disables update and token validation renders", async () => {
			await displaySettingsTab();
			const info = JSON.parse(
				evalJs(
					`(function(){ var c=app.setting.activeTab.containerEl; var item=Array.from(c.querySelectorAll('.brat-plugin-item')).find(function(el){return (el.innerText||'').indexOf('brat-e2e/filter-target')>=0;}); if(!item) return JSON.stringify({found:false}); var warning=item.querySelector('.mod-warning'); var sync=item.querySelector('.setting-item-control button'); var validate=Array.from(c.querySelectorAll('button')).some(function(b){return /validate/i.test(b.textContent||'');}); return JSON.stringify({found:true,warning:warning?warning.textContent:'',updateDisabled:sync?sync.disabled:null,validate:validate}); })()`,
				),
			);
			if (!info.found) fail("seeded plugin item not rendered");
			if (!info.warning.includes("brat-e2e-missing-secret")) fail("missing-secret warning not rendered");
			assertEqual(info.updateDisabled, true, "update button with missing secret");
			assertEqual(info.validate, true, "global token Validate button presence");
		});

		// 15. Plugin removal requires two clicks and persists both list changes.
		await check("plugin removal requires confirmation and persists", async () => {
			await displaySettingsTab();
			const first = JSON.parse(
				evalJs(
					`(function(){ var p=app.plugins.getPlugin('${PLUGIN_ID}'); var item=Array.from(app.setting.activeTab.containerEl.querySelectorAll('.brat-plugin-item')).find(function(el){return (el.innerText||'').indexOf('brat-e2e/filter-target')>=0;}); if(!item) return JSON.stringify({found:false}); var buttons=item.querySelectorAll('.setting-item-control button'); var remove=buttons[buttons.length-1]; remove.click(); return JSON.stringify({found:true,text:remove.textContent,stillTracked:p.settings.pluginList.indexOf('brat-e2e/filter-target')>=0}); })()`,
				),
			);
			if (!first.found) fail("seeded plugin remove button not found");
			if (!first.text) fail("first removal click did not request confirmation");
			assertEqual(first.stillTracked, true, "plugin remains after first removal click");
			const second = evalJs(
				`(function(){ var p=app.plugins.getPlugin('${PLUGIN_ID}'); var item=Array.from(app.setting.activeTab.containerEl.querySelectorAll('.brat-plugin-item')).find(function(el){return (el.innerText||'').indexOf('brat-e2e/filter-target')>=0;}); var buttons=item.querySelectorAll('.setting-item-control button'); buttons[buttons.length-1].click(); return p.settings.pluginList.indexOf('brat-e2e/filter-target')<0 && p.settings.pluginSubListFrozenVersion.every(function(v){return v.repo!=='brat-e2e/filter-target';}) ? 'removed' : 'tracked'; })()`,
			);
			assertEqual(second, "removed", "plugin lists after second removal click");
			await sleep(400);
			const data = JSON.parse(await readFile(path.join(vaultPluginDir, "data.json"), "utf8"));
			if (data.pluginList.includes("brat-e2e/filter-target")) fail("removed plugin persisted in pluginList");
			if (data.pluginSubListFrozenVersion.some((v) => v.repo === "brat-e2e/filter-target")) {
				fail("removed plugin persisted in frozen version list");
			}
		});

		// 16. Theme filtering and two-step removal use the same local interactions.
		await check("theme filter and confirmed removal persist", async () => {
			await displaySettingsTab();
			const first = JSON.parse(
				evalJs(
					`(function(){ var p=app.plugins.getPlugin('${PLUGIN_ID}'); var c=app.setting.activeTab.containerEl; var inputs=c.querySelectorAll('input[type="search"]'); var input=inputs[1]; if(!input) return JSON.stringify({found:false}); function set(value){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));} set('no-match'); var all=Array.from(c.querySelectorAll('.brat-theme-item')); var hidden=all.filter(function(el){return el.hasAttribute('hidden');}).length; set(''); var visible=all.filter(function(el){return !el.hasAttribute('hidden');}).length; var item=all.find(function(el){return (el.innerText||'').indexOf('brat-e2e/theme-target')>=0;}); if(!item) return JSON.stringify({found:false}); var buttons=item.querySelectorAll('.setting-item-control button'); var remove=buttons[buttons.length-1]; remove.click(); return JSON.stringify({found:true,total:all.length,hidden:hidden,visible:visible,text:remove.textContent,stillTracked:p.settings.themesList.some(function(t){return t.repo==='brat-e2e/theme-target';})}); })()`,
				),
			);
			if (!first.found || first.total < 1) fail("theme filter or seeded item not found");
			assertEqual(first.hidden, first.total, "non-matching theme items hidden");
			assertEqual(first.visible, first.total, "cleared theme filter visibility");
			if (!first.text) fail("first theme removal click did not request confirmation");
			assertEqual(first.stillTracked, true, "theme remains after first removal click");
			const second = evalJs(
				`(function(){ var p=app.plugins.getPlugin('${PLUGIN_ID}'); var item=Array.from(app.setting.activeTab.containerEl.querySelectorAll('.brat-theme-item')).find(function(el){return (el.innerText||'').indexOf('brat-e2e/theme-target')>=0;}); var buttons=item.querySelectorAll('.setting-item-control button'); buttons[buttons.length-1].click(); return p.settings.themesList.some(function(t){return t.repo==='brat-e2e/theme-target';}) ? 'tracked' : 'removed'; })()`,
			);
			assertEqual(second, "removed", "theme list after second removal click");
			await sleep(400);
			const data = JSON.parse(await readFile(path.join(vaultPluginDir, "data.json"), "utf8"));
			if (data.themesList.some((t) => t.repo === "brat-e2e/theme-target")) fail("removed theme persisted");
		});
		closeModalAndSettings();

		// 17. Settings persist to data.json (backed up + restored in finally)
		await check("settings change persists to data.json", async () => {
			const before =
				evalJs(
					`app.plugins.getPlugin('${PLUGIN_ID}').settings.enableAfterInstall ? 'true' : 'false'`,
				) === "true";
			const next = before ? "false" : "true";
			evalJs(
				`(async function(){ var p = app.plugins.getPlugin('${PLUGIN_ID}'); p.settings.enableAfterInstall = ${next}; await p.saveSettings(); return 'saved'; })()`,
			);
			await sleep(500);
			const data = JSON.parse(
				await readFile(path.join(vaultPluginDir, "data.json"), "utf8"),
			);
			assertEqual(
				data.enableAfterInstall === true,
				next === "true",
				"data.json enableAfterInstall",
			);
		});

		// 18. No unexpected error-level console output after all operations.
		// dev:debug is on, so the console buffer captures all levels. The fixture
		// repositories are fake and deliberately produce GitHub 404s; any other
		// error is a failure.
		await check("no unexpected error-level console output", async () => {
			const errorOutput = vaultCli("dev:console", "level=error").stdout;
			const errors = errorOutput
				.split("\n")
				.filter((line) => line.includes("[ERROR]"));
			const unexpectedErrors = errors.filter(
				(line) => !/GitHub request failed: .*"status":"404"/.test(line),
			);
			if (unexpectedErrors.length > 0) {
				fail(`unexpected console errors: ${unexpectedErrors.slice(0, 10).join("\n")}`);
			}
			if (errors.length > 0) {
				console.log(`  (allowed fixture 404 errors: ${errors.length})`);
			}
		});

		// 19. No BRAT warnings. Other plugins may log their own warnings.
		await check("no BRAT warnings in console", async () => {
			const warningOutput = vaultCli("dev:console", "level=warn").stdout;
			const warnings = warningOutput
				.split("\n")
				.filter((line) => line.includes("[WARN]"));
			const bratWarnings = warnings.filter((line) => /BRAT|obsidian42-brat/i.test(line));
			if (bratWarnings.length > 0) {
				fail(`BRAT console warnings: ${bratWarnings.slice(0, 10).join("\n")}`);
			}
			if (warnings.length > 0) {
				console.log(`  (non-BRAT warnings ignored: ${warnings.length})`);
			}
		});

		// Optional 19th check: network smoke test.
		if (NETWORK_OPT_IN) {
			await check("network: GitHub community-plugins.json is reachable", async () => {
				const res = await fetch(
					"https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugins.json",
				);
				if (!res.ok) fail(`GitHub fetch returned ${res.status}`);
			});
		}
	} finally {
		console.log("\nrestoring sandbox plugin dir...");
		try {
			await restoreBackup();
			console.log("restored original plugin files (in place)");
		} catch (error) {
			console.error(`RESTORE FAILED: ${error.message}`);
		}
		// Bring the running instance back in line with the restored files.
		vaultCli("plugin:reload", `id=${PLUGIN_ID}`);
		vaultCli("dev:errors", "clear");
		vaultCli("dev:debug", "off");
	}

	// Summary
	const failed = results.filter((r) => !r.ok);
	console.log(`\n${results.length} checks, ${results.length - failed.length} passed, ${failed.length} failed`);
	if (failed.length > 0) {
		for (const f of failed) {
			console.error(`  FAILED: ${f.name}`);
		}
		process.exitCode = 1;
	} else {
		console.log("all checks passed. sandbox restored to its original state.");
	}
}

main().catch((error) => {
	console.error(`\nFATAL: ${error.message}`);
	process.exitCode = 2;
	// Best-effort restore on a fatal failure (e.g. before try/finally began).
	restoreBackup()
		.then(() => {
			if (vaultPluginDir) vaultCli("plugin:reload", `id=${PLUGIN_ID}`);
		})
		.finally(() => process.exit(process.exitCode));
});
