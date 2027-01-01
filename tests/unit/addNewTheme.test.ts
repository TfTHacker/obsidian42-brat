import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { __buttonComponents, __resetSettingComponents } from "obsidian";
import type BratPlugin from "../../src/main";
import AddNewTheme from "../../src/ui/AddNewTheme";

/** Element stand-in: creating a child runs its callback with that child; every other member does nothing. */
function fakeElement(): Record<string, unknown> {
	const create = (...args: unknown[]) => {
		const child = fakeElement();
		for (const arg of args) if (typeof arg === "function") arg(child);
		return child;
	};
	const ignore = () => {};
	return {
		createEl: create,
		createDiv: create,
		createSpan: create,
		addClass: ignore,
		appendText: ignore,
		appendChild: ignore,
		setAttribute: ignore,
	};
}

afterEach(() => {
	__resetSettingComponents();
});

test("cancelling the theme dialog closes it without submitting its form", () => {
	const globals = globalThis as unknown as { window?: unknown };
	const originalWindow = globals.window;
	globals.window = { setTimeout: () => 0 };
	const dialog = new AddNewTheme({ app: {} } as unknown as BratPlugin);
	(dialog as unknown as { contentEl: unknown }).contentEl = fakeElement();
	let closed = 0;
	dialog.close = () => void closed++;
	try {
		dialog.onOpen();
	} finally {
		globals.window = originalWindow;
	}

	const cancel = __buttonComponents.find((button) => button.text === "Never mind");
	assert.ok(cancel?.onClick, "the dialog must have a cancel button");
	const click = new Event("click", { cancelable: true });
	cancel.onClick(click);

	assert.equal(closed, 1);
	assert.equal(click.defaultPrevented, true, "submitting the form reloads Obsidian on phones");
});
