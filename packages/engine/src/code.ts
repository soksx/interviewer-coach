/**
 * Follows the code on the shared screen over time. Each screen read gives the legible code; this
 * compares it with the previous read of the same file to see how the code grew: steadily, as
 * when someone types, or in one large jump, as when someone pastes.
 */

export interface CodeSnapshot {
  at: number;
  /** What is on screen, as named by the screen reader (stable while the same task is shown). */
  title: string;
  language: string;
  text: string;
  lines: number;
  /** Lines added and removed since the previous snapshot of the same title. */
  added: number;
  removed: number;
  addedChars: number;
  /** ms since the previous snapshot of the same title; 0 for the first one. */
  sincePrevMs: number;
}

export interface PasteJudgement {
  /** A large block appeared at once, without the rest of the view changing. */
  burst: boolean;
  /** Characters per minute added since the previous read. */
  charsPerMinute: number;
}

/** A jump this large between two reads is more than someone types in that time. */
const BURST_LINES = 12;
const BURST_CHARS = 300;
/** Fast careful typing is around 200-300 characters a minute for code. */
const BURST_CPM = 600;

const normalize = (line: string) => line.trim().replace(/\s+/g, " ");

function meaningfulLines(text: string): string[] {
  return text.split("\n").map(normalize).filter(Boolean);
}

/** Lines of `a` and `b` that are kept, as a longest common subsequence length. */
function lcs(a: string[], b: string[]): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(row[j]!, row[j - 1]!);
      prev = tmp;
    }
  }
  return row[b.length]!;
}

export function diffCode(before: string, after: string): { added: number; removed: number; addedChars: number } {
  const a = meaningfulLines(before);
  const b = meaningfulLines(after);
  const kept = lcs(a, b);
  const keptSet = new Set(a);
  const addedChars = b.filter((l) => !keptSet.has(l)).reduce((n, l) => n + l.length, 0);
  return { added: b.length - kept, removed: a.length - kept, addedChars };
}

export function judgePaste(s: CodeSnapshot): PasteJudgement {
  const minutes = Math.max(s.sincePrevMs, 1000) / 60_000;
  const charsPerMinute = Math.round(s.addedChars / minutes);
  // Scrolling or switching files replaces the view: many lines go as many arrive. Not a paste.
  const replacedView = s.removed >= s.added * 0.5;
  const burst = s.sincePrevMs > 0 && !replacedView && s.added >= BURST_LINES && s.addedChars >= BURST_CHARS && charsPerMinute >= BURST_CPM;
  return { burst, charsPerMinute };
}

export class CodeTracker {
  readonly snapshots: CodeSnapshot[] = [];
  /**
   * When each title was last read, changed or not. A jump is timed from the last read that still
   * showed the old code, not from the last change: otherwise code that sat unchanged for minutes
   * and then appeared in one block would look like slow typing.
   */
  private lastSeen = new Map<string, number>();

  /** Records what is on screen; returns the snapshot, or null when nothing changed. */
  observe(at: number, title: string, language: string, text: string): CodeSnapshot | null {
    if (!text.trim()) return null;
    const previous = [...this.snapshots].reverse().find((s) => s.title === title);
    const seenAt = this.lastSeen.get(title);
    this.lastSeen.set(title, at);
    const diff = previous ? diffCode(previous.text, text) : { added: meaningfulLines(text).length, removed: 0, addedChars: 0 };
    if (previous && diff.added === 0 && diff.removed === 0) return null;
    const snapshot: CodeSnapshot = {
      at,
      title,
      language,
      text,
      lines: meaningfulLines(text).length,
      ...diff,
      sincePrevMs: previous ? at - (seenAt ?? previous.at) : 0,
    };
    this.snapshots.push(snapshot);
    return snapshot;
  }

  clear(): void {
    this.snapshots.length = 0;
    this.lastSeen.clear();
  }

  /** The last snapshot of each title: the code as it was left. */
  latest(): CodeSnapshot[] {
    const byTitle = new Map<string, CodeSnapshot>();
    for (const s of this.snapshots) byTitle.set(s.title, s);
    return [...byTitle.values()];
  }
}
