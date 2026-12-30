/**
 * The files that teach an AI tool this project: `AGENTS.md`, and the
 * babylonjsmarket skill in both folders tools look in. A new project gets them;
 * `arcade agents` adds or refreshes them later.
 *
 * A file is only replaced when we know we wrote it: its contents match the
 * record we left, or a version we once shipped. Anything else is the person's.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** `.claude/` for Claude Code, `.agents/` for every other tool. */
const SKILL_DIRS = [".claude/skills/babylonjsmarket", ".agents/skills/babylonjsmarket"];
/** What we wrote, by hash, so a later run can tell our files from edited ones. */
const RECORD = ".agents/skills/babylonjsmarket/.arcade-agents.json";

/** SKILL.md and detect-packages.sh as shipped before there was a record (arcade 0.13.1 and older). */
const SHIPPED_BEFORE = new Set([
  "dc18129b6ce704cee16bc267776280fc6bb0400c96cb6c693561dc93ad5a0e40",
  "a897b51b4dfe4bc0669d2eed4ade1ec85d1ed42597f21ed613d0f0defa680697",
  "214bf3fc22faef205ccb4d65cedca7bb06669b49b255910c643b71b66f894a00",
  "eefd191e3f6776ed2dbe1fbc048e8ec3d47acbc1ca8c5cfd28691ea578b4dc9e",
  "b9b379921417dd6b222ea30b08fbaf5676394d2a277d80b73d5678328a260e61",
  "2382bec1d7ab48d3aa8e3a97bd32ce2c7614861040f43865e6007e31cee3ca02",
  "c8c33db25b86729ebe4c2fcb73c4a920db906773c0c668ffcea5f1cc35cee26d",
  "5afa2abc5d4619d79d91af315e0eaf3781ea899b8aeb98189bd9e1d8447142d3",
]);

export interface AgentFilesResult {
  /** Paths from the project root, `/` between folders. */
  added: string[];
  updated: string[];
  same: string[];
  /** Changed by a person, so left alone. */
  kept: string[];
  /** Guides we wrote before that no longer exist. */
  removed: string[];
  /** There is a CLAUDE.md that does not pull in AGENTS.md. */
  claudeMdNeedsImport: boolean;
}

/** Git on Windows checks files out with CRLF line endings. That is not an edit, so they hash the same. */
const hash = (data: Buffer): string =>
  createHash("sha256").update(data.toString("latin1").replaceAll("\r\n", "\n"), "latin1").digest("hex");

function filesIn(dir: string, prefix = ""): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesIn(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

/** Copy the skill at `payload` into the project at `root`. */
export function writeAgentFiles(root: string, payload: string, opts: { overwrite?: boolean } = {}): AgentFilesResult {
  const r: AgentFilesResult = { added: [], updated: [], same: [], kept: [], removed: [], claudeMdNeedsImport: false };

  const wanted = new Map<string, string>(); // project path → payload file
  for (const file of filesIn(payload)) {
    for (const dir of SKILL_DIRS) wanted.set(`${dir}/${file}`, path.join(payload, file));
  }
  if (fs.existsSync(path.join(payload, "AGENTS.md"))) wanted.set("AGENTS.md", path.join(payload, "AGENTS.md"));

  let record: Record<string, string> = {};
  try {
    record = (JSON.parse(fs.readFileSync(path.join(root, RECORD), "utf8")) as { files: Record<string, string> }).files;
  } catch {
    /* first run here */
  }
  const ours = (file: string, now: string) => record[file] === now || SHIPPED_BEFORE.has(now);
  const next: Record<string, string> = {};

  for (const [file, from] of wanted) {
    const to = path.join(root, file);
    const fresh = fs.readFileSync(from);
    const now = fs.existsSync(to) ? hash(fs.readFileSync(to)) : null;
    if (now === hash(fresh)) {
      r.same.push(file);
    } else if (now && !opts.overwrite && !ours(file, now)) {
      r.kept.push(file);
      continue;
    } else {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      (now ? r.updated : r.added).push(file);
    }
    next[file] = hash(fresh);
  }

  for (const [file, was] of Object.entries(record)) {
    const at = path.join(root, file);
    // Only inside our two folders, whatever the record says.
    if (wanted.has(file) || !SKILL_DIRS.some((d) => at.startsWith(path.join(root, d) + path.sep))) continue;
    if (!fs.existsSync(at) || hash(fs.readFileSync(at)) !== was) continue;
    fs.rmSync(at);
    r.removed.push(file);
  }

  fs.mkdirSync(path.dirname(path.join(root, RECORD)), { recursive: true });
  fs.writeFileSync(path.join(root, RECORD), `${JSON.stringify({ files: next }, null, 2)}\n`);

  const claudeMd = path.join(root, "CLAUDE.md");
  r.claudeMdNeedsImport = fs.existsSync(claudeMd) && !/@(\.\/)?AGENTS\.md/.test(fs.readFileSync(claudeMd, "utf8"));
  return r;
}

export const CLAUDE_MD_NOTE =
  "This project has a CLAUDE.md, so Claude Code will not read AGENTS.md by itself. Add this line to CLAUDE.md:\n  @AGENTS.md";

/** What `arcade agents` tells the person. */
export function agentFilesText(r: AgentFilesResult): string {
  const lines: string[] = [];
  const list = (title: string, files: string[]) => {
    if (files.length) lines.push(`${title}:`, ...files.map((f) => `  ${f}`));
  };
  list("Added", r.added);
  list("Updated", r.updated);
  list("Removed (no longer part of the skill)", r.removed);
  list("Left alone, because you changed them (use --overwrite to replace them)", r.kept);
  if (!lines.length) lines.push("The AI files are already up to date.");
  if (r.claudeMdNeedsImport) lines.push(CLAUDE_MD_NOTE);
  return lines.join("\n");
}
