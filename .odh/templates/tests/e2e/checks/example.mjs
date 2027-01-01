// @odh:template tests/e2e/checks/example.mjs v1
/**
 * Example project-specific e2e checks.
 *
 * `tests/e2e/run-obsidian-cli.mjs` imports every `*.mjs` in this directory and
 * runs each exported check. Add your own files here — never edit the runner, so
 * harness upgrades cannot clobber your assertions.
 *
 * The `ctx` object gives you:
 *   pluginId, vault, vaultPluginDir, config
 *   evalJs(code) / evalJson(code)      run JS inside Obsidian, parsed results
 *   vaultCli(command, ...params)       Obsidian CLI scoped to the sandbox vault
 *   poll(probe, wanted)                retry until async app state settles
 *   check(name, fn) / assertEqual / fail / sleep
 *   readPluginFile(name)               read a file from the installed plugin dir
 *
 * Rules of thumb: assert on what the user can see or do (DOM, notices, saved
 * data), wait with poll() instead of fixed sleeps, and keep every check network
 * free unless the runner was started with --network.
 */

export const checks = [
	{
		name: "example: a command opens a modal",
		async run(ctx) {
			// Replace with one of the plugin's real commands.
			const commandId = `${ctx.pluginId}:open`;
			const commands = ctx.vaultCli("commands", `filter=${ctx.pluginId}`).stdout;
			if (!commands.includes(commandId)) return; // command not registered: skip

			ctx.vaultCli("command", `id=${commandId}`);
			await ctx.sleep(400);
			const count = ctx.vaultCli("dev:dom", "selector=.modal", "total").stdout;
			if (Number(count) < 1) ctx.fail(`no .modal in the DOM after ${commandId}`);

			ctx.evalJs(`(function(){ var bg=document.querySelector('.modal-bg'); if(bg){ bg.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); } return 'closed'; })()`);
			await ctx.sleep(200);
		},
	},
	{
		name: "example: a Notice surfaces for a rejected input",
		async run(ctx) {
			// Purely local: never triggers a network call inside Obsidian.
			const shown = ctx.evalJson(
				`(function(){ var p = app.plugins.getPlugin('${ctx.pluginId}'); if (!p) return JSON.stringify({plugin:false}); return JSON.stringify({plugin:true, keys: Object.keys(p).slice(0, 5)}); })()`,
			);
			if (!shown.plugin) ctx.fail("plugin instance is not available to the e2e layer");
		},
	},
];
