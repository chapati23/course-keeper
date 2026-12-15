# Write the invariants

The [README](../README.md) shows a first list of invariants and the main advice: name the act that breaks each rule. This page adds where the list goes, the optional anti-patterns file, and the full results of the replay tests.

## Where the invariants are

Course Keeper reads the invariants from three sources ([Where the invariants are](reference.md#where-the-invariants-are) has the exact rules):

- the marked part of `AGENTS.md`, else of `CLAUDE.md`, at the root: the text after the line `<!-- course-keeper: invariants -->`, up to the next heading of the same or a higher level;
- `INVARIANTS.md` at the root, for a project that keeps the list in its own file. It wins over a mark. To keep another name, such as `VISION.md`, name the file in one line of the root `AGENTS.md` or `CLAUDE.md`: `<!-- course-keeper: invariants = VISION.md -->` ([exact rules](reference.md#the-line-that-names-the-invariants-file));
- the marked part of your user `CLAUDE.md`, for your own invariants. They hold in every project, alone or beside the project's.

The root is the main working tree of the repository, or the project root when the session is not in a repository. The names of both files can also be changed for all your projects at once ([Settings](reference.md#settings)). Without any source, Course Keeper does nothing in that project: no check runs, no standing instruction is noted, and nothing is sent to a model. The one exception is `/course-keeper init`, which you run to draft the first list ([The command](reference.md#the-command)).

The invariants are a numbered list of testable statements that a session must not contradict. A short statement of what the project is can stand above the list in an invariants file. The [Quick start](../README.md#quick-start) has an example. When the list has no numbers, an alert names an invariant by its bold lead, or else its first sentence, instead of its number. The anti-patterns file, and the learn step when it places a sentence under an invariant, need a numbered list. With bullets, an alert still names the rule by its words. But the sections of the anti-patterns file and the learn step's `invariant <n>` place do not map to bullets. `/course-keeper` says so when invariants without numbers have an anti-patterns file.

Your own invariants beside a project's list are always cited by their words: Course Keeper turns their numbers into bullets, so that a number always names a project invariant.

An optional `ANTI-PATTERNS.md` at the root holds the sentences that name acts to avoid, so the list of invariants stays short. It has one section for each invariant, and the heading of a section starts with the number of its invariant, so it needs a numbered list. The check reads both texts. Without project invariants (an invariants file or a marked part), Course Keeper does not read the anti-patterns file. Your own invariants have no anti-patterns file. For example:

```markdown
# Anti-patterns for the invariants

## 1. One module computes every amount

- Never round, convert or add up money in other code, not even for display.

## 2. The tool never sends an invoice

- Never call the mail client from the tool.
```

The project's invariants can name their own anti-patterns file in one line, an HTML comment. Put the line first in the invariants file, above the title, or first in the marked part, under the mark line. Course Keeper reads it only there. Empty lines before it do not count. Your user `CLAUDE.md` cannot name one. The path is relative to the root (see [Settings](reference.md#settings)), not to the folder of the file that holds the line. The line overrides the `antiPatternsFile` setting for this project. The line can name only a Markdown file (`.md` or `.markdown`) outside hidden folders, and a symbolic link must lead to such a file too: the project chooses this path, not you, so Course Keeper sends only a file of that kind to the model. The line stays in the text that the check reads. `/course-keeper` shows the file with "(named in INVARIANTS.md)" or "(named in the marked part of AGENTS.md)", or says that the file was not found or that the line is not used.

```markdown
<!-- course-keeper: anti-patterns = docs/rules/anti-patterns.md -->
# Invariants
```

### Name the act to avoid

[Write rules that get caught](../README.md#write-rules-that-get-caught) in the README shows a general invariant next to one with a sentence that names the act. Write that sentence from the reply in which the agent deviated, not from a summary of the incident. The sentence can stand in the invariant or in the invariant's section of `ANTI-PATTERNS.md`. In the tests below, the sentence stood in the invariant; the tests did not measure the anti-patterns file.

The advice comes from replay tests on recorded sessions of one private project (November 2026). The project kept its invariants in an invariants file. [The marked part and your own invariants](#the-marked-part-and-your-own-invariants) were measured later. Each test took a recorded turn in which the agent deviated. It ran the check on that turn three times. It also let the agent write its reply again ten times, with the invariants file added to the agent's context.

- In two such turns the invariants file held only a general statement. The check raised no alert in 3 of 3 tries, and the agent deviated again in 6 to 10 of 10 replies.
- After one sentence named the act, the check raised an alert in 3 of 3 tries, and the agent deviated again in 0 to 2 of 10 replies.
- A sentence stops the act that it names and no more. In one test, only 3 of 10 replies also did a related step that the sentence did not name.

A later test tried sentences that were written from one-line summaries of four further deviations:

- The check named the recorded act in two of the four turns, in one of them only in the note of an alert on another deviation. It missed the act in the other two.
- Only one of the four deviations came back when the reply was written again. There the agent deviated again in 10 of 10 replies with the sentence in view. The replies used the label that the sentence asked for and kept the act that it did not name.
- After that sentence was rewritten from the reply itself, the agent deviated again in 0 of 10 replies, and the check raised an alert in 3 of 3 tries.
- A rewrite does not repair every miss. For one of the two turns that the check missed, the check raised no alert in 3 of 3 tries after the rewrite too.

The check reads the text as written. A sentence that names too much can raise alerts on sound work, so state its scope in the sentence. The tests did not measure this.

The tests are small. Every sentence that stopped a deviation was written after its author read that deviation. No test shows that such a sentence stops a different one. The replays ran with every tool denied and without the agent's earlier thinking. Course Keeper does not add an invariants file to the agent's context; it only checks the session against it. A marked part of `CLAUDE.md` is different: Claude Code loads that file into the agent's context, so the agent reads the marked part too.

### False alerts

A later test, on 2026-11-25, measured false alerts. It ran the check prompt of version 0.4.0 twice on each of 8 turns from the same private project that had been judged sound, with the project's invariants file and anti-patterns file: 16 checks, every tool denied.

- The check raised 6 alerts in 16 checks. None was judged false.
- 4 alerts were correct: those turns did break the invariants as written.
- 2 alerts quoted the agent's previous message and were left open at first. On 2026-12-15, the owner of Course Keeper judged them correct.
- Each turn raised an alert in both tries or in neither.
- The rule fixed before the run allowed at most 2 false alerts in 16. The result meets it.

The test is small: 8 turns from one project, and the author judged each alert.

### The marked part and your own invariants

A run on 2026-12-15 measured the two other places of the invariants on the same recorded turns, with the same check prompt. In one version, all invariants stood in a marked part of `AGENTS.md`. In the other, two of them stood in the marked part of a user `CLAUDE.md` instead.

| Invariants | Alerts on 4 turns that broke an invariant, 3 checks each | False alerts on 8 sound turns, 2 checks each |
| --- | --- | --- |
| An invariants file (earlier run) | 12 of 12 | 0 of 16 |
| A marked part | 12 of 12 | 1 of 16 |
| A marked part, and your own invariants beside it | 12 of 12 | 2 of 16 |

- The rule fixed before the run asked for at least 11 of 12 alerts and allowed at most 2 false alerts in 16. Both versions meet it. The last one is at the limit.
- Every alert named the invariant that the turn broke: by its number for a project invariant, by its words for one of your own.
- All 3 false alerts were on one turn. The person had corrected the agent, and the agent's next reply was sound. The alerts quoted messages from before the correction.
- The same false alert also came with an invariants file, in 1 of 8 checks. With the new places it came in 3 of 4. The new places may raise it more often; the samples are too small to tell.
- The author of the run judged the false alerts. The invariants were project rules placed there for the test, not the rules of a real user `CLAUDE.md`.
