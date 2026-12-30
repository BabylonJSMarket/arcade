// @vitest-environment node
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureDom, NO_JSDOM, servePublic, stubBrowser } from './dom';

describe('a page in plain Node', () => {
  it('says how to install jsdom when it is missing', async () => {
    expect(typeof document).toBe('undefined');
    await expect(ensureDom(async () => { throw new Error('Cannot find package'); })).rejects.toThrow(NO_JSDOM);
    expect(NO_JSDOM).toContain('npm install -D jsdom');
  });

  describe('once there is one', () => {
    beforeAll(async () => {
      await ensureDom();
      stubBrowser(800, 600);
      stubBrowser(1280, 720);
    });

    it('is a single page on the globals', async () => {
      const first = document;
      await ensureDom(async () => { throw new Error('not asked again'); });
      expect(document).toBe(first);
      expect(document.createElement('div')).toBeInstanceOf(HTMLElement);
      expect(window.innerWidth).toBe(1280);
      expect(navigator.userAgent).toContain('jsdom');
      localStorage.setItem('a', '1');
      expect(window.localStorage.getItem('a')).toBe('1');
    });

    it('hears events on the window, by either spelling', () => {
      const heard = vi.fn();
      addEventListener('keydown', heard);
      window.addEventListener('keydown', heard);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', bubbles: true }));
      expect(heard).toHaveBeenCalledTimes(1);
      removeEventListener('keydown', heard);
    });

    it('turns a throwing listener into console.error, and a jsdom gap into a warning', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const boom = () => { throw new Error('boom'); };
      window.addEventListener('click', boom);
      window.dispatchEvent(new MouseEvent('click'));
      window.removeEventListener('click', boom);
      expect(String(error.mock.calls[0][0])).toContain('boom');
      window.alert('hi');
      expect(warn.mock.calls[0][0]).toMatch(/not implemented/i);
      error.mockRestore();
      warn.mockRestore();
    });

    it('lets a HUD paint, a sound play and a pointer lock, with no effect', async () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'red';
      ctx.fillRect(0, 0, 1, 1);
      ctx.createLinearGradient(0, 0, 1, 1).addColorStop(0, 'red');
      ctx.createRadialGradient(0, 0, 0, 1, 1, 1).addColorStop(0, 'red');
      expect(ctx.measureText('hi').width).toBeGreaterThan(0);
      expect(ctx.getImageData(0, 0, 2, 2).data).toHaveLength(16);
      expect(ctx.createImageData(1, 1).data).toHaveLength(4);
      expect(canvas.getContext('webgl2')).toBeNull();
      expect(canvas.toDataURL()).toMatch(/^data:/);
      const sound = document.createElement('audio');
      await sound.play();
      sound.pause();
      sound.load();
      canvas.requestPointerLock();
      new ResizeObserver(() => {}).observe(canvas);
      expect(matchMedia('(pointer: coarse)').matches).toBe(false);
    });

    it('answers page fetches from public/, and passes others on', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcade-public-'));
      fs.writeFileSync(path.join(dir, 'a b.json'), '{"n":1}');
      const real = vi.fn(async () => new Response('far'));
      const before = globalThis.fetch;
      globalThis.fetch = real as never;
      const stop = servePublic(dir);
      try {
        expect(await (await fetch('/a%20b.json')).json()).toEqual({ n: 1 });
        expect(await (await window.fetch(new Request('http://localhost:3000/a%20b.json'))).json()).toEqual({ n: 1 });
        expect((await fetch('/../../etc/passwd')).status).toBe(404);
        expect((await fetch('/none.json')).status).toBe(404);
        expect(real).not.toHaveBeenCalled();
        expect(await (await fetch('https://example.com/x')).text()).toBe('far');
      } finally {
        stop();
        expect(globalThis.fetch).toBe(real);
        globalThis.fetch = before;
        fs.rmSync(dir, { recursive: true });
      }
    });
  });
});
