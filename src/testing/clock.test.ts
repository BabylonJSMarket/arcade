import { describe, it, expect, afterEach } from 'vitest';
import { startGameClock, type GameClock } from './clock';

describe('startGameClock', () => {
  let clock: GameClock | undefined;
  const errors: unknown[] = [];
  const start = () => (clock = startGameClock((e) => errors.push(e)));
  afterEach(() => { clock?.restore(); clock = undefined; errors.length = 0; });

  it('runs timers in order as game time passes, and not before', () => {
    const c = start();
    const ran: string[] = [];
    const t0 = performance.now();
    const d0 = Date.now();
    setTimeout((name: string) => {
      ran.push(`${name} ${Math.round(performance.now() - t0)}`);
      setTimeout(() => ran.push('nested'), 10);
    }, 1000, 'late');
    setTimeout(() => ran.push('soon'), 100);
    setTimeout(() => ran.push('at once'));
    c.advance(99);
    expect(ran).toEqual(['at once']);
    c.advance(1000);
    expect(ran).toEqual(['at once', 'soon', 'late 1000', 'nested']);
    expect(Math.round(performance.now() - t0)).toBe(1099);
    expect(Date.now() - d0).toBe(1099);
  });

  it('repeats an interval until it is cleared, even from inside itself', () => {
    const c = start();
    let n = 0;
    const id = setInterval(() => { if (++n === 3) clearInterval(id); }, 100);
    c.advance(1000);
    expect(n).toBe(3);
  });

  it('runs an animation frame once per advance', () => {
    const c = start();
    const at: number[] = [];
    const t0 = performance.now();
    const loop = (t: number) => { at.push(Math.round(t - t0)); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    cancelAnimationFrame(requestAnimationFrame(() => at.push(-1)));
    c.advance(16);
    c.advance(16);
    expect(at).toEqual([16, 32]);
  });

  it('hands on what a timer throws, and runs the rest', () => {
    const c = start();
    let ran = false;
    setTimeout(() => { throw new Error('boss spawn failed'); }, 5);
    setTimeout(() => { ran = true; }, 6);
    c.advance(10);
    expect(String(errors)).toBe('Error: boss spawn failed');
    expect(ran).toBe(true);
  });

  it('gives ids that Node code and page code can both use', () => {
    const c = start();
    let ran = false;
    const id = setTimeout(() => { ran = true; }, 5) as unknown as { ref(): object; unref(): object };
    expect(id.unref()).toBe(id);
    expect(id.ref()).toBe(id);
    expect(Number(id)).toBeGreaterThan(0);
    clearTimeout(Number(id));
    c.advance(10);
    expect(ran).toBe(false);
  });

  it('can clear a timer set before it started, and puts everything back', async () => {
    const real = [setTimeout, clearTimeout, setInterval, requestAnimationFrame, performance.now, Date.now];
    let ran = false;
    const early = setTimeout(() => { ran = true; }, 1);
    start();
    expect(setTimeout).not.toBe(real[0]);
    clearTimeout(early);
    clock!.restore();
    clock = undefined;
    expect([setTimeout, clearTimeout, setInterval, requestAnimationFrame, performance.now, Date.now]).toEqual(real);
    await new Promise((done) => setTimeout(done, 20));
    expect(ran).toBe(false);
  });
});
