import { describe, it, expect } from 'vitest';
import { parseScript, parseSteps, UsageError } from './steps';

const STEPS = [{ wait: 1 }, { hold: 'KeyD', seconds: 1.5 }, { press: 'Space' }, { click: [640, 400] }, { wait: 2 }];

describe('parseSteps', () => {
  it('reads every kind of step', () => {
    expect(parseSteps('wait 1; hold KeyD 1.5; press Space; click 640 400; wait 2;')).toEqual(STEPS);
  });
  it.each([
    ['jump 1', 'no step called "jump"'],
    ['wait', 'takes 1 value'],
    ['wait soon', 'expected a number of seconds'],
    ['wait -1', 'expected a number of seconds'],
    ['hold KeyD', 'takes 2 value'],
    ['press D', '"D" is not a key code'],
    ['click 1 top', 'expected x and y'],
  ])('refuses %j', (text, why) => {
    expect(() => parseSteps(text)).toThrow(UsageError);
    expect(() => parseSteps(text)).toThrow(why);
  });
});

describe('parseScript', () => {
  it('reads the same steps from JSON', () => {
    expect(parseScript(JSON.stringify(STEPS))).toEqual(STEPS);
  });
  it.each([
    ['{', 'not valid JSON'],
    ['{}', 'must be a list'],
    ['[{"hold":"KeyD"}]', 'step 1: expected a number of seconds'],
    ['[{"wait":1},{"press":5}]', 'step 2: "5" is not a key code'],
    ['[{"click":640}]', 'step 1: expected x and y'],
    ['[null]', 'step 1: expected "wait"'],
  ])('refuses %s', (json, why) => {
    expect(() => parseScript(json)).toThrow(UsageError);
    expect(() => parseScript(json)).toThrow(why);
  });
});
