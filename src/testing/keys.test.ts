import { describe, it, expect } from 'vitest';
import { keyInfo } from './keys';

describe('keyInfo', () => {
  it.each([
    ['KeyD', 'd', 68], ['Digit1', '1', 49], ['Numpad3', '3', 99], ['Space', ' ', 32],
    ['ArrowLeft', 'ArrowLeft', 37], ['ShiftLeft', 'Shift', 16], ['F5', 'F5', 116],
  ])('%s types %j', (code, key, keyCode) => {
    expect(keyInfo(code)).toEqual({ code, key, keyCode });
  });

  it.each(['D', 'space', 'Keyd', 'F13', 'Left', ''])('does not know %j', (code) => {
    expect(keyInfo(code)).toBeNull();
  });
});
