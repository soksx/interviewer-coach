---
name: interview-guide
description: Prepare an interview guide for Interviewer Coach — a Markdown file with YAML front matter (scorecard, sections, questions, exercises, rules, integrity) that the live coach follows. Use when the user wants to create, adapt or review an interview guide, scorecard or set of interview questions for a role.
---

# Prepare an interview guide

You help an interviewer write the guide the live coach follows during a technical interview.
The result is one file in `guides/<id>.md`, in the format described in `docs/guide-format.md`
(read it first, and use `guides/backend-senior.md` as the model).

**Reuse before writing.** List `guides/` first. If a base guide fits (`abstract: true`, such as
`base-technical`), write the new guide with `extends: <base id>` and set only what differs:
usually the competencies, sections and notes. If an existing guide is close (same role at
another level, a sibling stack), start from a copy of it. When several guides repeat the same
scale, rules or integrity settings, suggest moving them into a base guide.

## How to work

1. **Gather, briefly.** Ask only for what you cannot infer, in one message:
   - the role and seniority, and the job offer if there is one (a link or pasted text);
   - the interview length and which stage it is (screening, technical, system design, final);
   - what the team cares about most, and anything that rules a candidate out;
   - whether there is a coding exercise, a design exercise, or both, and the tools allowed
     (documentation, Google, AI assistants);
   - the interview language.
   If the user gives a job offer or an existing guide, derive as much as you can from it and
   ask only about the gaps.

2. **Draft the scorecard first** (3 to 6 competencies), with a `levels` entry per score on the
   scale, each one observable ("explains the trade-off without being asked"), never a personal
   trait. Show it and let the user adjust weights before writing the rest.

3. **Write the plan.** Sections whose `minutes` add up to `durationMinutes`. Every competency
   must be covered by at least one question or exercise. For each question: `lookFor`,
   `redFlags` and at least one follow-up that makes the candidate go one level deeper into
   their own answer (these are also the best check against outside help). For exercises, a
   `reference` the candidate never sees, `hints` in order, and `twists` that test whether they
   understand their own solution.

4. **Rules and integrity.** Interviewer rules (hint policy, timing) and the allowed tools.

5. **Validate**: run `bun run guide validate guides/<id>.md` and fix every error and warning.
   (`extends` is resolved from the same folder.)
   Then `bun run guide show guides/<id>.md` prints the guide exactly as the coach will read it.
   To use it in the app, point the app's library folder (Settings → Library & reports) at this
   repository, or open the file from Prepare and Save it into the library.

## Ground rules for guide content

- Competencies and signals describe what a candidate says, writes, draws or does. Never
  personality, emotions, "culture fit" by background, age, accent, appearance, or anything
  else personal. Interviews in the EU fall under the AI Act's high-risk category for hiring:
  keep criteria job-related and explainable.
- Questions are the same for every candidate of the role, so results are comparable.
- Keep the Markdown body short: context the coach needs (team, stack, what "good" looks like
  here), not a copy of the job offer.
