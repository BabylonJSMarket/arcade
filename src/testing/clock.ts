/**
 * Timers that run on game time.
 *
 * Without a browser, two seconds of play take a fraction of a real second, so
 * a `setTimeout(spawnBoss, 1000)` would still be waiting when the play is over
 * and its error would never be seen. This puts setTimeout, setInterval,
 * requestAnimationFrame, performance.now and Date.now on a clock that only
 * moves when the game does.
 */
type Loose = Record<string, any>;

export interface GameClock {
  /** Move time on, running every timer that comes due, in order. */
  advance(ms: number): void;
  /** Put the real timers back. Timers still waiting are dropped. */
  restore(): void;
}

/** What setTimeout returns: a number to a page's code, an object with `unref` to Node's. */
class TimerId {
  constructor(private readonly id: number) {}
  valueOf(): number { return this.id; }
  ref(): this { return this; }
  unref(): this { return this; }
}

/** Start the clock. `onError` gets what a timer throws; the other timers go on, as in a browser. */
export function startGameClock(onError: (e: unknown) => void): GameClock {
  const timers = new Map<number, { due: number; every?: number; run: () => void }>();
  const frames = new Map<number, (at: number) => void>();
  let now = 0;
  let lastId = 1e9; // clear of the ids real timers use

  const undo: (() => void)[] = [];
  const patch = (on: Loose, name: string, value: unknown) => {
    const was = Object.getOwnPropertyDescriptor(on, name);
    Object.defineProperty(on, name, { configurable: true, writable: true, enumerable: was?.enumerable, value });
    undo.push(() => {
      if (was) Object.defineProperty(on, name, was);
      else delete on[name];
    });
  };
  const attempt = (run: () => void) => {
    try {
      run();
    } catch (e) {
      onError(e);
    }
  };
  const starts = (repeat: boolean) => (run: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const wait = Math.max(1, Number(ms) || 0);
    timers.set(++lastId, { due: now + wait, every: repeat ? wait : undefined, run: () => run(...args) });
    return new TimerId(lastId);
  };

  // In Node the page is a separate object; in a jsdom test it is the global one.
  for (const page of new Set<Loose>([globalThis, window])) {
    // A timer set before the clock started is a real one: clear it for real.
    const clears = (real: (id: unknown) => void) => (id: unknown) => {
      if (!timers.delete(Number(id))) real(id);
    };
    patch(page, 'clearTimeout', clears(page.clearTimeout));
    patch(page, 'clearInterval', clears(page.clearInterval));
    patch(page, 'setTimeout', starts(false));
    patch(page, 'setInterval', starts(true));
    patch(page, 'requestAnimationFrame', (run: (at: number) => void) => {
      frames.set(++lastId, run);
      return lastId;
    });
    patch(page, 'cancelAnimationFrame', (id: number) => { frames.delete(id); });
  }
  for (const performance of new Set<Loose>([globalThis.performance, window.performance])) {
    const from = performance.now();
    patch(performance, 'now', () => from + now);
  }
  const from = Date.now();
  patch(Date, 'now', () => Math.floor(from + now));

  return {
    advance(ms) {
      const until = now + ms;
      for (;;) {
        let id = 0;
        let due = until;
        for (const [n, t] of timers) {
          if (t.due < due || (t.due === due && !id)) [id, due] = [n, t.due];
        }
        const timer = timers.get(id);
        if (!timer) break;
        now = due;
        if (timer.every) timer.due = now + timer.every;
        else timers.delete(id);
        attempt(timer.run);
      }
      now = until;
      for (const [id, run] of [...frames]) {
        if (frames.delete(id)) attempt(() => run(window.performance.now()));
      }
    },
    restore() {
      for (const back of undo.reverse()) back();
    },
  };
}
