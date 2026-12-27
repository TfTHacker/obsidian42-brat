# Contributing to BRAT

BRAT is developed with the help of AI-assisted contributions, which makes a solid, maintained test harness essential: generated code can look convincing while missing the actual requirement. Every pull request that changes `src/` must include tests under `tests/`, and CI fails the PR if it does not (maintainers can add the `skip-test-check` label for pure refactors).

Non-trivial features, behaviour changes, and bug fixes follow two approval gates before implementation:

1. **Gate 1 — specification.** Write the spec with numbered success criteria and an explicit out-of-scope list, publish it on the issue (`npm run harness:record -- spec --issue <n> --body-file spec.md`), and wait for approval. Do not plan or implement before the spec is approved.
2. **Gate 2 — key-test mapping.** Derive a key test for every success criterion, publish the mapping as the `key-tests` record, and wait for approval of the mapping. A test plan is not evidence that a test passes.

After both approvals, follow test-driven development:

1. Write the approved test first and run it. Confirm it fails for the expected reason.
2. Have a reviewer check the failing test against the spec before implementing.
3. Implement the minimum that turns the new test and the full unit suite green, then refactor.
4. Run `npm run test:unit`, `npm run typecheck`, `npm run build`, and `npm run lint` before opening the PR. UI changes should also be checked with `npm run test:e2e` against the Obsidian Sandbox vault.

Small, unambiguous changes such as typo fixes and documentation-only edits skip the gates. Behaviour changes still need an acceptance criterion and a test.

Record the approved verdicts in a comment on the issue and the verification output as the `verification` record on the pull request, pinned to the commit it describes. Records are artifacts, not committed files. `npm run test:unit` is headless and runs in CI on every pull request and before every release. `npm run test:e2e` needs a local Obsidian installation and is not run in CI. If you are contributing with an AI agent, point it at `AGENTS.md` and ask it to follow this gated test-first workflow; review the test before accepting the implementation.
