// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentFilesText, writeAgentFiles } from './agents';

let dir: string, root: string, payload: string;
const put = (base: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
  fs.writeFileSync(path.join(base, file), text);
};
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const SKILL = '.claude/skills/babylonjsmarket';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcade-agents-'));
  [root, payload] = [path.join(dir, 'game'), path.join(dir, 'payload')];
  fs.mkdirSync(root);
  put(payload, 'SKILL.md', 'skill 1');
  put(payload, 'AGENTS.md', 'agents 1');
  put(payload, 'references/events.md', 'events 1');
});
afterEach(() => fs.rmSync(dir, { recursive: true }));

describe('writeAgentFiles', () => {
  it('adds AGENTS.md and the whole skill to both folders, and no CLAUDE.md', () => {
    const r = writeAgentFiles(root, payload);
    expect(r.added).toHaveLength(7);
    expect(read('AGENTS.md')).toBe('agents 1');
    for (const d of ['.claude', '.agents']) expect(read(`${d}/skills/babylonjsmarket/references/events.md`)).toBe('events 1');
    expect(fs.existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
    expect(r.claudeMdNeedsImport).toBe(false);
  });

  it('changes nothing the second time', () => {
    writeAgentFiles(root, payload);
    const r = writeAgentFiles(root, payload);
    expect(r.same).toHaveLength(7);
    expect(agentFilesText(r)).toBe('The AI files are already up to date.');
  });

  it('refreshes its own files and leaves edited ones alone, run after run', () => {
    writeAgentFiles(root, payload);
    put(root, 'AGENTS.md', 'my rules');
    put(root, `${SKILL}/SKILL.md`, 'my skill');
    put(payload, 'AGENTS.md', 'agents 2');
    put(payload, 'SKILL.md', 'skill 2');
    for (let i = 0; i < 2; i++) {
      const r = writeAgentFiles(root, payload);
      expect(r.kept.sort()).toEqual([`${SKILL}/SKILL.md`, 'AGENTS.md']);
      // The skill keeps its own copy of AGENTS.md, and nobody edited those.
      expect(r.updated.sort()).toEqual(i ? [] : [
        '.agents/skills/babylonjsmarket/AGENTS.md', '.agents/skills/babylonjsmarket/SKILL.md', `${SKILL}/AGENTS.md`,
      ]);
      expect(agentFilesText(r)).toContain('--overwrite');
    }
    expect(read('AGENTS.md')).toBe('my rules');
    expect(read(`${SKILL}/SKILL.md`)).toBe('my skill');
    expect(read('.agents/skills/babylonjsmarket/SKILL.md')).toBe('skill 2');

    expect(writeAgentFiles(root, payload, { overwrite: true }).updated.sort()).toEqual([`${SKILL}/SKILL.md`, 'AGENTS.md']);
    expect(read('AGENTS.md')).toBe('agents 2');
  });

  it('does not take Windows line endings for an edit', () => {
    put(payload, 'AGENTS.md', 'one\ntwo\n');
    writeAgentFiles(root, payload);
    put(root, 'AGENTS.md', 'one\r\ntwo\r\n'); // a fresh clone with core.autocrlf
    expect(writeAgentFiles(root, payload)).toMatchObject({ kept: [], updated: [] });
    put(payload, 'AGENTS.md', 'one\ntwo\nthree\n');
    expect(writeAgentFiles(root, payload).updated).toContain('AGENTS.md');
    put(root, 'AGENTS.md', 'one\r\nmine\r\n');
    expect(writeAgentFiles(root, payload).kept).toEqual(['AGENTS.md']);
  });

  it("does not touch an AGENTS.md the person had before we came", () => {
    put(root, 'AGENTS.md', 'mine');
    expect(writeAgentFiles(root, payload).kept).toEqual(['AGENTS.md']);
    expect(read('AGENTS.md')).toBe('mine');
  });

  it('knows a skill file an older arcade shipped, which left no record', () => {
    // detect-packages.sh has not changed since the first release.
    const shipped = path.resolve(__dirname, '../../.claude-payload/skills/babylonjsmarket/scripts/detect-packages.sh');
    put(root, `${SKILL}/scripts/detect-packages.sh`, fs.readFileSync(shipped, 'utf8'));
    put(payload, 'scripts/detect-packages.sh', 'new script');
    const r = writeAgentFiles(root, payload);
    expect(r.updated).toEqual([`${SKILL}/scripts/detect-packages.sh`]);
  });

  it('removes a guide that is gone from the skill, unless it was edited', () => {
    writeAgentFiles(root, payload);
    fs.rmSync(path.join(payload, 'references/events.md'));
    put(root, `${SKILL}/references/events.md`, 'my notes');
    const r = writeAgentFiles(root, payload);
    expect(r.removed).toEqual(['.agents/skills/babylonjsmarket/references/events.md']);
    expect(read(`${SKILL}/references/events.md`)).toBe('my notes');
    expect(agentFilesText(r)).toContain('Removed');
  });

  it('never removes a file outside its folders, whatever the record says', () => {
    put(dir, 'precious.txt', '');
    const empty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    put(root, '.agents/skills/babylonjsmarket/.arcade-agents.json', JSON.stringify({ files: { '../precious.txt': empty } }));
    expect(writeAgentFiles(root, payload).removed).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'precious.txt'))).toBe(true);
  });

  it('points at @AGENTS.md when a CLAUDE.md would hide it', () => {
    put(root, 'CLAUDE.md', '# Mine');
    expect(agentFilesText(writeAgentFiles(root, payload))).toContain('  @AGENTS.md');
    expect(read('CLAUDE.md')).toBe('# Mine');
    put(root, 'CLAUDE.md', '# Mine\n@AGENTS.md\n');
    expect(writeAgentFiles(root, payload).claudeMdNeedsImport).toBe(false);
  });

  it('works with a skill that has no AGENTS.md', () => {
    fs.rmSync(path.join(payload, 'AGENTS.md'));
    writeAgentFiles(root, payload);
    expect(fs.existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
  });
});
