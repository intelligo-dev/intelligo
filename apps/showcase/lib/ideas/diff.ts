/**
 * A line diff of two card serializations, for the version history. Cards
 * are a few hundred lines at most, so a plain LCS table is fine.
 */

export type DiffLine = {
  id: string;
  type: "added" | "removed" | "context";
  oldLine?: number;
  newLine?: number;
  content: string;
};

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0)
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] =
        a[i] === b[j]
          ? lcs[i + 1]![j + 1]! + 1
          : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      lines.push({
        id: `c${i}-${j}`,
        type: "context",
        oldLine: i + 1,
        newLine: j + 1,
        content: a[i]!,
      });
      i++;
      j++;
    } else if (i < n && (j === m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      // A changed line reads as the old one, then the new.
      lines.push({
        id: `r${i}`,
        type: "removed",
        oldLine: i + 1,
        content: a[i]!,
      });
      i++;
    } else {
      lines.push({
        id: `a${j}`,
        type: "added",
        newLine: j + 1,
        content: b[j]!,
      });
      j++;
    }
  }
  return lines;
}

/** Only the changed lines and `context` lines around each change. */
export function hunks(lines: DiffLine[], context = 2): DiffLine[] {
  const keep = new Set<number>();
  lines.forEach((line, index) => {
    if (line.type === "context") return;
    for (let k = index - context; k <= index + context; k++) keep.add(k);
  });
  return lines.filter((_, index) => keep.has(index));
}
