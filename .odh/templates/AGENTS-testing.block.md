<!-- odh:begin testing v4 -->
## Testing

Two layers, no test framework. Unit tests run headless in Node; UI and
app-integration behaviour runs against a live Obsidian through the Obsidian CLI.
Choose the cheapest layer that observes the behaviour.

### Run

```bash
npm run test:unit          # headless, CI-safe, seconds
npm run test:e2e           # live Obsidian, disposable test vault (desktop only)
npm run harness:audit      # is the harness complete and current?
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
- Stub the network with `__registerRequestUrlHandler`. An unstubbed request
  throws on purpose — a test that silently hits the network is a test bug.

### Layer 2 — e2e (Obsidian CLI)

- `tests/e2e/run-obsidian-cli.mjs` builds, installs into the configured sandbox
  vault, reloads the plugin, and checks what only a real app can answer: plugin
  load, command registration, settings/modal DOM, persistence across reload.
- The runner touches only vaults it created: it builds a marked test vault in
  the harness root (outside the repo, safe to delete), installs this plugin as
  the only community plugin, and deletes the vault afterwards. It refuses any
  vault without the `.obsidian/odh-test-vault.json` marker.
- Add assertions in `tests/e2e/checks/*.mjs` (`export const checks = [{ name,
  run(ctx) }]`), never by editing the runner: the runner is a managed file.
- UI checks do not run in CI. Keep them local and deterministic.

### Test-driven development (mandatory)

1. **Write the test first**, at the layer that can observe the behaviour, named
   after the behaviour ("rejects an empty repository without a network call").
2. **Run it and watch it fail for the expected reason.** A new test that passes
   before the code exists proves nothing; fix or delete it. For a bug, the test
   must reproduce the bug.
3. **Human review of the failing test is the gate** — against the spec:
   acceptance criteria, edge cases, error paths, expected behaviour. Reviewing a
   test is cheaper and sharper than reviewing a diff.
4. **Implement the minimum** that turns it green, then refactor under a green
   suite.
5. **Done means the whole suite is green** (`npm run test:unit`), the build
   succeeds, and lint adds no new errors — not "my new test passes". Run
   `npm run test:e2e` when the change touches UI, settings, or load/unload.

Exceptions: pure refactors, docs and config need the existing suite green rather
than a new test. Prototypes may skip the cycle, but the feature is not done
without a test.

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
