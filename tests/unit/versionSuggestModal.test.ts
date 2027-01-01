import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { App } from "obsidian";
import { VersionSuggestModal } from "../../src/ui/VersionSuggestModal";

test("VersionSuggestModal shows all versions instead of the default 100", () => {
	const versions = Array.from({ length: 143 }, (_, index) => ({
		version: `2.${index}.0`,
		prerelease: false,
	}));
	const modal = new VersionSuggestModal({} as App, "owner/repo", versions, "", () => {});
	assert.equal(modal.limit, 143);
});
