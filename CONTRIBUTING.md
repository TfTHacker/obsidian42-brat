# Contributing to BRAT

BRAT is developed with the help of AI-assisted contributions, which makes a solid, maintained test harness essential: generated code can look convincing while missing the actual requirement. Every pull request that changes `src/` must include tests under `tests/`, and CI fails the PR if it does not (maintainers can add the `skip-test-check` label for pure refactors).

Follow test-driven development:

1. Write or update the test first and confirm it fails for the expected reason.
2. Have the test reviewed for completeness against the requirements before implementing.
3. Implement the change until the new test and the full unit suite pass.
4. Run `npm run test:unit`, `npm run build`, and `npm run lint` before opening the PR. UI changes should also be checked with `npm run test:e2e` against the Obsidian Sandbox vault.

`npm run test:unit` is headless and runs in CI on every pull request and before every release. `npm run test:e2e` needs a local Obsidian installation and is not run in CI. If you are contributing with an AI agent, point it at `AGENTS.md` and ask it to follow this test-first workflow; review the test before accepting the implementation.
