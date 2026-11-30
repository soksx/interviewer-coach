---
id: backend-senior
title: Senior Backend Engineer, technical interview
role: Senior Backend Engineer
seniority: Senior
language: en
durationMinutes: 60

scale:
  min: 1
  max: 4
  labels: [Strong no, Lean no, Lean yes, Strong yes]

competencies:
  - id: problem-solving
    name: Problem solving
    weight: 3
    description: Breaks an unfamiliar problem down, finds a working approach and improves it.
    levels:
      - Needs the approach given; stuck without hints.
      - Finds a brute-force approach; needs help to improve it.
      - Finds a good approach alone and can explain its trade-offs.
      - Compares several approaches, picks one with clear reasons, spots edge cases early.
    strong: [asks clarifying questions before coding, states complexity unprompted, tests with edge cases]
    weak: [jumps into code without a plan, cannot say why the solution works]
  - id: coding
    name: Code quality
    weight: 2
    description: Writes correct, readable code and debugs it methodically.
    levels:
      - Code does not run or is not theirs to explain.
      - Works with significant help; hard to read.
      - Correct and readable; minor issues.
      - Clean, idiomatic, tested; debugs calmly.
  - id: system-design
    name: System design
    weight: 3
    description: Designs a service that meets the requirements and reasons about scale and failure.
    levels:
      - No coherent design.
      - Boxes without reasons; misses key requirements.
      - Sound design; handles the main failure modes.
      - Drives the discussion; quantifies; clear trade-offs and evolution path.
  - id: ownership
    name: Ownership and experience
    weight: 2
    description: Has owned production systems end to end; learns from incidents.
    levels:
      - Only describes tasks given to them.
      - Some ownership; vague on decisions and outcomes.
      - Clear ownership with concrete decisions and results.
      - Led technical direction; measurable impact; reflects on mistakes.

sections:
  - id: intro
    title: Introduction and experience
    minutes: 10
    goals: [Put the candidate at ease, verify the strongest CV claim]
    questions:
      - ask: Walk me through a system you owned in production and the hardest decision you made on it.
        competencies: [ownership, system-design]
        lookFor: [their own decision, not the team's, alternatives considered, numbers]
        redFlags: [only "we", cannot say what they would do differently]
        followUps:
          - What would you change if you built it again today?
          - How did you know it was working in production?
      - ask: Tell me about an incident you were part of. What happened and what changed afterwards?
        competencies: [ownership]
        lookFor: [timeline, root cause, a lasting fix]

  - id: coding
    title: Live coding
    minutes: 25
    goals: [See how they think, not only whether they finish]
    exercise:
      kind: code
      title: Rate limiter
      prompt: >
        Implement a rate limiter that allows at most N requests per user in any sliding
        window of W seconds. allow(userId, timestamp) returns true or false.
      reference: >
        Per-user deque of timestamps; drop entries older than timestamp - W; allow if size < N.
        O(1) amortised. Follow-up: sliding-window counter or token bucket to bound memory.
      hints:
        - What do you need to remember about each user?
        - When can you forget an old request?
      twists:
        - Now millions of users, most idle. What happens to memory?
        - Two servers share the limit. What changes?
    questions:
      - ask: Before you start, how are you thinking about it?
        competencies: [problem-solving]
        lookFor: [clarifies sliding versus fixed window, names a data structure]
      - ask: What is the time and memory cost of your solution?
        competencies: [problem-solving, coding]

  - id: design
    title: System design
    minutes: 20
    goals: [Scale the coding exercise into a distributed service]
    exercise:
      kind: design
      title: Distributed rate limiting service
      prompt: Design a rate limiting service used by 50 API servers, 100k requests per second.
      reference: >
        Central store (Redis) with atomic scripts or sliding-window counters; local token
        buckets with periodic sync to cut latency; fail-open versus fail-closed; hot keys;
        per-tenant configuration; observability.
    questions:
      - ask: Where does the state live, and what happens when that store is slow or down?
        competencies: [system-design]
        lookFor: [fail-open versus fail-closed reasoning, timeouts, local fallback]
      - ask: How would you roll out a change to the limits without an outage?
        competencies: [system-design, ownership]

  - id: close
    title: Candidate questions
    minutes: 5
    questions:
      - ask: What questions do you have for me?
        competencies: []

rules:
  - Do not give a hint before the candidate has been stuck for about three minutes, and log every hint given.
  - Ask the candidate to think aloud during the coding exercise.
  - Keep each section within its time; move on even when unfinished.

integrity:
  allowed: [official language documentation, the exercise statement]
  watchFor:
    - AI assistants or chat windows on the shared screen
    - Code appearing in large blocks instead of being typed
    - Answers that cannot be explained one level deeper
---

# Notes for the coach

The team owns the public API gateway. Real-world experience with Redis, rate limiting or
API gateways is a plus, but a strong candidate without it should still do well on the design.

Candidates share their screen in Google Meet and code in CoderPad. Typing slowly is normal;
what matters is whether they can explain each part of their code.
