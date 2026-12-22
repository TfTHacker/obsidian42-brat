# Contributing

## Before you start

- Read `AGENTS.md` — it carries the code conventions and the testing policy.
- Run `npm run test:unit` on a fresh checkout; it must be green before you change
  anything.

## Workflow

1. Branch from the active development branch (usually `beta`).
2. Write the test first and run it to see it fail for the right reason.
3. Implement the smallest change that makes it pass.
4. Keep the suite green: `npm run test:unit`, `npm run build`, `npm run lint`.
5. Run `npm run test:e2e` when your change touches UI, settings, or plugin
   load/unload.
6. Commit in Conventional Commit style (`feat:`, `fix:`, `test:`, `docs:`,
   `chore:`), one purpose per commit.

Pull requests that change source without changing tests fail CI. If no test is
appropriate (pure refactor, docs, config), ask a maintainer for the
`skip-test-check` label.
