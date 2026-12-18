# Review finding classes

The class slugs that review records and `docs/review.md` use in this repository.

- `claim-without-evidence`: A sentence says what Course Keeper achieves without a supported claim in `docs/claims.md` behind it, or drops that claim's limits. First seen 2026-12-18.
- `comparison-after-normalisation`: A value is cleaned or cut before it is compared with the original, so equal values differ or different values match. First seen 2026-12-15.
- `failure-counted-as-success`: An error, failed, missing or ungraded result is not detected and is counted as a successful or completed one. First seen 2026-11-25.
- `parser-misses-nested-syntax`: Code that reads structure from text misreads a nested, look-alike, commented-out or unclosed form of the syntax. First seen 2026-12-15.
- `prompt-change-without-eval`: A changed or new text that the model reads has no eval run of the prompt that reads it. First seen 2026-12-15.
- `regex-backtracking`: A regular expression takes quadratic time or worse on a long run of one character. First seen 2026-12-15.
- `stale-behavior-claim-in-docs`: A document or code comment still states behavior that the change altered, or states a rule more broadly than the code applies it. First seen 2026-11-26.
- `stale-confirmation`: A write uses a draft, a destination or a file state that changed after the person confirmed it. First seen 2026-12-15.
- `status-text-untrue`: A text shown to the person is false in a state in which it can appear. First seen 2026-12-15.
- `weak-test-oracle`: A test oracle checks only part of the output, so a mutated or wrong result still passes. First seen 2026-11-25.
