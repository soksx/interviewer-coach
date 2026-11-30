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
```

Bring your own keys: a model provider key (insights, screen reading, report) and a Deepgram key (live transcription), in **Settings** or in the environment (see `.env.example`). Without a model provider the app runs in demo mode with canned output.

Shortcuts (Control+Shift on every system): `\` show/hide (`⌃⇧H` on macOS) · `Space` collapse · `S` read the shared screen now and mark the moment.

## The flow

1. **Prepare the guide** before the interview: a Markdown file with YAML front matter, holding the scorecard (competencies, weights, what each score means), the plan (sections, timing, questions with what to look for, follow-ups, exercises with a hidden reference solution), your rules, and what tools the candidate may use. Format: [`docs/guide-format.md`](docs/guide-format.md). Example: [`guides/backend-senior.md`](guides/backend-senior.md).
   With Claude Code, ask it to *"prepare an interview guide for …"*: the project skill (`.claude/skills/interview-guide`) asks only what it needs, drafts the scorecard first, writes the guide and validates it.
2. **Prepare the candidate** (optional) in the app's Prepare tab: open the guide, paste or import the CV. "Read the CV" picks out claims worth verifying, each with a probing question, and gaps against the guide.
3. **Run the interview.** Press Start (or let meeting detection start it). The Live view shows, after each answer, what it showed (evidence for and against each competency) and the best next question in large amber text. Plan ticks off questions as you ask them and tracks time per section. Screen shows the candidate's code or diagram as it evolves. Type notes for the report at any time.
4. **Write the report.** After the interview, Report drafts the scorecard: a score per competency on the guide's scale, with timestamped quotes as evidence, strengths, concerns, an integrity section, coverage of the plan, and a suggested decision. Save it as Markdown or copy it.

## Roles

| Source | Speaker | Used for |
|---|---|---|
| System audio (the call) | **Candidate** | Answers: insights, evidence, timing signals |
| Your microphone | **Interviewer** (you) | Which planned questions were asked, where the interview is in the plan |

Each side is transcribed separately (Deepgram), so roles never need guessing. Without a microphone the app still follows the candidate, and questions can be ticked off by hand in Plan. A panel interview with several interviewers on the call would put their voices on the candidate's side; diarization is a planned improvement.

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

## Fairness and the law

Using AI in hiring is high-risk under the EU AI Act, and inferring emotions in a workplace context is prohibited. The prompts are built accordingly: the coach judges only what the candidate says, writes, draws or does against the guide's job-related competencies, never tone of voice, emotions, accent, or personal characteristics; integrity concerns are signals with alternatives; the report is a draft that the interviewer reviews and owns. Tell candidates that the interview is transcribed and assisted by AI, and follow your company's policy on consent and retention. Nothing is stored outside this machine except what is sent to the model and speech-to-text providers you configure.

## Layout

| Path | What it is |
|---|---|
| `packages/engine` | All interview logic in TypeScript: guide format (`guide.ts`), `InterviewSession` (`session.ts`), plan tracking (`plan.ts`), code growth (`code.ts`), integrity heuristics (`integrity.ts`), report schema and Markdown (`report.ts`), prompts, model providers, speech-to-text. |
| `apps/desktop` | Tauri 2 + React overlay. Rust side: window, capture exclusion, system-audio and microphone capture, call-window and display capture, meeting detection, settings. |
| `guides/` | Interview guides. |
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

## Next

- Evals: scripted interviews (transcript + screen captures) replayed through `InterviewSession`, measuring plan tracking, insight quality, integrity precision and recall, and report grounding.
- Diarization for panel interviews.
- Persisting the interview to disk as it happens, so a crash never loses one.
