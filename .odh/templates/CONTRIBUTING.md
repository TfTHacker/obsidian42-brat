# Contributing

## Before you start

- Read `AGENTS.md` — it carries the code conventions and the testing policy.
- Run `npm run test:unit` on a fresh checkout; it must be green before you change
  anything.

Records — the spec, the key-test mapping and the verification — live on the
issue and the pull request as Markdown artifacts. An artifact is a record, not
an approval: approval is a comment from a human, named in the next record.

## Workflow

1. Branch from the active development branch (usually `beta`).
2. **Gate 1 — specification.** Write the spec with numbered success criteria and
   publish it on the issue (`npm run harness:record -- spec --issue <n>
   --body-file spec.md`), then wait for approval. Do not plan or implement yet.
3. **Gate 2 — key-test mapping.** Map each success criterion to an observable
   test, publish the mapping as the `key-tests` record, and wait for approval.
4. Write the approved test first and run it to see it fail for the right reason.
5. Have the failing test reviewed against the spec before implementing.
6. Implement the smallest change that makes it pass, then refactor under a green
   suite.
7. Keep the suite green: `npm run test:unit`, `npm run build`, `npm run lint`.
   Run `npm run test:e2e` when your change touches UI, settings, or plugin
   load/unload.
8. Publish the verification against the pull request, pinned to the commit it
   describes (`npm run harness:record -- verification --pr <n> --body-file
   v.md --commit <sha>`): commands, output, criterion-by-criterion results, and
   limitations.
9. Commit in Conventional Commit style (`feat:`, `fix:`, `test:`, `docs:`,
   `chore:`), one purpose per commit.

Small, unambiguous changes such as typo fixes and documentation-only edits skip
the gates. Any behaviour change still needs a success criterion and a test.

## Files the harness installed

Installed files carry an `@odh:template <path> v<n>` header. The header alone
does not say who owns the file now; two kinds exist.

- **Managed files** — `scripts/run-unit-tests.mjs`, `scripts/odh.mjs`,
  `scripts/odh-vault.mjs`, `scripts/check-pr-tests.mjs`,
  `tests/e2e/run-obsidian-cli.mjs`, `.github/workflows/pr-tests.yml`. An upgrade
  replaces a managed file when the shipped version is newer and keeps your copy
  as `<file>.odh-bak`. Do not edit them by hand; add e2e assertions in
  `tests/e2e/checks/*.mjs`, never in the runner.
- **Create-once files** — `tests/mocks/obsidian.ts`,
  `tests/unit/harness.test.ts`, `tests/e2e/checks/example.mjs`. The harness
  writes each only when it is missing and never upgrades it. These belong to
  this repository: extend the mock and the sample test for new unit tests. The
  header records where a file came from, not who owns it now.

Pull requests that change source without changing tests fail CI. If no test is
appropriate (pure refactor, docs, config), ask a maintainer for the
`skip-test-check` label.
