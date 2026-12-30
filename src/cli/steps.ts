/** The steps `arcade play` runs, from `--do "..."` or a `--script` file. */
import { keyInfo } from "../testing/keys.js";

export type Step =
  | { wait: number }
  | { hold: string; seconds: number }
  | { press: string }
  | { click: [number, number] };

/** The person typed something we cannot run: exit 2. */
export class UsageError extends Error {}

const FORMS = 'Steps are: wait 1; hold KeyD 1.5; press Space; click 640 400';

function seconds(value: unknown, where: string): number {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
    throw new UsageError(`${where}: expected a number of seconds. ${FORMS}`);
  }
  return n;
}

function key(value: unknown, where: string): string {
  if (typeof value === "string" && keyInfo(value)) return value;
  throw new UsageError(
    `${where}: "${String(value)}" is not a key code. Use browser names such as KeyD, ArrowLeft, Space, Digit1.`,
  );
}

function point(x: unknown, y: unknown, where: string): [number, number] {
  const at = [x, y].map((v) => (typeof v === "string" && v.trim() ? Number(v) : v)) as [number, number];
  if (!at.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new UsageError(`${where}: expected x and y in pixels. ${FORMS}`);
  }
  return at;
}

/** `"wait 1; hold KeyD 1.5"` → steps. */
export function parseSteps(text: string): Step[] {
  const steps: Step[] = [];
  for (const part of text.split(";").map((s) => s.trim()).filter(Boolean)) {
    const [verb, ...args] = part.split(/\s+/);
    const where = `"${part}"`;
    const takes = { wait: 1, hold: 2, press: 1, click: 2 }[verb];
    if (takes === undefined) throw new UsageError(`${where}: no step called "${verb}". ${FORMS}`);
    if (args.length !== takes) throw new UsageError(`${where}: "${verb}" takes ${takes} value(s). ${FORMS}`);
    if (verb === "wait") steps.push({ wait: seconds(args[0], where) });
    else if (verb === "hold") steps.push({ hold: key(args[0], where), seconds: seconds(args[1], where) });
    else if (verb === "press") steps.push({ press: key(args[0], where) });
    else steps.push({ click: point(args[0], args[1], where) });
  }
  return steps;
}

/** The contents of a `--script` file → steps. */
export function parseScript(json: string): Step[] {
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch (e) {
    throw new UsageError(`The script file is not valid JSON: ${(e as Error).message}`);
  }
  if (!Array.isArray(list)) throw new UsageError('The script file must be a list: [{ "wait": 1 }, { "press": "Space" }]');
  return list.map((raw, i): Step => {
    const where = `step ${i + 1}`;
    const s = (raw ?? {}) as Record<string, unknown>;
    if ("wait" in s) return { wait: seconds(s.wait, where) };
    if ("hold" in s) return { hold: key(s.hold, where), seconds: seconds(s.seconds, where) };
    if ("press" in s) return { press: key(s.press, where) };
    if ("click" in s) {
      const [x, y] = Array.isArray(s.click) ? s.click : [];
      return { click: point(x, y, where) };
    }
    throw new UsageError(`${where}: expected "wait", "hold", "press" or "click", got ${JSON.stringify(raw)}`);
  });
}
