# Interviewer Coach

A copilot for the person **running** a technical interview. It is an always-on-top, collapsible overlay that follows the interview against a guide you prepared beforehand. It keeps a timeline of who said what, follows the candidate's shared screen (code as it is written, diagrams), suggests the next question after each answer, collects integrity signals that may point to AI assistance, and drafts a scorecard report at the end.

It is the counterpart of [interview-coach](../interview-coach), which sits on the candidate's side. The shell is the same: Tauri overlay, capture, meeting detection, providers, speech-to-text, layout across displays. The domain is new.

## Run it

```bash
bun install
bun run dev                               # desktop app (Tauri); needs Rust, plus the Xcode command-line tools on macOS or MSVC build tools on Windows
bun run test                              # engine and interface unit tests
bun run guide validate guides/*.md        # check interview guides
bun run guide show guides/backend-senior.md   # print a guide exactly as the coach reads it
bun run eval                              # offline evals: plan tracking, voices, integrity heuristics
bun run eval -- --live                    # plus live insights and reports, judged (model calls; costs money)
```

Bring your own keys: a model provider key (insights, screen reading, report) and a Deepgram key (live transcription), in **Settings** or in the environment (see `.env.example`). Without a model provider the app runs in demo mode with canned output.

Shortcuts (Control+Shift on every system): `\` show/hide (`⌃⇧H` on macOS) · `Space` collapse · `S` read the shared screen now and mark the moment.

## The flow

1. **Prepare the guide** before the interview: a Markdown file with YAML front matter, holding the scorecard (competencies, weights, what each score means), the plan (sections, timing, questions with what to look for, follow-ups, exercises with a hidden reference solution), your rules, and what tools the candidate may use. Format: [`docs/guide-format.md`](docs/guide-format.md). Example: [`guides/backend-senior.md`](guides/backend-senior.md), which extends [`guides/base-technical.md`](guides/base-technical.md).
   With Claude Code, ask it to *"prepare an interview guide for …"*: the project skill (`.claude/skills/interview-guide`) asks only what it needs, drafts the scorecard first, writes the guide and validates it.
2. **Pick it from the library** in the app's Prepare tab (see [Library](#library-reusable-guides-and-report-templates)), and optionally paste or import the CV. "Read the CV" picks out claims worth verifying, each with a probing question, and gaps against the guide.
3. **Run the interview.** Press Start (or let meeting detection start it). The Live view shows, after each answer, what it showed (evidence for and against each competency) and the best next question in large amber text. Each voice appears as a chip you can name and give a role. Plan ticks off questions as they are asked and tracks time per section. Screen shows the candidate's code or diagram as it evolves. Type notes for the report at any time.
4. **Write the report** through a report template you choose and can edit: a score per competency on the guide's scale with timestamped evidence, strengths, concerns, integrity, coverage, a suggested decision, and any sections your template adds. Save it as Markdown or copy it. Saving it is the end of the interview: the transcript is then forgotten (see [What is kept](#what-is-kept)).

## Roles

Your microphone and the call's audio are transcribed separately (Deepgram), and on the call each voice is told apart by diarization ("Tell voices apart on the call" in Settings). Every voice becomes a **participant** with a name and a role:

| Role | Default for | Used for |
|---|---|---|
| **Interviewer** | the first voice on your microphone (named after "Your name" in Settings) | Their questions tick off the plan and close the previous answer. |
| **Candidate** | the first voice on the call | Their answers get insights, evidence and timing checks. |
| **Observer** | — | Transcribed only. |
| **Who is this?** | any further voice (a co-interviewer, a shadowing colleague) | Transcribed only, until you say who it is. |

When a new voice joins, the Live view asks who it is: type a name and pick a role. The chips stay there to rename or reassign anyone at any time, and the change applies retroactively: a colleague who asked a planned question before you identified them gets it ticked off, and the transcript the report is written from is relabelled ("Interviewer (Marta): …"). Without a microphone the app still follows the call, and questions can be ticked off by hand in Plan.

**Your microphone is one person: you.** Voice numbers on it are ignored, so your voice never splits into a second participant. Several people are told apart only on the call.

**Echo.** Without headphones, the candidate's voice comes back through your microphone. A mic line that matches what was just said on the call (same words, within 6 s) is dropped, whichever copy arrives first. While someone on the call is mid-sentence, your line waits until they finish: then it is either dropped as echo or added after their line, so an echo never closes the candidate's answer early. Repeating a few of their words back ("so, the dead letter queue: who got paged?") is yours, and is kept.

**Split voices.** Streaming diarization sometimes gives one person a second number mid-call. A new voice that starts right as a known voice stops is suggested as that person ("Probably Marta again"); a new voice whose first line is a question is suggested as the one interviewer already on the call. One click merges them: the turns move, the plan credits the questions, and that voice number goes to the same person from then on. Any voice can also be merged by hand ("Or the same person as…"). A statement from a new voice gets no guess: it may well be a new person.

## Vision: only the shared screen

The screen watcher captures **only the call window** (Google Meet in a browser tab, Zoom, Teams; found by the titles in `src-tauri/src/targets.json`), never your whole desktop, so your notes, this overlay and other apps are never read. A fingerprint is compared locally every 4 s; a capture is sent to the vision model only when the window changed and came to rest, every 15 s while code or a diagram is shared, and at least every 45 s. The model first decides whether a shared screen is visible at all: video tiles and the lobby are ignored.

From each read it extracts the legible code verbatim, the boxes and arrows of a diagram, and anything on the shared screen that suggests outside help. Code reads are compared line by line, so the Screen view shows how the code grew. Keep the call's tab in front in its browser window. "Read the shared screen from" in Settings can switch to a whole display when the share is popped out.

## Integrity signals

Signals are **things to check, never verdicts**: each one says what was observed and suggests how to verify it live (usually a follow-up that makes the candidate go one level deeper into their own answer or code).

| Source | Signal |
|---|---|
| Shared screen | An AI assistant or chat panel, a second window with a ready solution, notes with the answer (strong if it names an AI tool). Repeated sightings within two minutes are reported once. |
| Code growth | A block of 12+ lines and 300+ characters appearing between two reads, faster than about 600 characters a minute, without the view scrolling. |
| Timing | Three or more answers that start after a 7 s+ silence and then come out long and complete. |
| Answers | The live model's concern about a specific answer (for example, it cannot be explained one level deeper). |

Signals the guide's `integrity.allowed` covers (documentation, say) are not raised. Hidden overlays on the candidate's machine are by design invisible in their screen share, which is why the timing, code-growth and follow-up checks exist.

## Library: reusable guides and report templates

Guides and report templates are files in a library folder: `guides/` and `report-templates/`. It starts in the app's data folder with the bundled examples; point **Settings → Library & reports → Library folder** at a shared repository to reuse them across the team (this repository's `guides/` folder works as is).

- **Guides.** Prepare lists the library's guides. Edit one in place and Save, or **Save as new** with a new id to start a guide from an existing one. Import a guide file from anywhere, then Save it into the library.
- **Base guides.** A guide can `extends: <id>` another one. Objects merge key by key, lists are replaced, notes from both are kept. A base marked `abstract: true` holds what a family of guides shares (scale, rules, allowed tools, integrity, company notes) and is not run on its own. See `guides/base-technical.md`.
- **Report templates.** Markdown with `{{placeholders}}` (a small Mustache subset: values, `{{#list}}…{{/list}}`, `{{^empty}}…{{/empty}}`). The front matter can declare extra **sections** with instructions: the report model writes them, and the template places them as `{{sections.<id>}}`, for example a two-line summary for the hiring committee, or a section your ATS expects. Report → Edit template shows a live preview against the current report; Save, or Save as new. The default template is in `packages/engine/src/template.ts`; the available fields are built by `reportView` in `report.ts`.

## What is kept

Nothing of the interview itself is written to disk. The transcript, screen reads and notes live in memory while the interview runs. The report is the only output, written where you save it; with **Forget the interview after saving the report** on (the default), everything else is dropped from memory as soon as you save it, and the report can no longer be redrafted. New interview and quitting drop it too. What stays on this machine are your settings, the library (guides and templates), and the preparation for the next interview (the guide being edited, the pasted CV and its brief, in the app's local storage until you replace them; the brief has a Clear button).

## Fairness and the law

Using AI in hiring is high-risk under the EU AI Act, and inferring emotions in a workplace context is prohibited. The prompts are built accordingly: the coach judges only what the candidate says, writes, draws or does against the guide's job-related competencies, never tone of voice, emotions, accent, or personal characteristics; integrity concerns are signals with alternatives; the report is a draft that the interviewer reviews and owns. Tell candidates that the interview is transcribed and assisted by AI, and follow your company's policy on consent and retention. Nothing is stored outside this machine except what is sent to the model and speech-to-text providers you configure.

## Layout

| Path | What it is |
|---|---|
| `packages/engine` | All interview logic in TypeScript: guide format (`guide.ts`), `InterviewSession` (`session.ts`), plan tracking (`plan.ts`), code growth (`code.ts`), integrity heuristics (`integrity.ts`), report schema and Markdown (`report.ts`), prompts, model providers, speech-to-text. |
| `apps/desktop` | Tauri 2 + React overlay. Rust side: window, capture exclusion, system-audio and microphone capture, call-window and display capture, meeting detection, settings. |
| `guides/` | Interview guides (also the bundled library seed). |
| `evals` | Scenario replays, suites, judge, thresholds. |
| `.claude/skills/interview-guide` | Claude Code skill that prepares guides with you. |

The per-OS structure, the look (shadcn/ui on Tailwind v4, Liquid Glass on macOS), stream-safe capture exclusion, display placement and providers work as in interview-coach; see that project's README. Stream-safe matters here too: when you share your own screen (to show an exercise, say), the overlay stays out of it.

### Models

| Tier | Default | Used for |
|---|---|---|
| fast | `claude-haiku-5-5` | live insights after each answer, shared-screen reading |
| smart | `claude-opus-5-5` | CV brief, report |

The guide and the candidate brief form a cached context block, so each live insight sends only the plan status, the recent conversation and the answer.

### Languages

The interface is in English or Spanish (`apps/desktop/src/i18n/`). Insights and the report are written in the app language; suggested questions are in the interview language, which comes from the guide (`language:`) unless Settings overrides it.

## Evals

Scripted interviews in `evals/datasets/scenarios/` are replayed through the same `InterviewSession` the app uses, on a fake clock: each line starts at its timestamp and is spoken at about 150 words a minute, voices are named when the scenario says so, and shared-screen readings are fed as the vision model would report them.

| Suite | Calls models | Measures |
|---|---|---|
| `plan` | no | Planned questions recognised when asked (recall, precision), including by a co-interviewer identified later; the section the interview ends in. |
| `voices` | no | After naming, reassigning and merging voices, every turn carries its participant's role; echo removed; your own lines kept; split voices suggested as the right person. |
| `integrity` | no | Timing, code-burst and shared-screen signals raised when they should be and quiet otherwise (precision, recall). |
| `insight` | yes | After each answer: the expected evidence appears; a judge (smart model) rates the next question's relevance and the evidence's accuracy (1-5) and checks fairness; first-token latency. |
| `report` | yes | Scores within the expected range per competency, integrity assessment, decision, every evidence quote grounded in something said or shown near its timestamp, and no judgement of the person. |

Scenarios: `honest-strong` (no signals, strong scores), `assisted-candidate` (long silences before polished answers, a pasted solution, a ChatGPT panel on screen, a failed follow-up), `panel-co-interviewer` (a colleague on the call asks a planned question before being identified), `panel-voice-split` (the candidate echoing into your microphone, a co-interviewer split into two voice numbers and merged, an observer joining). Lines can overlap in time, and interim results stream every 2 s as Deepgram sends them. Add one by writing a JSON file with a `timeline` and `expect`; the schema is `evals/src/scenario.ts`.

`bun run eval` runs the offline suites (also in CI); `bun run eval -- --live` adds the live ones, with models from `COACH_PROVIDER`, `COACH_FAST_MODEL`, `COACH_SMART_MODEL` and the provider's key. Results are saved under `evals/runs/` and checked against `evals/thresholds.json`; a failed threshold exits non-zero. Vision itself (reading a real screenshot) is not evaluated yet.

## Next

- Vision evals: screenshots of coding pads and whiteboards (with and without an AI panel) through `observeScreen`.
- More scenarios, in Spanish too, from real (consented, anonymised) interviews.
