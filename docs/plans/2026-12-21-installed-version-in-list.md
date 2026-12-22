# Installed version in the BRAT list — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each tracked plugin row in BRAT settings shows the version installed in the vault next to the tracked version, and flags a row where the two disagree.

**Architecture:** One pure resolver turns the Obsidian plugin-manifest record and the stored plugin id into an installed-version value. One pure builder turns tracked entry, installed value and secret state into description lines. `SettingsTab` stops duplicating the description in three places and renders those lines in both the declarative renderer and the legacy `display()` view.

**Tech Stack:** TypeScript, Obsidian API (1.13.4 baseline, `@obsidian-typings`), `node:test` with the repo's `obsidian` mock, esbuild.

**Spec:** https://github.com/TfTHacker/obsidian42-brat/issues/257

## Global Constraints

- Mobile-safe: no Node.js or Electron APIs.
- Every new string exists in `src/i18n/locales/en.ts`, `de.ts`, `ja.ts`, `zh-cn.ts`; `LocaleStrings` is derived from `en.ts`, so a missing translation fails typecheck.
- Sentence case in UI copy. CSS classes only, no inline styles.
- Unit tests stub the network; an unstubbed `requestUrl` throws by design.
- Both settings views stay correct: `getSettingDefinitions()` (declarative) and `display()` (legacy). `tests/unit/settingsTab.test.ts` exercises both.
- Verification: `npm run test:unit`, `npm run typecheck`, `npm run build`, `npm run lint` (baseline is 10 findings, no new ones).
- No new dependencies. Conventional commits with GitHub emojis, no scope.

## Review Focus

1. A plugin tracked before #246 has no `pluginId` stored. The row must render `Installed: unknown` and must not throw.
2. A plugin in the list whose files are gone from disk: `manifests` has no entry, so the row reads `Installed: not found`.
3. Mismatch highlighting applies only when the tracked version is a concrete tag. A row tracking `latest` never carries a warning, because BRAT cannot know the remote head without a network call.
4. A row with a missing secret keeps its warning line and its disabled update button; the installed text must not displace either.
5. The legacy `display()` view and the declarative renderer produce identical description text. `tests/unit/settingsTab.test.ts` pins both.

---

### Task 1: Resolve the installed version

**Files:**
- Create: `src/ui/installedVersion.ts`
- Test: `tests/unit/installedVersion.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `InstalledVersion`, `installedPluginVersion(manifests: Record<string, PluginManifest>, pluginId: string | undefined): InstalledVersion`.

- [ ] **Step 1: Write the failing test**

```ts
import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { PluginManifest } from "obsidian";
import { installedPluginVersion } from "../../src/ui/installedVersion";

const manifest = (id: string, version: string): PluginManifest => ({ id, name: id, version, minAppVersion: "1.0.0" }) as PluginManifest;

test("returns the installed version when the id is recorded and the manifest exists", () => {
  assert.deepEqual(installedPluginVersion({ "example-plugin": manifest("example-plugin", "1.2.3") }, "example-plugin"), {
    state: "installed",
    version: "1.2.3",
  });
});

test("reports missing when the id is recorded but no manifest exists", () => {
  assert.deepEqual(installedPluginVersion({}, "example-plugin"), { state: "missing" });
});

test("reports unknown when BRAT never recorded an id", () => {
  assert.deepEqual(installedPluginVersion({ "example-plugin": manifest("example-plugin", "1.2.3") }, undefined), { state: "unknown" });
  assert.deepEqual(installedPluginVersion({}, ""), { state: "unknown" });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:unit 2>&1 | rg installedVersion -A4`
Expected: FAIL — cannot resolve `../../src/ui/installedVersion`.

- [ ] **Step 3: Implement `src/ui/installedVersion.ts`**

```ts
import type { PluginManifest } from "obsidian";

export type InstalledVersion =
	| { state: "installed"; version: string }
	| { state: "missing" }
	| { state: "unknown" };

export function installedPluginVersion(
	manifests: Record<string, PluginManifest>,
	pluginId: string | undefined,
): InstalledVersion {
	if (!pluginId) return { state: "unknown" };
	const manifest = manifests[pluginId];
	return manifest ? { state: "installed", version: manifest.version } : { state: "missing" };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:unit`
Expected: PASS, all tests green.

- [ ] **Step 5: Commit**

```bash
git add src/ui/installedVersion.ts tests/unit/installedVersion.test.ts
git commit -m "feat: :sparkles: resolve the installed version from the plugin manifests"
```

---

### Task 2: Description strings in all four locales

**Files:**
- Modify: `src/i18n/locales/en.ts`, `de.ts`, `ja.ts`, `zh-cn.ts` (inside `settings.betaPluginList`, beside `trackedVersion` at `en.ts:90`)

**Interfaces:**
- Produces, on `settings.betaPluginList` of `LocaleStrings`:
  - `installedVersion: (version: string) => string`
  - `installedMissing: string`
  - `installedUnknown: string`

- [ ] **Step 1: Add the English strings**

```ts
installedVersion: (version: string): string => `· Installed: ${version}`,
installedMissing: "· Installed: not found",
installedUnknown: "· Installed: unknown",
```

No leading space in the string: the builder in Task 3 trims each fragment and joins with one space.

- [ ] **Step 2: Add the other three locales**

`de.ts`: `· Installiert: ${version}`, `· Installiert: nicht gefunden`, `· Installiert: unbekannt`
`ja.ts`: `· インストール済み：${version}`, `· インストール済み：見つかりません`, `· インストール済み：不明`
`zh-cn.ts`: `· 已安装：${version}`, `· 已安装：未找到`, `· 已安装：未知`

- [ ] **Step 3: Verify the types accept the new keys**

Run: `npm run typecheck`
Expected: no errors. A locale missing a key fails here.

- [ ] **Step 4: Commit**

```bash
git add src/i18n/locales
git commit -m "feat: :sparkles: add installed-version strings in all locales"
```

---

### Task 3: Build the description lines once

**Files:**
- Create: `src/ui/trackedPluginDescription.ts`
- Test: `tests/unit/trackedPluginDescription.test.ts`

**Interfaces:**
- Consumes: `InstalledVersion`, `installedPluginVersion` from Task 1; locale keys from Task 2.
- Produces: `DescriptionLine`, `describeTrackedPlugin(trackedPlugin: PluginVersion | undefined, installed: InstalledVersion, secretName: string, secretMissing: boolean): DescriptionLine[]`.

```ts
export interface DescriptionLine {
	text: string;
	cls?: "mod-warning";
}
```

Line order: version line (tracked text + incompatible text + installed text), then the secret-missing line when `secretMissing` is true.

Rule for `cls: "mod-warning"`: only when `installed.state === "installed"`, `trackedPlugin?.version` exists and is not `"latest"`, and `trackedPlugin.version !== installed.version`.

- [ ] **Step 1: Write the failing test**

```ts
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { describeTrackedPlugin } from "../../src/ui/trackedPluginDescription";

const entry = (version: string) => ({ repo: "owner/example", version });

test("shows tracked and installed on one line for a latest-tracking plugin", () => {
  const lines = describeTrackedPlugin(entry("latest"), { state: "installed", version: "1.2.3" }, "", false);
  assert.deepEqual(lines, [{ text: "Tracked version: latest · Installed: 1.2.3" }]);
});

test("warns only when a frozen version differs from the installed one", () => {
  const same = describeTrackedPlugin(entry("1.2.0"), { state: "installed", version: "1.2.0" }, "", false);
  assert.equal(same[0].cls, undefined);
  const differs = describeTrackedPlugin(entry("1.2.0"), { state: "installed", version: "1.3.0" }, "", false);
  assert.equal(differs[0].cls, "mod-warning");
});

test("reports unknown and missing installed versions", () => {
  assert.match(describeTrackedPlugin(entry("latest"), { state: "unknown" }, "", false)[0].text, /Installed: unknown$/);
  assert.match(describeTrackedPlugin(entry("latest"), { state: "missing" }, "", false)[0].text, /Installed: not found$/);
});

test("keeps the secret warning as a second line", () => {
  const lines = describeTrackedPlugin(entry("latest"), { state: "installed", version: "1.2.3" }, "brat-missing", true);
  assert.equal(lines.length, 2);
  assert.equal(lines[1].cls, "mod-warning");
});
```

`describeTrackedPlugin` reads translations through `getTranslations().settings.betaPluginList` and composes the version line from trimmed fragments joined with one space: the frozen-aware `trackedVersion(version, version !== "latest")` text, the `incompatible` text when `trackedPlugin?.isIncompatible`, then `installedVersion(version)` / `installedMissing` / `installedUnknown`. The pinned assertion above is the contract: `Tracked version: latest · Installed: 1.2.3`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:unit 2>&1 | rg trackedPluginDescription -A4`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/ui/trackedPluginDescription.ts`**

`describeTrackedPlugin` reads translations through `getTranslations()` and returns the lines described under Interfaces. No DOM, no plugin instance.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:unit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/trackedPluginDescription.ts tests/unit/trackedPluginDescription.test.ts
git commit -m "feat: :sparkles: describe tracked plugins with their installed version"
```

---

### Task 4: Use the builder in both settings views and refresh after an update

**Files:**
- Modify: `src/ui/SettingsTab.ts` — the inline block at `:264-277`, `createTrackedPluginDescriptionFragment` at `:670`, `createTrackedPluginDescriptionText` at `:692`, the update button at `:726-734`

**Interfaces:**
- Consumes: `installedPluginVersion` (Task 1), `describeTrackedPlugin` (Task 3).
- Produces: private `createTrackedPluginDescriptionFragment(trackedPlugin?: PluginVersion): DocumentFragment` and private `createTrackedPluginDescriptionText(trackedPlugin?: PluginVersion): string` that both delegate to `describeTrackedPlugin`.

- [ ] **Step 1: Write the failing test** (append to `tests/unit/settingsTab.test.ts`)

Give `makePlugin()` an `app.plugins.manifests` record and stub `betaPlugins.updatePlugin` so the refresh path is observable. `makePlugin()` at `tests/unit/settingsTab.test.ts:103` builds a fake `app`; add `plugins: { manifests: {} }` to it so every existing test keeps rendering rows without a stored plugin id (they resolve to `unknown`). Add:

```ts
test("tracked plugin rows show the installed version in both settings views", async () => {
  const plugin = makePlugin();
  plugin.settings.pluginList = ["owner/example"];
  plugin.settings.pluginSubListFrozenVersion = [{ repo: "owner/example", version: "latest", pluginId: "example-plugin" }];
  (plugin.app as unknown as { plugins: { manifests: Record<string, unknown> } }).plugins = {
    manifests: { "example-plugin": { id: "example-plugin", name: "Example", version: "1.2.3", minAppVersion: "1.0.0" } },
  };

  const tab = new BratSettingsTab(plugin.app, plugin);
  (tab as unknown as { containerEl: unknown }).containerEl = { empty: () => {}, addClass: () => {} };
  tab.display();
  const row = __settingComponents.find((setting) => String(setting.name).includes("owner/example"));
  assert.ok(row?.descText?.includes("Installed: 1.2.3"), "legacy view must show the installed version");
});
```

`__settingComponents` entries in `tests/mocks/obsidian.ts` record `setDesc` arguments; extend the mock's `Setting` minimally to keep the description text on `descText` (a string, or `fragment.textContent` for a DocumentFragment) instead of weakening this assertion.

Then a second test asserting the declarative item's `desc` contains `Installed: 1.2.3` for the same plugin, reading the list item from `definitionsFor(plugin)` the way the existing destructive-button test does.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit 2>&1 | rg "installed version" -A4`
Expected: FAIL — description lacks `Installed:`.

- [ ] **Step 3: Replace the three description builders and refresh on update**

In `SettingsTab.ts`:

```ts
private installedVersionFor(trackedPlugin?: PluginVersion): InstalledVersion {
	return installedPluginVersion(this.plugin.app.plugins.manifests, trackedPlugin?.pluginId);
}
```

Both `createTrackedPluginDescriptionFragment` and `createTrackedPluginDescriptionText` build their output from `describeTrackedPlugin(trackedPlugin, this.installedVersionFor(trackedPlugin), secretName, isSecretMissing)`; the fragment variant creates one `div` per line with `cls` when present. The legacy `display()` block at `:262-277` calls the fragment builder instead of repeating it.

In the update button's `onClick`, await the update and then call `this.update()` so the installed version reflects the result.

- [ ] **Step 4: Run the full gate**

Run: `npm run test:unit && npm run typecheck && npm run build && npm run lint`
Expected: tests green, typecheck and build clean, lint no new findings.

- [ ] **Step 5: Commit**

```bash
git add src/ui/SettingsTab.ts tests/unit/settingsTab.test.ts tests/mocks/obsidian.ts
git commit -m "feat: :sparkles: show the installed version in the tracked plugin list"
```

---

### Task 5: Theme rows (separable — drop this task if themes should wait for their own issue)

**Files:**
- Modify: `src/settings.ts` (`ThemeInforamtion` at `:4`, `addBetaThemeToList` at `:133`, `updateBetaThemeLastUpdateChecksum` at `:213`), `src/features/themes.ts` (calls at `:87` and `:92`), `src/ui/SettingsTab.ts` (`renderTrackedThemeSetting` at `:770`)
- Test: `tests/unit/trackedThemeVersion.test.ts`

**Interfaces:**
- Produces: `ThemeInforamtion.name?: string`; `addBetaThemeToList(plugin, repo, css, name?)` and `updateBetaThemeLastUpdateChecksum(plugin, repo, checksum, name?)`; theme rows read `this.plugin.app.customCss.themes[theme.name]?.version` and render `Installed: <version>` or `Installed: unknown`.

BRAT tracks no theme version — only the checksum of the last downloaded CSS — so theme rows show the installed version alone. `app.customCss.themes` is `Record<string, ThemeManifest>` and carries `version`, per the `@obsidian-typings` definitions the repo already references.

- [ ] **Step 1: Write the failing test**

```ts
test("theme rows show the installed theme version when the name is recorded", async () => {
  const plugin = makePlugin();
  plugin.settings.themesList = [{ repo: "owner/theme", lastUpdate: "checksum", name: "Example Theme" }];
  (plugin.app as unknown as { customCss: unknown }).customCss = {
    themes: { "Example Theme": { name: "Example Theme", version: "2.0.1", dir: "", author: "", minAppVersion: "1.0.0" } },
  };
  // render the theme list item and assert the description contains "Installed: 2.0.1"
});
```

- [ ] **Step 2: Run it and see it fail** (`npm run test:unit`).

- [ ] **Step 3: Implement**: optional `name` on `ThemeInforamtion`; pass `manifestInfo.name` at both call sites in `themes.ts`; set it in `addBetaThemeToList` (replace on change, keep when omitted — same pattern as `pluginId` in `addBetaPluginToList` at `src/settings.ts:76`); render the line in `renderTrackedThemeSetting` with `setting.setDesc(...)`.

- [ ] **Step 4: Run the full gate** (`npm run test:unit && npm run typecheck && npm run build && npm run lint`).

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts src/features/themes.ts src/ui/SettingsTab.ts tests/unit/trackedThemeVersion.test.ts
git commit -m "feat: :sparkles: show the installed version on tracked theme rows"
```
