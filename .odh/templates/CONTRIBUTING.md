# Contributing

## Before you start

- Read `AGENTS.md` — it carries the code conventions and the testing policy.
- Run `npm run test:unit` on a fresh checkout; it must be green before you change
  anything.

## Workflow

1. Branch from the active development branch (usually `beta`).
2. **Gate 1 — specification.** Write the spec with numbered success criteria
   under `docs/specs/` and wait for approval. Do not plan or implement yet.
3. **Gate 2 — key-test mapping.** Map each success criterion to an observable
   test in `docs/plans/` and wait for approval of the mapping.
4. Write the approved test first and run it to see it fail for the right reason.
5. Have the failing test reviewed against the spec before implementing.
6. Implement the smallest change that makes it pass, then refactor under a green
   suite.
7. Keep the suite green: `npm run test:unit`, `npm run build`, `npm run lint`.
   Run `npm run test:e2e` when your change touches UI, settings, or plugin
   load/unload.
8. Record verification in `docs/verification/` (or on the child task): commands,
   output, criterion-by-criterion results, and limitations.
9. Commit in Conventional Commit style (`feat:`, `fix:`, `test:`, `docs:`,
   `chore:`), one purpose per commit.

Small, unambiguous changes such as typo fixes and documentation-only edits skip
the gates. Any behaviour change still needs a success criterion and a test.

Pull requests that change source without changing tests fail CI. If no test is
appropriate (pure refactor, docs, config), ask a maintainer for the
`skip-test-check` label.
