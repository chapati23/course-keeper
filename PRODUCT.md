# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Engineers and technical founders who run long sessions with an AI coding agent in Claude Code. They are busy with something else while the agent works and want to hear about it when the session leaves the project's intent.

## Product Purpose

Course Keeper checks each main-agent turn in Claude Code against the project's invariants, the person's own invariants and their standing instructions. It shows one alert above the prompt until the person answers it. Later alerts wait in order, and the open alert shows how many are waiting.

The person should learn about each deviation on the turn where it happens and still be able to act on an earlier alert.

## Positioning

It reports to the person and never acts on the agent: it does not deny, change or stop the agent's work. The invariants name the acts to avoid, and the check cites the invariant that a session breaks.

## Operating Context

A terminal session, the desktop app or VS Code. The only interface is one alert row above the prompt, a desktop notification, and the `/course-keeper` command. The plugin is open source (MIT) and is listed on a plugin marketplace, where its icon appears at small sizes.

## Capabilities and Constraints

- The check, the standing instructions, `/course-keeper learn`, an optional anti-patterns file.
- The marketplace icon is a square PNG, 512 to 2048 pixels, under 2 MB. The first submitted icon is hard to change.
- "Course Keeper" is the brand name. Write it in title case everywhere, also in the middle of a sentence.

## Brand Commitments

- A seafaring identity: steering a ship and keeping it on course.
- The logo is a pictorial mark in bold flat shapes: a ship's wheel with eight turned handles, a wide rim and a large solid hub, in cream (`#F4F0E6`) on sea green (`#0F3B36`). The icon is `.claude-plugin/icon.png`; its vector source is `docs/icon.svg`.
- The wheel must stay clearly apart from the Kubernetes logo: never seven spokes, never white on bright blue, never inside a heptagon.
- Rejected directions: abstract geometric marks, a plain glyph on a rounded tile, cropped wheels, and thin-spoke wheels close to the Kubernetes logo.

## Evidence on Hand

Screenshots of the alert are in `docs/images/`. Two terminal shots use a scripted model reply in the real Claude Code interface. Two desktop app shots (light and dark) show a live Haiku 5.5 session on a throwaway project. What we may claim, with its evidence and limits, is in `docs/claims.md`. Measurements of the check are in `docs/writing-rules.md`. No testimonials, customers or usage numbers exist; do not invent any.

## Product Principles

1. Alert the person; never act on the agent.
2. Say what the session breaks, what to do instead, and show the evidence.
3. Stay silent when nothing deviates.
4. State what is measured and what is not.
