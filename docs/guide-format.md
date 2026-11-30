# Interview guide format

A guide is a Markdown file with YAML front matter. The front matter is the structure the coach
follows (scorecard, plan, rules); the Markdown body is free-form context the coach reads.
A plain `.yaml` file with the same fields also works.

Validate with `bun run guide validate guides/<file>.md`; `bun run guide show <file>` prints it
as the live coach reads it. The schema is `packages/engine/src/guide.ts`, and
`guides/backend-senior.md` is a complete example. To have Claude Code draft one with you, ask it
to "prepare an interview guide" (skill: `.claude/skills/interview-guide`).

```yaml
---
id: backend-senior                # stable id, also the file name
extends: base-technical           # optional: inherit from another guide (see below)
title: Senior Backend Engineer, technical interview
role: Senior Backend Engineer     # optional
seniority: Senior                 # optional
language: en                      # interview language: en, es, fr, de, pt, or auto
durationMinutes: 60

scale:                            # optional; default 1-4 without labels
  min: 1
  max: 4
  labels: [Strong no, Lean no, Lean yes, Strong yes]   # one per score

competencies:                     # the scorecard (at least one)
  - id: problem-solving           # referenced by questions
    name: Problem solving
    weight: 3                     # relative weight in the overall score (default 1)
    description: ...
    levels: [...]                 # what each score means, lowest first (one per score)
    strong: [...]                 # observable positive signals
    weak: [...]                   # observable negative signals

sections:                         # the plan, in order (at least one)
  - id: coding
    title: Live coding
    minutes: 25
    goals: [...]
    questions:
      - id: coding.1              # optional; defaults to "<section>.<n>"
        ask: Before you start, how are you thinking about it?
        competencies: [problem-solving]
        lookFor: [...]            # what a good answer contains
        redFlags: [...]
        followUps: [...]          # go one level deeper into their own answer
    exercise:                     # optional: a coding or design exercise
      kind: code                  # code | design
      title: Rate limiter
      prompt: ...                 # what the candidate is given
      reference: ...              # never revealed; used to judge and to suggest hints
      hints: [...]                # in the order they may be given
      twists: [...]               # variations that test understanding

rules: [...]                      # how you run the interview (hint policy, timing)

integrity:
  allowed: [official documentation]   # tools the candidate may use
  watchFor: [...]                      # specific things to watch for
---

# Notes for the coach

Free-form Markdown: the team, the stack, what good looks like here.
```

## Reusing guides: `extends` and base guides

A guide can build on another with `extends: <id>`. The base is found by id: in the app's library, or as `<id>.md` next to the guide for `bun run guide`.

- Objects merge key by key (`integrity`, `scale`): the child sets only what differs.
- Lists are replaced, not appended (`competencies`, `sections`, `rules`, `allowed`): a child that sets `rules` has exactly those rules.
- Notes (the Markdown bodies) are kept from both, the base's first.
- Bases can extend other bases. Cycles are an error.

A base meant only to be extended says `abstract: true`. It may leave out `competencies` and `sections`, is not offered as an interview on its own, and `bun run guide validate` reports it as a base. `guides/base-technical.md` is one: scale, rules, allowed tools and integrity shared by every technical interview.

In the app, **Save as new** copies a guide under a new id: the quickest way to start a guide for a similar role.

## How the coach uses it

| Field | Live | Report |
|---|---|---|
| `sections`, `minutes` | Tracks the current section and time; steers on to the next when over time. | Coverage: time per section, questions not asked. |
| `questions[].ask` | Recognises when you ask it (paraphrases count) and ticks it off. Suggests the next unasked one. | |
| `followUps`, `lookFor`, `redFlags` | Preferred follow-ups after a vague answer; evidence for and against. | Evidence per competency. |
| `exercise` | Recognised on the shared screen; the code is followed as it is written. `reference` judges it, `twists` become follow-ups. | Code as left, how it grew. |
| `competencies`, `levels`, `weight` | Evidence noted per competency after each answer; competencies without evidence are pointed out. | Score per competency with quotes and timestamps; weighted overall. |
| `integrity` | Allowed tools are not flagged. | Integrity section. |
