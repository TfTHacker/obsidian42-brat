# Agent Guidelines for BRAT Development

## Development Philosophy

### Minimal Changes

- Make the smallest change necessary to achieve the goal
- Avoid refactoring existing working code unless explicitly requested
- Preserve existing patterns and conventions in the codebase
- Don't introduce new dependencies, frameworks, or paradigms unnecessarily

### Conservative Approach

- Prefer augmenting existing code over rewriting it
- Keep backward compatibility when possible
- Maintain existing file structure and organization
- Don't rename files, classes, or methods without good reason

### Conventional Commits

Use the Conventional Commits format for all commit messages (no scopes), with GitHub-style emojis:

```code
<type>: <emoji> <description>

[optional body]

[optional footer]
```

**Types:**

- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `refactor`: Code refactoring without feature changes
- `chore`: Maintenance tasks (deps, build, etc.)
- `test`: Test additions or modifications
- `style`: Code style/formatting changes

**Examples:**

```code
feat: :sparkles: migrate tokens to SecretStorage API
fix: :bug: handle rate limit errors gracefully
docs: :memo: update installation instructions
refactor: :recycle: extract token validation logic
```

### Commit suggestions

Commit suggestions should identify new features, fixes, and breaking changes according to Conventional Commits. Each suggestion must include:

- A Conventional Commits type and emoji (no scopes)
- A concise, imperative description of the change
- A short rationale or bullet list of notable changes
- A BREAKING CHANGE note when user-facing or API-breaking changes are present

When suggesting multiple commits, group changes by purpose (e.g. migration, UI, refactor) and keep each suggestion atomic.

**Examples:**

```code
feat: :sparkles: migrate tokens to SecretStorage API

- add migration to move legacy tokens into SecretStorage
- store secret names instead of token values
```

```code
fix: :bug: prevent modal form submission on button clicks

- set button type to "button" for non-submit actions
- avoid unintended form submit when clicking helpers
```

```code
refactor: :recycle: decouple TokenValidator from input components

- accept status element instead of TextComponent
- simplify validation interface for SecretComponent usage
```

If a change introduces a breaking API or behavior, add a footer:

```code
feat: :sparkles: store secret names instead of token values

BREAKING CHANGE: settings now store secret names (SecretStorage IDs) instead of raw token values.
```

## Obsidian Plugin Best Practices

### API Usage

#### Use Plugin Instance References

```typescript
// ✅ GOOD - Use this.app from plugin instance
export default class MyPlugin extends Plugin {
  onload() {
    const vault = this.app.vault;
  }
}

// ❌ BAD - Avoid global app reference
const vault = app.vault;
```

#### Prefer Vault API Over Adapter

```typescript
// ✅ GOOD - Vault API has caching and safety
const content = await this.app.vault.read(file);

// ❌ BAD - Adapter bypasses safety mechanisms
const content = await this.app.vault.adapter.read(file.path);
```

#### Use Workspace Helpers

```typescript
// ✅ GOOD - Use helper methods
const view = this.app.workspace.getActiveViewOfType(MarkdownView);

// ❌ BAD - Don't access activeLeaf directly
const view = this.app.workspace.activeLeaf.view;
```

### Resource Management

#### Clean Up Resources

```typescript
// ✅ GOOD - Register events for auto-cleanup
this.registerEvent(
  this.app.vault.on('create', this.onCreate)
);

// ❌ BAD - Manual event listeners may leak
this.app.vault.on('create', this.onCreate);
```

#### Don't Detach Leaves in onunload

```typescript
// ❌ BAD - Don't detach leaves on unload
onunload() {
  this.leaf.detach();
}
```

### UI and Styling

#### Use CSS Classes, Not Inline Styles

```typescript
// ✅ GOOD - Use CSS classes with variables
const el = containerEl.createDiv({cls: 'brat-warning'});
// In styles.css: .brat-warning { color: var(--text-error); }

// ❌ BAD - Hardcoded inline styles
el.style.color = 'red';
```

#### Use Sentence Case in UI

```typescript
// ✅ GOOD
new Setting(containerEl).setName("Auto-update plugins at startup");

// ❌ BAD
new Setting(containerEl).setName("Auto-Update Plugins At Startup");
```

#### Use setHeading() for Headings

```typescript
// ✅ GOOD
new Setting(containerEl).setName("Advanced").setHeading();

// ❌ BAD
containerEl.createEl("h2", { text: "Advanced" });
```

### Security

#### Avoid innerHTML

```typescript
// ✅ GOOD - Use DOM API
const el = containerEl.createDiv();
el.createEl("b", { text: "Name:" });
el.appendText(userName);

// ❌ BAD - XSS vulnerability
containerEl.innerHTML = `<b>Name:</b> ${userName}`;
```

#### Use normalizePath() for User Paths

```typescript
// ✅ GOOD
const safePath = normalizePath(userInput);
const file = this.app.vault.getFileByPath(safePath);

// ❌ BAD
const file = this.app.vault.getFileByPath(userInput);
```

### TypeScript Best Practices

#### Prefer const/let Over var

```typescript
// ✅ GOOD
const apiUrl = "https://api.github.com";
let counter = 0;

// ❌ BAD
var apiUrl = "https://api.github.com";
```

#### Prefer async/await Over Promises

```typescript
// ✅ GOOD
async function fetchData(): Promise<string> {
  try {
    const res = await requestUrl(url);
    return res.text;
  } catch (e) {
    console.error(e);
    return null;
  }
}

// ❌ BAD
function fetchData(): Promise<string> {
  return requestUrl(url)
    .then(res => res.text)
    .catch(e => {
      console.error(e);
      return null;
    });
}
```

### File Organization

- Use folders to organize code when there are multiple TypeScript files
- Keep related functionality together
- Follow existing patterns in the codebase:
  - `src/features/` - Core plugin features
  - `src/ui/` - User interface components
  - `src/utils/` - Utility functions and helpers

### Logging and Debugging

#### Avoid Excessive Console Logging

```typescript
// ✅ GOOD - Use debug mode guards
if (this.plugin.settings.debuggingMode) {
  console.log("Debug info:", data);
}

// ❌ BAD - Always-on verbose logging
console.log("Processing item", item);
```

### Mobile Compatibility

- Don't use Node.js or Electron APIs (they crash on mobile)
- Test regex lookbehinds (iOS < 16.4 doesn't support them)
- Use platform detection when needed:

```typescript
import { Platform } from "obsidian";
if (Platform.isMobile) {
  // Mobile-specific logic
}
```

## BRAT-Specific Patterns

### Settings Management

- Define interfaces in `src/settings.ts`
- Use `addBetaPluginToList()` helper for plugin list updates
- Always call `await this.plugin.saveSettings()` after changes

### GitHub API

- Use existing utilities in `src/features/githubUtils.ts`
- Handle rate limits properly with `GHRateLimitError`
- Support both public and private repositories
- Pass tokens through parameters, not globals

### Error Handling

- Use `toastMessage()` for user-facing errors
- Log detailed errors to BRAT log with `this.plugin.log()`
- Catch and handle `GHRateLimitError` and `GitHubResponseError`

### Token Management (Post-SecretStorage Migration)

- Use `app.secretStorage` for all token storage (Obsidian 1.11.4+)
- Secret IDs must be **lowercase letters, numbers, dashes only** (max 64 chars)
- BRAT uses these secret ID patterns:
  - `brat-gh-global` for the global GitHub token
  - `brat-gh-{owner}-{repo}` for per-repository tokens (normalized)
- Settings store secret **names** (IDs), not values
- Retrieve values with `app.secretStorage.getSecret(secretName)`
- Never serialize secrets to settings or logs
- Migration in `migrations.ts` handles old token format

## What to Avoid

1. **Don't add features without request** - Stay focused on the task
2. **Don't refactor working code** - Unless it blocks the current change
3. **Don't change code style** - Match existing conventions
4. **Don't add comments excessively** - Code should be self-documenting
5. **Don't use placeholder names** - Already fixed in BRAT (no `MyPlugin`, etc.)
6. **Don't break mobile compatibility** - BRAT supports mobile

## When Making Changes

1. **Read existing code first** - Understand current patterns
2. **Make minimal edits** - Change only what's necessary  
3. **Test the change** - Verify it works as expected
4. **Update related code** - Keep everything consistent
5. **Check for side effects** - Consider impact on other features

## Testing

Two layers. No test framework is installed: unit tests use Node's built-in `node:test` runner plus the existing `esbuild` devDependency; UI tests use the Obsidian CLI.

### Philosophy

- Test logic in unit tests: pure functions, parsing, sorting, migrations, settings mutation.
- Use Obsidian CLI e2e only for things that need a real Obsidian: plugin load, command registration, settings/modal DOM, persistence, `window.bratAPI`, dev console.
- Do not over-mock. If a behaviour cannot be tested without heavy UI stubbing, move it to the e2e layer.

### Unit tests (headless)

```bash
npm run test:unit   # or: npm test
```

- `scripts/run-unit-tests.mjs` bundles `tests/unit/*.test.ts` with esbuild (`platform: node`, `format: esm`) and runs `node --test` on `tests/.unit-build/`.
- The `obsidian` module specifier is aliased to `tests/mocks/obsidian.ts`; tests import mock helpers (`__registerRequestUrlHandler`, `__makeResponse`, `__resetRequestUrl`) from `"obsidian"`.
- To add a test: create `tests/unit/<feature>.test.ts`, import the source plus mock helpers, use `test` from `node:test` and `strict as assert` from `node:assert`, reset mock state per test.

### e2e tests (Obsidian CLI)

```bash
npm run test:e2e               # no network
npm run test:e2e -- --network  # also exercises a GitHub fetch
```

- `tests/e2e/run-obsidian-cli.mjs` drives a running Obsidian via `/usr/local/bin/obsidian`.
- Prerequisites: Obsidian is open and the CLI is installed.
- **Hard rule: only touch the "Obsidian Sandbox" vault.** The script aborts if the resolved vault path is not that vault.
- The script backs up `.obsidian/plugins/obsidian42-brat/` to `tests/e2e/.backup` (resolving the sandbox's symlink to the repo `build/` directory via `realpath`), restores it in a `finally` block, then reloads the plugin.
- CLI quirks: `vault=` must be the first argument; `eval` prints `=> value`; the CLI exits 0 even on failure, so the script inspects output and treats any `Error:` line as a failure.
- To add an assertion: use the existing `check(name, fn)` helper with `evalJs(...)` / `vaultCli(...)`; stateful changes are reverted by the restore step.
- UI/e2e tests run locally only; do not add them to CI (unit tests are headless and CI-safe).

### Test-driven development

New features and bug fixes start with a test, not with implementation:

1. **Write the test first**, at the right layer: unit tests for logic, e2e checks for UI/DOM/modals/settings. Name it after the observable behaviour and cover the error and edge paths in the spec, not private methods or mock internals.
2. **Run it and watch it fail for the expected reason** (red). A new test that passes before any code is written proves nothing and must be fixed or rejected. For a bug fix, the test must reproduce the bug.
3. **The developer (human) reviews the test before implementation** for completeness against the spec: acceptance criteria, edge cases, error paths, and expected behaviour. This is the point to catch missing requirements — review the test, not just the final diff.
4. **Implement the minimal code until the new test passes** (green), then refactor under a green suite.
5. **Done means the whole unit suite passes** (`npm run test:unit`), `npm run build` succeeds, and lint does not add errors — not just the one new test. Run `npm run test:e2e` when the change touches UI.

Exceptions: pure refactors and docs/config changes need the existing suite green, not a new test; prototypes may skip the cycle, but the feature is not done without a test. Unit tests are a release gate: `.github/workflows/semantic-release.yml` runs `npm run test:unit` before building and publishing.

AI-assisted contributions raise the stakes on this workflow: generated code can look plausible while hiding missing requirements, so the human review of the failing test and a maintained test harness matter more than ever. Do not accept a feature or bug fix from an agent without an executable test that would fail if the behaviour regressed. `.github/workflows/pr-tests.yml` runs the unit suite on every pull request and runs `scripts/check-pr-tests.mjs`, which fails when `src/` changes without any `tests/` changes (maintainers can waive a pure refactor with the `skip-test-check` label).

## Additional Resources

See [OBSIDIAN-PLUGIN-GUIDELINES.md](../OBSIDIAN-PLUGIN-GUIDELINES.md) for comprehensive Obsidian plugin development guidelines.
