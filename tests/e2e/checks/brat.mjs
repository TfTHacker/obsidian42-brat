import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * BRAT's e2e assertions, ported from the hand-written sandbox runner.
 *
 * Every check receives `ctx` from run-obsidian-cli.mjs. Nothing here knows the
 * vault name, the repository path, or how the plugin was built: the runner owns
 * that, and the vault it hands over is one it created.
 *
 * Checks that need data (a tracked plugin, a theme, a missing secret) seed it
 * themselves through the plugin's own settings API, then reload. The vault
 * starts empty, so a check that passes here proves the plugin works from zero.
 */
/** Retry open + activate, because the settings tab registers after load. */
async function activateSettings(ctx) {
	for (let i = 0; i < 12; i++) {
		ctx.evalJs(`app.setting.open(); app.setting.openTabById('${ctx.pluginId}'); 'ok'`);
		await ctx.sleep(300);
		const active = ctx.evalJs(`(function(){ var t = app.setting.activeTab; return (t && t.id === '${ctx.pluginId}') ? 'yes' : 'no'; })()`);
		if (active === "yes") {
			ctx.evalJs(`app.setting.activeTab.display(); 'displayed'`);
			return;
		}
	}
	ctx.fail("settings tab did not become active after 12 attempts");
}

function closePanels(ctx) {
	ctx.evalJs(
		`(function(){
			document.querySelectorAll('.modal .modal-close-button, .modal .mod-cancel, .modal-button-container .mod-cancel').forEach(function(button){ button.click(); });
			document.querySelectorAll('.modal-bg').forEach(function(bg){ bg.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true})); });
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
			try { app.setting.close(); } catch (e) {}
			return document.querySelectorAll('.modal').length;
		})()`,
	);
}

/** Modal state leaks between checks: a leftover modal makes the next one read
 * stale inputs. Each modal check starts from a clean screen or fails loudly. */
async function ensureNoModal(ctx) {
	for (let attempt = 0; attempt < 10; attempt++) {
		const open = Number(ctx.evalJs("document.querySelectorAll('.modal').length"));
		if (open === 0) return;
		closePanels(ctx);
		await ctx.sleep(250);
	}
	ctx.fail("a modal stayed open; the next check would read stale inputs");
}

async function reload(ctx) {
	const result = ctx.vaultCli("plugin:reload", `id=${ctx.pluginId}`);
	if (/Error:/.test(result.stdout)) ctx.fail(`plugin reload failed: ${result.stdout.split("\n")[0]}`);
	for (let i = 0; i < 40; i++) {
		const state = ctx.evalJs(`(function(){ var p = app.plugins.getPlugin('${ctx.pluginId}'); return p ? 'loaded' : 'null'; })()`);
		if (state === "loaded") return;
		await ctx.sleep(250);
	}
	ctx.fail("plugin did not become loaded after reload");
}

const settingsOf = (ctx) => `app.plugins.getPlugin('${ctx.pluginId}').settings`;

/** Open the Add-plugin modal from scratch and wait for it to render. */
async function openAddModal(ctx) {
	await ensureNoModal(ctx);
	ctx.vaultCli("command", `id=${ctx.pluginId}:AddBetaPlugin`);
	await ctx.poll(
		() => ctx.evalJs("document.querySelectorAll('.modal .brat-modal').length"),
		(value) => Number(value) >= 1,
		24,
	);
	if (Number(ctx.evalJs("document.querySelectorAll('.modal .brat-modal').length")) < 1) {
		ctx.fail("Add plugin modal did not open");
	}
}

export const checks = [
	{
		name: "expected obsidian42-brat:* commands exist",
		async run(ctx) {
			const { stdout } = ctx.vaultCli("commands", `filter=${ctx.pluginId}`);
			const names = stdout
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean);
			const expected = [
				`${ctx.pluginId}:AddBetaPlugin`,
				`${ctx.pluginId}:checkForUpdatesAndUpdate`,
				`${ctx.pluginId}:GrabBetaTheme`,
				`${ctx.pluginId}:updateBetaThemes`,
			];
			for (const id of expected) {
				if (!names.includes(id)) ctx.fail(`missing command id: ${id}`);
			}
		},
	},
	{
		name: "window.bratAPI exists",
		async run(ctx) {
			let type = "undefined";
			for (let i = 0; i < 12; i++) {
				type = ctx.evalJs("typeof window.bratAPI");
				if (type === "object") break;
				await ctx.sleep(250);
			}
			ctx.assertEqual(type, "object", "typeof window.bratAPI");
		},
	},
	{
		name: "settings tab renders (brat-settings + heading + plugin items)",
		async run(ctx) {
			await activateSettings(ctx);
			const info = ctx.evalJson(
				`(function(){ var t = app.setting.activeTab; var c = t.containerEl; var pl = ${settingsOf(ctx)}.pluginList; return JSON.stringify({id: t.id, hasBratClass: c.classList.contains('brat-settings'), hasHeading: (c.innerText||'').indexOf('Beta plugins') >= 0, itemCount: c.querySelectorAll('.brat-plugin-item').length, pluginListLen: pl.length}); })()`,
			);
			ctx.assertEqual(info.id, ctx.pluginId, "active settings tab id");
			if (!info.hasBratClass) ctx.fail("settings container missing .brat-settings");
			if (!info.hasHeading) ctx.fail("settings heading 'Beta plugins' not found");
			ctx.assertEqual(info.itemCount, info.pluginListLen, ".brat-plugin-item count");
			closePanels(ctx);
			await ctx.sleep(250);
		},
	},
	{
		name: "declarative settings root shows the general toggles, the token group and the four pages",
		async run(ctx) {
			closePanels(ctx);
			await ctx.sleep(250);
			let info = null;
			for (let i = 0; i < 12; i++) {
				ctx.evalJs(`app.setting.open(); app.setting.openTabById('${ctx.pluginId}'); 'ok'`);
				await ctx.sleep(300);
				const active = ctx.evalJs(
					`(function(){ var t = app.setting.activeTab; return (t && t.id === '${ctx.pluginId}') ? 'yes' : 'no'; })()`,
				);
				if (active !== "yes") continue;
				ctx.evalJs(`(function(){ var t = app.setting.activeTab; if (typeof t.update === 'function') t.update(); return 'ok'; })()`);
				await ctx.sleep(250);
				info = ctx.evalJson(
					`(function(){
						var c = app.setting.activeTab.containerEl;
						return JSON.stringify({
							toggles: c.querySelectorAll('.setting-item.mod-toggle').length,
							headings: Array.from(c.querySelectorAll('.setting-item-heading')).map(function(el){ return (el.innerText || '').trim(); }),
							navigable: Array.from(c.querySelectorAll('.mod-navigable')).map(function(el){ var n = el.querySelector('.setting-item-name'); return ((n || el).innerText || '').trim(); }),
							values: Array.from(c.querySelectorAll('.mod-navigable .setting-item-value')).map(function(el){ return (el.innerText || '').trim(); }),
							pluginRows: c.querySelectorAll('.brat-plugin-item').length
						});
					})()`,
				);
				if (info && info.navigable.length === 4) break;
			}
			if (!info || info.navigable.length !== 4) ctx.fail(`declarative root did not render its pages: ${JSON.stringify(info)}`);
			ctx.assertEqual(info.toggles, 8, "general toggles on the root page");
			if (info.headings.indexOf("GitHub Personal Access Token") < 0)
				ctx.fail(`token group heading missing: ${JSON.stringify(info.headings)}`);
			ctx.assertEqual(info.navigable.join("|"), "Beta plugins|Beta themes|CSS snippet list|Monitoring", "page entries on the root");
			if (!info.values.slice(0, 3).every((value) => /^\d+$/.test(value)))
				ctx.fail(`page entries must show their count: ${JSON.stringify(info.values)}`);
			ctx.assertEqual(info.pluginRows, 0, "the plugin list must not be on the root page");
			closePanels(ctx);
			await ctx.sleep(250);
		},
	},
	{
		name: "settings toggle click persists across plugin reload",
		async run(ctx) {
			await activateSettings(ctx);
			const before = ctx.evalJs(`${settingsOf(ctx)}.enableAfterInstall ? 'true' : 'false'`) === "true";
			const toggle = ctx.evalJson(
				`(function(){ var t=app.setting.activeTab; var el=t.containerEl.querySelector('.setting-item .checkbox-container'); if(!el) return JSON.stringify({found:false}); return JSON.stringify({found:true,enabled:el.classList.contains('is-enabled')}); })()`,
			);
			if (!toggle.found) ctx.fail("enableAfterInstall toggle not found");
			ctx.assertEqual(toggle.enabled, before, "toggle initial DOM state");
			ctx.evalJs(
				`(function(){ var el=app.setting.activeTab.containerEl.querySelector('.setting-item .checkbox-container'); el.click(); return el.classList.contains('is-enabled') ? 'true' : 'false'; })()`,
			);
			await ctx.sleep(500);
			const expected = !before;
			const data = JSON.parse(await ctx.readPluginFile("data.json"));
			ctx.assertEqual(data.enableAfterInstall, expected, "data.json enableAfterInstall after toggle click");
			closePanels(ctx);
			await reload(ctx);
			const reloaded = ctx.evalJs(`${settingsOf(ctx)}.enableAfterInstall ? 'true' : 'false'`) === "true";
			ctx.assertEqual(reloaded, expected, "enableAfterInstall after plugin reload");
		},
	},
	{
		name: "AddBetaPlugin command opens the brat modal",
		async run(ctx) {
			const exec = ctx.vaultCli("command", `id=${ctx.pluginId}:AddBetaPlugin`);
			if (/Error:/.test(exec.stdout)) ctx.fail(`AddBetaPlugin command failed: ${exec.stdout.split("\n")[0]}`);
			await ctx.sleep(500);
			const { stdout } = ctx.vaultCli("dev:dom", "selector=.modal .brat-modal", "total");
			if (stdout === "No elements found." || Number(stdout) < 1) {
				ctx.fail(`brat modal not found in DOM: ${stdout}`);
			}
		},
	},
	{
		name: "empty repository shows modal validation without network",
		async run(ctx) {
			await openAddModal(ctx);
			const dispatched = ctx.evalJs(
				`(function(){ var form=document.querySelector('.modal .brat-modal'); if(!form) return 'no-modal'; var input=form.querySelector('.repository-setting input[type="text"]'); if(!input) return 'no-input'; input.value=''; input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new Event('change',{bubbles:true})); input.dispatchEvent(new FocusEvent('blur')); return 'blurred'; })()`,
			);
			ctx.assertEqual(dispatched, "blurred", "empty repository blur");
			await ctx.sleep(300);
			const validation = ctx.evalJson(
				`(function(){ var form=document.querySelector('.modal .brat-modal'); var status=form && form.querySelector('.validation-status'); var button=form && form.querySelector('.modal-button-container button.mod-cta'); return JSON.stringify({text:status ? status.textContent : '',hasError:status ? status.classList.contains('validation-status-error') : false,addDisabled:button ? button.disabled : false}); })()`,
			);
			if (!validation.text) ctx.fail("empty repository validation message not shown");
			if (!validation.hasError) ctx.fail("validation status missing .validation-status-error");
			if (!validation.addDisabled) ctx.fail("Add plugin button is enabled for an empty repository");
		},
	},
	{
		name: "malformed repository addresses disable Add without network",
		async run(ctx) {
			await openAddModal(ctx);
			for (const address of ["not a repo", "javascript:alert(1)/repo"]) {
				const validation = ctx.evalJson(
					`(function(){ var form=document.querySelector('.modal .brat-modal'); if(!form) return JSON.stringify({found:false}); var input=form.querySelector('.repository-setting input[type="text"]'); input.value=${JSON.stringify(address)}; input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new Event('change',{bubbles:true})); var button=form.querySelector('.modal-button-container button.mod-cta'); return JSON.stringify({found:true,value:input.value,addDisabled:button.disabled}); })()`,
				);
				if (!validation.found) ctx.fail("Add plugin modal not found");
				ctx.assertEqual(validation.value, address, "malformed repository input value");
				if (!validation.addDisabled) ctx.fail(`Add plugin button is enabled for ${address}`);
			}
			closePanels(ctx);
			await ctx.sleep(250);
		},
	},
	{
		name: "protocol handler pre-fills plugin modal without network",
		async run(ctx) {
			await ensureNoModal(ctx);
			try {
				const info = ctx.evalJson(
					`(function(){ var originalSetTimeout=window.setTimeout; var suppressed=0; window.setTimeout=function(fn,delay){ if(delay===100){ suppressed++; return 0; } return originalSetTimeout.apply(window,arguments); }; try { var p=app.plugins.getPlugin('${ctx.pluginId}'); p.obsidianProtocolHandler({action:'brat',plugin:'owner/repo'}); } finally { window.setTimeout=originalSetTimeout; } var modal=document.querySelector('.modal'); var form=modal && modal.querySelector('.brat-modal'); var input=form && form.querySelector('.repository-setting input[type="text"]'); var heading=modal && modal.querySelector('h4'); return JSON.stringify({found:!!form,value:input?input.value:'',heading:heading?heading.textContent:'',suppressed:suppressed}); })()`,
				);
				if (!info.found) ctx.fail("plugin protocol URL did not open .brat-modal");
				ctx.assertEqual(info.value, "owner/repo", "protocol repository input");
				if (!info.heading.includes("owner/repo")) ctx.fail("protocol repository missing from modal heading");
				if (info.suppressed < 1) ctx.fail("deferred release lookup was not intercepted");
			} finally {
				closePanels(ctx);
				await ctx.sleep(250);
			}
		},
	},
	{
		name: "protocol handler pre-fills theme modal without network",
		async run(ctx) {
			await ensureNoModal(ctx);
			try {
				const info = ctx.evalJson(
					`(function(){ var p=app.plugins.getPlugin('${ctx.pluginId}'); p.obsidianProtocolHandler({action:'brat',theme:'owner/theme'}); var modal=document.querySelector('.modal'); var form=modal && modal.querySelector('.brat-modal'); var input=form && form.querySelector('input[type="text"]'); var heading=modal && modal.querySelector('h4'); return JSON.stringify({found:!!form,value:input?input.value:'',heading:heading?heading.textContent:''}); })()`,
				);
				if (!info.found) ctx.fail("theme protocol URL did not open .brat-modal");
				ctx.assertEqual(info.value, "owner/theme", "protocol theme input");
				if (!info.heading) ctx.fail("theme modal heading not rendered");
			} finally {
				closePanels(ctx);
				await ctx.sleep(250);
			}
		},
	},
	{
		name: "protocol handler rejects a missing repository without network",
		async run(ctx) {
			await ensureNoModal(ctx);
			ctx.evalJs(
				`(function(){ var message='Could not locate the repository from the URL.'; Array.from(document.querySelectorAll('.notice')).forEach(function(n){if((n.innerText||'').indexOf(message)>=0)n.remove();}); var p=app.plugins.getPlugin('${ctx.pluginId}'); var notifications=p.settings.notificationsEnabled; p.settings.notificationsEnabled=true; try { p.obsidianProtocolHandler({action:'brat',plugin:'',theme:''}); } finally { p.settings.notificationsEnabled=notifications; } return 'invoked'; })()`,
			);
			let result = { notice: false, modal: false };
			for (let i = 0; i < 12; i++) {
				result = ctx.evalJson(
					`(function(){ var notices=Array.from(document.querySelectorAll('.notice')); return JSON.stringify({notice:notices.some(function(n){return (n.innerText||'').indexOf('Could not locate the repository from the URL.')>=0;}),modal:!!document.querySelector('.modal .brat-modal')}); })()`,
				);
				if (result.notice) break;
				await ctx.sleep(250);
			}
			if (!result.notice) ctx.fail("missing-repository Notice not shown");
			if (result.modal) ctx.fail("missing-repository protocol URL unexpectedly opened a modal");
		},
	},
	{
		// Seeds the three entries the stateful checks need, through the plugin's
		// own settings API — no vault fixture, no hand-written data.json.
		name: "seeded plugin entries filter without network",
		async run(ctx) {
			ctx.evalJs(
				`(async function(){ var p=app.plugins.getPlugin('${ctx.pluginId}'); p.settings.pluginList=p.settings.pluginList.filter(function(r){return r!=='brat-e2e/filter-target';}); p.settings.pluginList.unshift('brat-e2e/filter-target'); p.settings.pluginSubListFrozenVersion=p.settings.pluginSubListFrozenVersion.filter(function(v){return v.repo!=='brat-e2e/filter-target';}); p.settings.pluginSubListFrozenVersion.unshift({repo:'brat-e2e/filter-target',version:'latest',tokenName:'brat-e2e-missing-secret'}); p.settings.themesList=p.settings.themesList.filter(function(t){return t.repo!=='brat-e2e/theme-target';}); p.settings.themesList.unshift({repo:'brat-e2e/theme-target',lastUpdate:'e2e'}); p.settings.globalTokenName=''; p.settings.updateAtStartup=false; p.settings.updateThemesAtStartup=false; await p.saveSettings(); return 'seeded'; })()`,
			);
			await ctx.sleep(400);
			closePanels(ctx);
			await reload(ctx);
			await activateSettings(ctx);
			const filtered = ctx.evalJson(
				`(function(){ var c=app.setting.activeTab.containerEl; var input=c.querySelector('input[type="search"]'); if(!input) return JSON.stringify({found:false}); function set(value){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));} function items(){return Array.from(c.querySelectorAll('.brat-plugin-item'));} set('no-match'); var all=items(); var noMatchHidden=all.filter(function(el){return el.hasAttribute('hidden');}).length; set('filter-target'); var matchVisible=items().filter(function(el){return !el.hasAttribute('hidden');}).length; set(''); var clearedVisible=items().filter(function(el){return !el.hasAttribute('hidden');}).length; return JSON.stringify({found:true,total:all.length,noMatchHidden:noMatchHidden,matchVisible:matchVisible,clearedVisible:clearedVisible}); })()`,
			);
			if (!filtered.found || filtered.total < 1) ctx.fail("plugin filter or seeded item not found");
			ctx.assertEqual(filtered.noMatchHidden, filtered.total, "non-matching plugin items hidden");
			ctx.assertEqual(filtered.matchVisible, 1, "matching plugin items visible");
			ctx.assertEqual(filtered.clearedVisible, filtered.total, "cleared plugin filter visibility");
		},
	},
	{
		name: "missing secret warning disables update and token validation renders",
		async run(ctx) {
			await activateSettings(ctx);
			const info = ctx.evalJson(
				`(function(){ var c=app.setting.activeTab.containerEl; var item=Array.from(c.querySelectorAll('.brat-plugin-item')).find(function(el){return (el.innerText||'').indexOf('brat-e2e/filter-target')>=0;}); if(!item) return JSON.stringify({found:false}); var warning=item.querySelector('.mod-warning'); var sync=item.querySelector('.setting-item-control button'); var validate=Array.from(c.querySelectorAll('button')).some(function(b){return /validate/i.test(b.textContent||'');}); return JSON.stringify({found:true,warning:warning?warning.textContent:'',updateDisabled:sync?sync.disabled:null,validate:validate}); })()`,
			);
			if (!info.found) ctx.fail("seeded plugin item not rendered");
			if (!info.warning.includes("brat-e2e-missing-secret")) ctx.fail("missing-secret warning not rendered");
			ctx.assertEqual(info.updateDisabled, true, "update button with missing secret");
			ctx.assertEqual(info.validate, true, "global token Validate button presence");
		},
	},
	{
		name: "plugin removal requires confirmation and persists",
		async run(ctx) {
			await activateSettings(ctx);
			const first = ctx.evalJson(
				`(function(){ var p=app.plugins.getPlugin('${ctx.pluginId}'); var item=Array.from(app.setting.activeTab.containerEl.querySelectorAll('.brat-plugin-item')).find(function(el){return (el.innerText||'').indexOf('brat-e2e/filter-target')>=0;}); if(!item) return JSON.stringify({found:false}); var buttons=item.querySelectorAll('.setting-item-control button'); var remove=buttons[buttons.length-1]; remove.click(); return JSON.stringify({found:true,text:remove.textContent,stillTracked:p.settings.pluginList.indexOf('brat-e2e/filter-target')>=0}); })()`,
			);
			if (!first.found) ctx.fail("seeded plugin remove button not found");
			if (!first.text) ctx.fail("first removal click did not request confirmation");
			ctx.assertEqual(first.stillTracked, true, "plugin remains after first removal click");
			const second = ctx.evalJs(
				`(function(){ var p=app.plugins.getPlugin('${ctx.pluginId}'); var item=Array.from(app.setting.activeTab.containerEl.querySelectorAll('.brat-plugin-item')).find(function(el){return (el.innerText||'').indexOf('brat-e2e/filter-target')>=0;}); var buttons=item.querySelectorAll('.setting-item-control button'); buttons[buttons.length-1].click(); return p.settings.pluginList.indexOf('brat-e2e/filter-target')<0 && p.settings.pluginSubListFrozenVersion.every(function(v){return v.repo!=='brat-e2e/filter-target';}) ? 'removed' : 'tracked'; })()`,
			);
			ctx.assertEqual(second, "removed", "plugin lists after second removal click");
			await ctx.sleep(400);
			const data = JSON.parse(await ctx.readPluginFile("data.json"));
			if (data.pluginList.includes("brat-e2e/filter-target")) ctx.fail("removed plugin persisted in pluginList");
			if (data.pluginSubListFrozenVersion.some((v) => v.repo === "brat-e2e/filter-target")) {
				ctx.fail("removed plugin persisted in frozen version list");
			}
		},
	},
	{
		name: "theme rows show the installed version from Obsidian",
		async run(ctx) {
			const vaultRoot = path.resolve(ctx.vaultPluginDir, "..", "..", "..");
			const themeDir = path.join(vaultRoot, ".obsidian", "themes", "Brat E2E Theme");
			const repo = "brat-e2e/installed-theme";
			try {
				await mkdir(themeDir, { recursive: true });
				await writeFile(path.join(themeDir, "theme.css"), "/* e2e theme */\n");
				await writeFile(path.join(themeDir, "manifest.json"), JSON.stringify({ name: "Brat E2E Theme", version: "1.2.3" }, null, 2));
				ctx.evalJs(
					`(async function(){ var p=app.plugins.getPlugin('${ctx.pluginId}'); await app.customCss.readThemes(); p.settings.themesList=p.settings.themesList.filter(function(t){return t.repo!=='${repo}';}); p.settings.themesList.unshift({repo:'${repo}',lastUpdate:'e2e',themeName:'Brat E2E Theme'}); p.settings.updateThemesAtStartup=false; await p.saveSettings(); return 'seeded'; })()`,
				);
				await reload(ctx);
				await activateSettings(ctx);
				let info = null;
				for (let i = 0; i < 12; i++) {
					info = ctx.evalJson(
						`(function(){ var c=app.setting.activeTab.containerEl; var item=Array.from(c.querySelectorAll('.brat-theme-item')).find(function(el){return (el.innerText||'').indexOf('${repo}')>=0;}); return JSON.stringify({found:!!item,text:item?item.innerText:''}); })()`,
					);
					if (info.found) break;
					ctx.evalJs(
						`(function(){ var entries=Array.from(document.querySelectorAll('.mod-navigable')); var entry=entries.find(function(el){return (el.innerText||'').toLowerCase().indexOf('themes')>=0;}); if(!entry) return 'missing'; var target=entry.querySelector('.setting-item-name')||entry; target.click(); return 'clicked'; })()`,
					);
					await ctx.sleep(250);
				}
				if (!info || !info.found) ctx.fail("seeded theme row not found");
				if (!info.text.includes("Installed: 1.2.3")) ctx.fail(`theme installed version missing: ${info.text}`);
			} finally {
				ctx.evalJs(
					`(async function(){ var p=app.plugins.getPlugin('${ctx.pluginId}'); p.settings.themesList=p.settings.themesList.filter(function(t){return t.repo!=='${repo}';}); await p.saveSettings(); return 'cleaned'; })()`,
				);
				await rm(themeDir, { recursive: true, force: true });
			}
		},
	},
	{
		name: "theme filter and confirmed removal persist",
		async run(ctx) {
			await activateSettings(ctx);
			const first = ctx.evalJson(
				`(function(){ var p=app.plugins.getPlugin('${ctx.pluginId}'); var c=app.setting.activeTab.containerEl; var inputs=c.querySelectorAll('input[type="search"]'); var input=inputs[1]; if(!input) return JSON.stringify({found:false}); function set(value){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));} set('no-match'); var all=Array.from(c.querySelectorAll('.brat-theme-item')); var hidden=all.filter(function(el){return el.hasAttribute('hidden');}).length; set(''); var visible=all.filter(function(el){return !el.hasAttribute('hidden');}).length; var item=all.find(function(el){return (el.innerText||'').indexOf('brat-e2e/theme-target')>=0;}); if(!item) return JSON.stringify({found:false}); var buttons=item.querySelectorAll('.setting-item-control button'); var remove=buttons[buttons.length-1]; remove.click(); return JSON.stringify({found:true,total:all.length,hidden:hidden,visible:visible,text:remove.textContent,stillTracked:p.settings.themesList.some(function(t){return t.repo==='brat-e2e/theme-target';})}); })()`,
			);
			if (!first.found || first.total < 1) ctx.fail("theme filter or seeded item not found");
			ctx.assertEqual(first.hidden, first.total, "non-matching theme items hidden");
			ctx.assertEqual(first.visible, first.total, "cleared theme filter visibility");
			if (!first.text) ctx.fail("first theme removal click did not request confirmation");
			ctx.assertEqual(first.stillTracked, true, "theme remains after first removal click");
			const second = ctx.evalJs(
				`(function(){ var p=app.plugins.getPlugin('${ctx.pluginId}'); var item=Array.from(app.setting.activeTab.containerEl.querySelectorAll('.brat-theme-item')).find(function(el){return (el.innerText||'').indexOf('brat-e2e/theme-target')>=0;}); var buttons=item.querySelectorAll('.setting-item-control button'); buttons[buttons.length-1].click(); return p.settings.themesList.some(function(t){return t.repo==='brat-e2e/theme-target';}) ? 'tracked' : 'removed'; })()`,
			);
			ctx.assertEqual(second, "removed", "theme list after second removal click");
			await ctx.sleep(400);
			const data = JSON.parse(await ctx.readPluginFile("data.json"));
			if (data.themesList.some((t) => t.repo === "brat-e2e/theme-target")) ctx.fail("removed theme persisted");
			closePanels(ctx);
		},
	},
	{
		name: "settings change persists to data.json",
		async run(ctx) {
			const before = ctx.evalJs(`${settingsOf(ctx)}.enableAfterInstall ? 'true' : 'false'`) === "true";
			const next = before ? "false" : "true";
			ctx.evalJs(
				`(async function(){ var p = app.plugins.getPlugin('${ctx.pluginId}'); p.settings.enableAfterInstall = ${next}; await p.saveSettings(); return 'saved'; })()`,
			);
			await ctx.sleep(500);
			const data = JSON.parse(await ctx.readPluginFile("data.json"));
			ctx.assertEqual(data.enableAfterInstall === true, next === "true", "data.json enableAfterInstall");
		},
	},
	{
		name: "no BRAT warnings in console",
		async run(ctx) {
			if (!ctx.consoleCapture) ctx.skip("dev:console cannot capture in this Obsidian build");
			const allow = (ctx.config.e2e.allowConsoleWarnings || []).map((pattern) => new RegExp(pattern));
			const warnings = ctx
				.consoleEntries("warn")
				.filter((entry) => /BRAT|obsidian42-brat/i.test(entry.message))
				.filter((entry) => !allow.some((re) => re.test(entry.message)));
			if (warnings.length > 0) {
				ctx.fail(
					`BRAT console warnings:\n  ` +
						warnings
							.slice(0, 10)
							.map((entry) => `[${entry.level}] ${entry.message}`)
							.join("\n  "),
				);
			}
		},
	},
];
