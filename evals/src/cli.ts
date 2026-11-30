/**
 * Evals for the interviewer copilot.
 *
 *   bun run eval                     offline suites: plan, voices, integrity (no API calls)
 *   bun run eval -- --live           also insight and report (model calls; costs money)
 *   bun run eval -- plan integrity   only these suites
 *   bun run eval -- --scenario assisted-candidate
 *
 * Each run is saved to evals/runs/ and checked against evals/thresholds.json; a failed
 * threshold exits non-zero.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { liveLlm } from "./llm.ts";
import { loadScenarios } from "./scenario.ts";
import { insightSuite, integritySuite, planSuite, reportSuite, voicesSuite, type SuiteResult } from "./suites.ts";

const args = process.argv.slice(2);
const live = args.includes("--live");
const scenarioIds = args.flatMap((a, i) => (args[i - 1] === "--scenario" ? [a] : []));
const OFFLINE = ["plan", "voices", "integrity"];
const LIVE = ["insight", "report"];
const named = args.filter((a) => !a.startsWith("--") && !scenarioIds.includes(a));
const suites = named.length ? named : live ? [...OFFLINE, ...LIVE] : OFFLINE;
for (const s of suites) if (![...OFFLINE, ...LIVE].includes(s)) throw new Error(`Unknown suite ${s}. Suites: ${[...OFFLINE, ...LIVE].join(", ")}`);

const here = new URL("..", import.meta.url).pathname;
const thresholds = JSON.parse(readFileSync(join(here, "thresholds.json"), "utf8")) as Record<string, number>;
const scenarios = loadScenarios(scenarioIds);
console.log(`${scenarios.length} scenarios: ${scenarios.map((s) => s.id).join(", ")}\n`);

const results: Record<string, SuiteResult> = {};
const needsModel = suites.some((s) => LIVE.includes(s));
const model = needsModel ? liveLlm() : null;
if (model) console.log(`models: fast ${model.fast}, smart ${model.smart}\n`);

for (const suite of suites) {
  const started = performance.now();
  if (suite === "plan") results.plan = await planSuite(scenarios);
  if (suite === "voices") results.voices = await voicesSuite(scenarios);
  if (suite === "integrity") results.integrity = await integritySuite(scenarios);
  if (suite === "insight") {
    const { replays, ...r } = await insightSuite(scenarios, model!.llm);
    results.insight = r;
    if (suites.includes("report")) {
      results.report = await reportSuite(scenarios, model!.llm, replays);
    }
  }
  if (suite === "report" && !results.report) results.report = await reportSuite(scenarios, model!.llm);
  const r = results[suite];
  if (!r) continue;
  console.log(`${suite} (${Math.round(performance.now() - started)} ms)`);
  for (const [name, value] of Object.entries(r.metrics)) {
    const key = `${suite}.${name}`;
    const min = thresholds[key];
    const pass = min === undefined || value >= min;
    const shown = Number.isNaN(value) ? "n/a" : value > 5 ? Math.round(value).toString() : value.toFixed(2);
    console.log(`  ${pass ? "✓" : "✗"} ${name.padEnd(18)} ${shown.padStart(6)}${min !== undefined ? `  (≥ ${min})` : ""}`);
  }
  for (const n of r.notes.slice(0, 12)) console.log(`    · ${n}`);
  if (r.notes.length > 12) console.log(`    · … ${r.notes.length - 12} more`);
  console.log();
}

const failed = Object.entries(results).flatMap(([suite, r]) =>
  Object.entries(r.metrics).filter(([name, v]) => thresholds[`${suite}.${name}`] !== undefined && !(v >= thresholds[`${suite}.${name}`]!)).map(([name]) => `${suite}.${name}`),
);
const runs = join(here, "runs");
mkdirSync(runs, { recursive: true });
const file = join(runs, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify({ suites, scenarios: scenarios.map((s) => s.id), live, models: model && { fast: model.fast, smart: model.smart }, results }, null, 2));
console.log(failed.length ? `✗ below threshold: ${failed.join(", ")}` : "✓ all thresholds met");
console.log(`saved ${file}`);
process.exit(failed.length ? 1 : 0);
