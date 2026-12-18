# Review guide

Checks a review of this repository applies in addition to the general review instructions.

## Text that the model reads

**Trigger:** a change to `prompts/*.md`, or to a text in `hooks/` that goes into a model request (for example `formatAlerts`, `noteText`, `withFinalAnswer`).

- A change to such a text ships together with an eval run of the prompt that reads it. The PR names the run and its result. (class: prompt-change-without-eval)
- When the code builds the model text in more than one form (a branch per alert kind, one place or two, another filled-in value), the PR names the form that the eval run measured and lists each other form as not measured. A form that adds, drops or changes words needs its own run or stays out of the change. The exception below covers another form only when the difference is punctuation or quoting. (class: prompt-change-without-eval)
- Exception: a tiny, very low-risk change may ship without a new eval run, because a run costs too much for it. Examples: a typo, punctuation, or how an existing value is punctuated or quoted when the code fills it in, when no text says anything new. The PR that uses the exception says so and gives the reason.
- The exception does not cover a change to the meaning of an instruction, to which fields a prompt holds, to what a field says, or to the reply format that the model must produce. It also does not cover a sentence added or removed. Those changes still need an eval run.
- The HTML comment at the start of a prompt file does not reach the model: `stripLeadingComments` removes it. A change only to that comment needs no eval run.

## Docs that describe the changed behavior

**Trigger:** a change to `hooks/` or `prompts/` that alters what Course Keeper sends to a model, stores, or shows.

- Search every Markdown file in the repository (at least `docs/reference.md`, `CONTEXT.md`, `README.md`, `docs/writing-rules.md` and `.agents/skills/**`), and the comments of the changed functions, for each sentence that describes the changed behavior. Read each hit against the new code. A sentence that names an exact form (what a model call receives, how quoted words are cleaned, which lines count as items) must state the code's actual rule, including its edge cases. (class: stale-behavior-claim-in-docs)

## Code that reads structure out of text

**Trigger:** a change to a function in `hooks/` that finds marks, headings, lists, code fences, frontmatter or reply fields in a Markdown file or a model reply, or a new or changed regular expression that runs on such text.

- Try the function on four forms of the syntax that it reads: nested (a fence, list or mark inside a list item), look-alike (a line inside a longer value that looks like a field or a mark), commented out (an HTML or YAML comment inside the construct), and unclosed. The result is right, or a comment on the function names the form as not covered. After a fix of such a case, also check the text that follows the construct: a fix that keeps a block open too long hides every later line. (class: parser-misses-nested-syntax)
- Time a new or changed pattern that can read the same characters twice: two neighbouring repeats, such as `[ \t]*(.*?)[ \t]*` or `([*_]+)(.*)`, or a repeat before a lookahead that scans the rest of the line. Use one line with the literal text that leads to the repeat and then 4,000 of a character that the repeat matches, once with an end that matches and once with an end that makes the match fail. Each takes a few milliseconds. (class: regex-backtracking)

## Commands that write a file after the person confirms

**Trigger:** a change to a command that shows a draft or a destination and writes it in a later step, such as `/course-keeper init yes`.

- Right before the write, the draft, its items and the real path of the destination are the ones that the person saw, and the content of the file is the one that this step read to prepare the write. Go through a cancel, a drop, a second draft that fails and a link that points elsewhere between the preview and the write, and an edit of the file while the step prepares the write. On a difference the command writes nothing and says what changed. (class: stale-confirmation)
- Look for a comparison or a reload where one side went through another clean-up (white space, a length cut) than the other side: equal values then differ, or a saved value is no longer the one that the person saw. (class: comparison-after-normalisation)

## Text that the person reads

**Trigger:** a change to a status message, a command's answer or a button label, or to when the plugin shows or refreshes that text.

- List the states in which each changed text can appear, and read the text in each one. It must not name a command that cannot run there, a file that was not the one read, or a step that shows nothing there (`git diff` for an untracked file).

  If a message says the person has seen an item, check the case where it is still waiting.

  If a label should change at a deadline, check it just before and at that deadline without forcing a redraw. If the pending state survives a reload, reload partway through the wait and check again at the original deadline. (class: status-text-untrue)

**Incident:** In PR #58 on 2026-12-16, a check called a waiting alert “already shown”. The send button could still say “Sending…” after it accepted presses again.

## Claims about what Course Keeper achieves

**Trigger:** a change to a sentence that says what Course Keeper achieves or how well it works, in `README.md`, `PRODUCT.md`, `docs/`, a prompt's leading comment or the PR description, or a change to `docs/claims.md`.

- Each such sentence matches a supported claim in `docs/claims.md`, keeps its limits, and states nothing from its "Do not claim" table. A changed claim in `docs/claims.md` names its eval run, date and counts. (class: claim-without-evidence)

## Tests, verification journeys and the harness

**Trigger:** a change to a test file under `hooks/` or to `.agents/skills/verify-course-keeper/`.

- For each assertion, name the plugin change that would make it fail. An assertion is no proof when it passes while the plugin does nothing, when an earlier step already set the state, or when it runs before the screen or the log can hold the event. Start a watch before the action it watches, and wait for the end of an answer before a check that something is absent.

  When a test claims that a late result cannot undo a newer action, identify which outcomes could undo it if the guard failed. Exercise each such outcome after the newer action, then check the resulting state. A late refusal alone cannot prove that a late success is safe. (class: weak-test-oracle)

**Incident:** In PR #58 on 2026-12-16, we removed the guard against late results in a test copy. The refusal test still passed. The late success test caught the next alert disappearing.

- A stop, cleanup, wait or log read that cannot finish its job must exit non-zero, and every caller must pass that exit on. Examples: a process still runs, a record is unwritten, an expected mark never appears, a log cannot be read. A journey must not print PASS after an incomplete step. (class: failure-counted-as-success)
