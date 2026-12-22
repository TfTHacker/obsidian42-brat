# Work records

Non-trivial changes leave three linked records under `docs/`. Each file has one
owner; nothing is authoritative only in chat.

| File | Owns |
|---|---|
| `docs/specs/YYYY-MM-DD-<slug>.md` | Original request, full versioned spec, numbered success criteria, Gate 1 proposal and human verdict with date and source, deferred items, shared context. |
| `docs/plans/YYYY-MM-DD-<slug>.md` | Implementation plan, task breakdown, key-test mapping (SC → KT, level, file or command, expected RED), Gate 2 proposal and human verdict. |
| `docs/verification/YYYY-MM-DD-<slug>.md` | Exact commands and output, criterion-by-criterion results, changed files, unresolved limitations. |

Rules:

- Preserve stable SC and KT identifiers across all three files.
- Link each file to its siblings; give deferred scope its own linked record or issue with a backlink.
- Keep the spec stable and small. Put execution detail and evidence in the plan and verification record.
- Small, unambiguous changes (typo fixes, documentation-only edits) need no record. Any behaviour change needs an acceptance criterion and a test.

Cold-start check: a reader with no access to the conversation must answer what
was requested, what was approved, which tests prove each criterion, who
approved them, what verification ran, and what remains open.

The workflow follows the `spec-driven-development` skill: Gate 1 (spec) → Gate
2 (key-test mapping) → RED failing-test review → GREEN → verification record.
`tests/` is the executable record; keep the test names and SC and KT
identifiers aligned.
