# Agent Guidelines for BRAT Development

## Writing Style

Apply the `writing-clearly-and-concisely` skill to all human-facing prose you write or edit: documentation, README and guide text, code comments, commit messages, pull request descriptions, error messages, and UI copy. The project follows William Strunk Jr.'s *The Elements of Style*.

If the skill is unavailable, install it locally before writing prose. The authoritative source is https://github.com/obra/elements-of-style; install the `writing-clearly-and-concisely` skill from its `skills/` directory using your harness's project-local skill or plugin mechanism (for Hermes: `hermes plugins install obra/elements-of-style --enable`). Do not work from memory or a paraphrase of the rules. Do not commit a locally installed copy unless the project chooses to vendor it.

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

1. **Follow the specification and approval gates below** before changing behaviour
2. **Read existing code first** - Understand current patterns
3. **Make minimal edits** - Change only what's necessary
4. **Test the change** - Verify it works as expected
5. **Update related code** - Keep everything consistent
6. **Check for side effects** - Consider impact on other features

## Specification and approval gates (mandatory)

For a non-trivial feature, behaviour change, or bug fix, load the
`spec-driven-development` skill when available and follow its two-gate
workflow. Do not write production implementation code until the human approves
both gates.

1. **Gate 1 — specification.** Inspect the repository first: instructions,
   manifests, existing specs, layout, test configuration, and commands. If one
   request bundles independently testable capabilities, present a capability
   map with stable kebab-case module ids, acyclic dependencies, and a build
   order, then wait for approval before writing module specs. Write the
   versioned spec with objective, assumptions, design decision, current and new
   behaviour, numbered success criteria (SC1, SC2, ...), commands, project
   structure and expected files, code style, TDD and testing strategy,
   boundaries, out-of-scope items, open questions, and shared context. For a
   change to a shipped spec, write a delta spec and park scope growth in
   out-of-scope. Publish the spec as the `spec` artifact on the issue
   (`npm run harness:record -- spec --issue <n> --body-file spec.md`) and record
   the Gate 1 proposal and human verdict with date and source. Present a short summary and open
   questions, then stop: “Approve this spec, or what should change?” Do not
   plan, write tests, or implement before approval. Silence is not approval.

2. **Gate 2 — key-test mapping.** After Gate 1 approval, write the
   implementation plan: components, dependencies, order, risks, verification
   checkpoints, and focused tasks with acceptance criteria, a verification
   step, and expected files. Derive a key test (KT) for every success
   criterion. Present the mapping line by line: SC → KT, observable behaviour,
   test level, expected file and command, expected RED result. Cover positive
   behaviour, boundaries, invalid input, failure cleanup, regressions, and
   named non-goals. Publish the mapping as the `key-tests` artifact, then
   stop and ask: “Do these key tests faithfully cover SC1…SCn? Approve or
   request changes.” Record the Gate 2 proposal and verdict. No production
   implementation begins before this approval.

After both gates, follow the test-driven cycle at the layer that observes the
behaviour. Stop at RED: show the failing test, the observed failure, and the
criterion it covers, then wait for explicit human confirmation before
implementing. Write the minimum code that turns it green and refactor under a
green suite. Then publish the verification as the `verification` artifact
against the pull request, pinned to the commit it describes
(`npm run harness:record -- verification --pr <n> --body-file v.md --commit <sha>`):
commands and actual output, criterion-by-criterion results, changed files, and
remaining limitations.

Small, unambiguous changes such as a typo fix or a documentation-only edit skip
the full ceremony. Pure refactors, docs, and config need the existing suite
green rather than a new test. Any behaviour change still needs an acceptance
criterion and a test. A prototype may skip the full gate sequence only with
human agreement, and it cannot merge without a criterion and a test.

## Work records

The tracker is the durable work record; chat and the diff are not. The three
records live beside the work, on the issue or the pull request, and are never
committed as files:

| Record | Where | Command |
|---|---|---|
| `spec` | the issue, before a pull request exists | `npm run harness:record -- spec --issue <n> --body-file spec.md` |
| `key-tests` | the issue, or the draft pull request | `npm run harness:record -- key-tests --issue <n> --body-file kt.md` |
| `verification` | the pull request, pinned to the commit tested | `npm run harness:record -- verification --pr <n> --body-file v.md --commit <sha>` |

The command publishes a named artifact through `gh pr-artifact`, republishing
updates the same artifact rather than adding another, and where no artifact tab
is available it posts a comment and says so.

A record is not an approval. Approval is a human comment on the issue or the
pull request; name the approver, the date and the comment in the next record.

Preserve stable SC and KT identifiers across all three records so every test and
result traces to a requirement. Give deferred scope its own follow-up issue with
a backlink. Keep the spec stable and small; put execution detail and evidence in
the plan and the verification record.

<!-- odh:begin testing v11 -->
## Testing

Two layers, no test framework. Unit tests run headless in Node; UI and
app-integration behaviour runs against a live Obsidian through the Obsidian CLI.
Choose the cheapest layer that observes the behaviour.

### Run

```bash
npm run test:unit          # headless, CI-safe, seconds
npm run test:e2e           # live Obsidian, managed test vault (desktop only)
npm run harness:audit      # is the harness complete and current?
npm run harness:review     # what the community directory's scanner would object to
```

**No harness here yet?** `harness:audit` says so and stops. Install it from the
repository — no npm package, one script:

```bash
curl -fsSL https://raw.githubusercontent.com/johannrichard/obsidian-dev-harness/main/install.sh | bash -s -- init --apply
```

That vendors the harness into `.odh/` and adds the scripts above. Read
`README.md` in that repository first. `ODH_REF=v1.6.0` pins a tag;
`ODH_DIR=/path/to/repo` targets a checkout you are not standing in.

### Layer 1 — unit tests (headless)

- `scripts/run-unit-tests.mjs` bundles `tests/unit/**/*.test.ts` with esbuild and
  runs them on Node's built-in `node:test`. Nothing else to install.
- The bare `obsidian` import is aliased to `tests/mocks/obsidian.ts`, so source
  and tests share one mock instance. `requestUrl`, `Notice`, `normalizePath`,
  `Platform` and `requireApiVersion` are real; everything else is a bare class.
- Test logic here: parsing, sorting, filtering, migrations, settings mutation,
  URL/release selection, error mapping, state transitions. Assert on observable
  behaviour, never on private helpers or mock internals.
- When the plugin translates its UI, add unit tests for locale key parity and
  for hard-coded UI text. Typecheck alone catches a missing key only in CI steps
  that run it; these tests run under `npm run test:unit` on every pull request.
  Locale key parity: flatten every locale module and compare its keys to the
  English module; fail on a missing, extra or empty value, and print the key.
  Hard-coded UI text: scan `src/**/*.ts` for string literals in the properties
  that render text (`text:`, `setText`, `setName`, `setDesc`, `setPlaceholder`,
  `setButtonText`, `setTooltip`, `setTitle`); keep a short allowlist of proper
  names and code tokens, and fail with `file:line`. Error logs, command ids and
  storage keys are not UI copy.
- Stub the network with `__registerRequestUrlHandler`. An unstubbed request
  throws on purpose — a test that silently hits the network is a test bug.

### Layer 2 — e2e (Obsidian CLI)

- `tests/e2e/run-obsidian-cli.mjs` builds, installs into the configured sandbox
  vault, reloads the plugin, and checks what only a real app can answer: plugin
  load, command registration, settings/modal DOM, persistence across reload.
- The runner touches only vaults it created: a marked test vault in the harness
  root (outside the repo), with this plugin as the only community plugin. It
  refuses any vault without the `.obsidian/odh-test-vault.json` marker.
- `e2e.vaultMode` picks the lifecycle. The default is `persistent`: the vault is
  kept after the run, reused next time, and its content and `data.json`
  accumulate on purpose, including the notes `e2e.seed` copied from the Sandbox.
  The run never deletes it. Remove it when you want it gone:

  ```bash
  npm run test:e2e -- --destroy-vault
  node scripts/odh-vault.mjs destroy --name odh-e2e-<plugin-id> --restore-previous
  ```

  `ephemeral` builds a fresh vault every run, deletes it afterwards, and reopens
  the vault you were working in.
- A check that reads the command registry must poll. Obsidian empties and
  refills it while the plugin reloads, so a `commands` listing taken right
  after `plugin:reload` comes back empty and then fills a second later.
- Add assertions in `tests/e2e/checks/*.mjs` (`export const checks = [{ name,
  run(ctx) }]`), never by editing the runner: the runner is a managed file.
- UI checks do not run in CI. Keep them local and deterministic.

### Specification and approval gates (mandatory)

For a non-trivial feature, behaviour change, or bug fix, get human approval for
both gates before writing production code or the first failing test. Load the
`spec-driven-development` skill when available.

Records belong with the change, not in the working tree. Publish each one as a
document on the issue or pull request - on GitHub that is an artifact, which
updates in place when republished under the same name:

```bash
npm run harness:record -- spec --issue 42 --body-file spec.md
npm run harness:record -- key-tests --issue 42 --body-file key-tests.md
npm run harness:record -- verification --pr 77 --body-file verification.md --commit <sha>
```

`harness record` uses `gh pr-artifact` where it is installed and posts a comment
where it is not, and says which it did. A Markdown file in `docs/` is the record
only for a repository with no tracker (`records: files` in
`.obsidian-dev-harness.json`).

1. **Gate 1 - specification.** Write a versioned spec with numbered success
   criteria (SC1, SC2, ...), assumptions, boundaries, and an out-of-scope list.
   Publish it as the `spec` record on the issue, before any pull request. Stop
   and ask: "Approve this spec, or what should change?" Do not plan, write
   tests, or implement before approval.
2. **Gate 2 - key-test mapping.** Derive a key test (KT) for every success
   criterion. Present the mapping line by line: SC to KT, observable behaviour,
   test level, expected file and command, expected RED result. Publish it as
   `key-tests`. Stop and ask: "Do these key tests faithfully cover SC1 to SCn?
   Approve or request changes." No production code starts before approval.

An artifact or a comment is a record, not a permission. The approval itself is
a human comment on the issue or pull request; inside the record you publish next,
state the approval date and nothing about the channel it came through - no
application, client or device name.

After both approvals, use the test-driven cycle below and publish
`verification` against the pull request, pinned to the tested commit: commands,
actual output, criterion-by-criterion results, changed files, and limitations.
Preserve SC and KT identifiers across every record.

### Test-driven development (mandatory)

1. **Write the test first**, at the layer that can observe the behaviour, named
   after the behaviour ("rejects an empty repository without a network call").
2. **Run it and watch it fail for the expected reason.** A new test that passes
   before the code exists proves nothing; fix or delete it. For a bug, the test
   must reproduce the bug.
3. **Stop at RED for human review** against the spec: acceptance criteria,
   edge cases, error paths, expected behaviour. Reviewing a test is cheaper and
   sharper than reviewing a diff. Wait for explicit confirmation before
   implementing; silence is not approval.
4. **Implement the minimum** that turns it green, then refactor under a green
   suite.
5. **Done means the whole suite is green** (`npm run test:unit`), the build
   succeeds, and lint adds no new errors — not "my new test passes". Run
   `npm run test:e2e` when the change touches UI, settings, or load/unload.

Small, unambiguous changes such as typo fixes and documentation-only edits skip
the gates. Pure refactors, docs, and config need the existing suite green rather
than a new test. Any behaviour change still needs an acceptance criterion and a
test. A prototype may skip the full gate sequence only with human agreement, and
it is not done or mergeable without a criterion and a test.

### Writing (mandatory)

Every sentence a person reads follows the `writing-clearly-and-concisely` skill:
documentation, README prose, code comments, commit messages, pull requests, error
strings and UI copy. Code identifiers and quoted program output stay as they are.

The source is `obra/the-elements-of-style`, skill
`skills/writing-clearly-and-concisely`, built on William Strunk Jr.,
*The Elements of Style*, 1918 (Project Gutenberg #37134).

**Install it locally when it is missing**, so every agent working in this repo
finds it without a global setup:

```bash
git clone --depth 1 https://github.com/obra/the-elements-of-style /tmp/eos
mkdir -p .agents/skills/writing-clearly-and-concisely
cp /tmp/eos/skills/writing-clearly-and-concisely/* .agents/skills/writing-clearly-and-concisely/
```

Commit the copy only if the project chooses to vendor the skill; otherwise leave
it untracked. Point the agent at
`.agents/skills/writing-clearly-and-concisely/SKILL.md` when it has no skill
loader of its own.

Without network access, apply the rules directly: active voice; positive form;
definite, concrete language; no needless words; related words together; the
emphatic word last. One paragraph per topic, topic sentence first.

The test is the reader's time. A comment that restates the code wastes it; a
commit message that says "fix stuff" wastes it. Say what changed and why. When a
model wrote the text, read it as prose before committing it — the default is
fluent, not clear.

### Why this is enforced

AI-assisted contributions raise the stakes: generated code looks plausible while
quietly missing requirements, and reviewers read diffs, not behaviour. So the
failing test — reviewed by a human before the implementation — is the cheapest
place to catch a missing requirement, and the harness is the only thing that
notices a regression later. `.github/workflows/pr-tests.yml` runs the unit suite
on every pull request and `scripts/check-pr-tests.mjs` fails any PR that changes
source without touching tests (maintainers can waive with the
`skip-test-check` label). Do not merge agent-written code without an executable
test that would fail if the behaviour changed.

_This section is managed by `obsidian-dev-harness`. Edit freely outside the
`odh:begin`/`odh:end` markers; run `harness:upgrade` to refresh the managed block._
<!-- odh:end testing -->

### BRAT specifics

- Unit tests are a release gate: `.github/workflows/semantic-release.yml` runs
  `npm run test:unit` before building and publishing.
- e2e against the network: `npm run test:e2e -- --network` exercises a real
  GitHub fetch; the default run stubs it and needs no network.
- What the e2e layer answers here: `window.bratAPI`, dev console output, the
  settings tab and modals, and persistence across a plugin reload.
- `tests/e2e/checks/brat.mjs` holds this repo's checks; the runner itself is a
  managed template file. Add assertions there, never in the runner.
- CLI quirks worth remembering: `vault=` must come first, `eval` prints
  `=> value`, and the CLI exits 0 even when the command failed — the runner
  treats any `Error:` line in the output as a failure.

## Releases

Choose the semantic-release commit classification deliberately before merging a release PR. `build(deps)` and other maintenance types do not appear in conventional release notes; use `feat`, `fix`, or a `BREAKING CHANGE` footer for user-visible changes.

Before finishing any release, read the published GitHub release notes and correct them when they are empty or incomplete. Follow semantic-release / Conventional Commits style:

- Group user-facing changes under `### Breaking Changes`, `### Features`, `### Bug Fixes`, or `### Performance Improvements`, with a PR or commit link.
- Omit internal changes that semantic-release hides: `build`, `chore`, `ci`, `docs`, `refactor`, `style`, and `test`, including dependency bumps unless security or compatibility makes them user-relevant.
- Acknowledge contributors by name for each noted change, for example `Thanks to @TyceHerrman in #210`.
- Keep the compare link and `**Full Changelog**` line accurate.

## Additional Resources

See [OBSIDIAN-PLUGIN-GUIDELINES.md](../OBSIDIAN-PLUGIN-GUIDELINES.md) for comprehensive Obsidian plugin development guidelines.
