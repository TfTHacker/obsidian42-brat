import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
	__makeResponse,
	__registerRequestUrlHandler,
	__resetRequestUrl,
	type RequestUrlResponse,
} from "obsidian";
import type BratPlugin from "../../src/main";
import AddNewPluginModal from "../../src/ui/AddNewPluginModal";
import type BetaPlugins from "../../src/features/BetaPlugins";

function makePlugin(): BratPlugin {
	return {
		app: { secretStorage: { getSecret: () => null } },
		settings: {
			debuggingMode: false,
			globalTokenName: "",
			selectLatestPluginVersionByDefault: false,
			enableAfterInstall: false,
		},
	} as unknown as BratPlugin;
}

function makeStatusEl(): { el: HTMLElement; calls: string[] } {
	const calls: string[] = [];
	const el = {
		setText(text: string) {
			calls.push(text);
		},
		addClass() {},
		removeClass() {},
	} as unknown as HTMLElement;
	return { el, calls };
}

function invokeUpdate(modal: AddNewPluginModal, statusEl: HTMLElement): Promise<void> {
	return (
		modal as unknown as {
			updateRepositoryVersionInfo(selectedVersion?: string, statusEl?: HTMLElement): Promise<void>;
		}
	).updateRepositoryVersionInfo("", statusEl);
}

test("AddNewPluginModal ignores release results when the address changed while loading", async () => {
	__resetRequestUrl();
	let resolveOld: ((response: RequestUrlResponse) => void) | undefined;
	__registerRequestUrlHandler(
		(url: string) => url.includes("/repos/owner/old/releases"),
		() =>
			new Promise<RequestUrlResponse>((resolve) => {
				resolveOld = resolve;
			}),
	);
	const modal = new AddNewPluginModal(makePlugin(), {} as BetaPlugins, false, false, "owner/old");
	const status = makeStatusEl();
	try {
		const update = invokeUpdate(modal, status.el);
		for (let i = 0; i < 20 && !resolveOld; i++) {
			await new Promise((resolve) => setImmediate(resolve));
		}
		assert.ok(resolveOld);
		modal.address = "owner/new";
		resolveOld(__makeResponse(200, [{ tag_name: "1.0.0", prerelease: false }]));
		await update;
		assert.equal(status.calls.length, 1);
		assert.notEqual(status.calls[0], "");
	} finally {
		__resetRequestUrl();
	}
});

test("AddNewPluginModal applies release results when the address is unchanged", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(url: string) => url.includes("/repos/owner/repo/releases"),
		() => __makeResponse(200, [{ tag_name: "1.0.0", prerelease: false }]),
	);
	const modal = new AddNewPluginModal(makePlugin(), {} as BetaPlugins, false, false, "owner/repo");
	const status = makeStatusEl();
	try {
		await invokeUpdate(modal, status.el);
		assert.equal(status.calls.length, 2);
		assert.equal(status.calls[1], "");
	} finally {
		__resetRequestUrl();
	}
});
