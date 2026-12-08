// What changed when a pull request's head moved while it was open: the commits the user hadn't
// seen, as the files whose diff differs between the page they reviewed and the reloaded one.
// Pure, so it is tested.
import type { PrPage } from "../shared/contracts.ts";

export interface HeadChange {
  from: string;
  to: string;
  // Paths whose diff is new, gone or different, in the reloaded page's order (gone ones last).
  files: string[];
}

type Page = Pick<PrPage, "pr" | "files">;

export function headChange(seen: Page, now: Page): HeadChange | null {
  if (seen.pr.headSha === now.pr.headSha) return null;
  const before = new Map(seen.files.map((file) => [file.path, JSON.stringify(file.hunks)]));
  const files = now.files.filter((file) => before.get(file.path) !== JSON.stringify(file.hunks)).map((file) => file.path);
  const still = new Set(now.files.map((file) => file.path));
  for (const file of seen.files) if (!still.has(file.path)) files.push(file.path);
  return { from: seen.pr.headSha, to: now.pr.headSha, files };
}

export const shortSha = (sha: string) => sha.slice(0, 7);
