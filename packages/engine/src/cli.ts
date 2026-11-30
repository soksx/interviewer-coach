/**
 * Interview guide tools.
 *
 *   bun run guide validate <file...>   check guides and list what each contains
 *   bun run guide show <file>          print the guide exactly as the live coach reads it
 */
import { readFileSync } from "node:fs";
import { GuideError, guideQuestions, parseGuide, renderGuide } from "./guide.ts";

const [command, ...files] = process.argv.slice(2);

function load(file: string) {
  return parseGuide(readFileSync(file, "utf8"));
}

if (command === "validate" && files.length) {
  let failed = false;
  for (const file of files) {
    try {
      const g = load(file);
      const minutes = g.sections.reduce((n, s) => n + s.minutes, 0);
      const unused = g.competencies.filter((c) => !guideQuestions(g).some((q) => q.competencies.includes(c.id))).map((c) => c.id);
      console.log(`✓ ${file}: ${g.title}`);
      console.log(`  ${g.competencies.length} competencies, ${g.sections.length} sections, ${guideQuestions(g).length} questions, ${g.sections.filter((s) => s.exercise).length} exercises`);
      if (minutes !== g.durationMinutes) console.log(`  ! sections add up to ${minutes} min, durationMinutes is ${g.durationMinutes}`);
      if (unused.length) console.log(`  ! no question gives evidence for: ${unused.join(", ")}`);
    } catch (e) {
      failed = true;
      console.error(`✗ ${file}\n${e instanceof GuideError ? e.message : String(e)}`);
    }
  }
  process.exit(failed ? 1 : 0);
} else if (command === "show" && files[0]) {
  console.log(renderGuide(load(files[0])));
} else {
  console.log("Usage:\n  bun run guide validate <file...>\n  bun run guide show <file>");
  process.exit(command ? 1 : 0);
}
