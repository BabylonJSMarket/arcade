/**
 * Browser key codes → the `key` and `keyCode` a real keyboard sends with them.
 * Shared by the headless game (KeyboardEvent) and the Chrome one (DevTools).
 */
export interface KeyInfo {
  /** Physical key: 'KeyD', 'Space', 'ArrowLeft'. */
  code: string;
  /** What it types or is called: 'd', ' ', 'ArrowLeft'. */
  key: string;
  /** The old numeric code some libraries still read. */
  keyCode: number;
}

const NAMED: Record<string, [key: string, keyCode: number]> = {
  Space: [' ', 32], Enter: ['Enter', 13], NumpadEnter: ['Enter', 13], Escape: ['Escape', 27],
  Tab: ['Tab', 9], Backspace: ['Backspace', 8], Delete: ['Delete', 46], Insert: ['Insert', 45],
  Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34],
  ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
  ShiftLeft: ['Shift', 16], ShiftRight: ['Shift', 16], ControlLeft: ['Control', 17], ControlRight: ['Control', 17],
  AltLeft: ['Alt', 18], AltRight: ['Alt', 18], MetaLeft: ['Meta', 91], MetaRight: ['Meta', 93], CapsLock: ['CapsLock', 20],
  Minus: ['-', 189], Equal: ['=', 187], BracketLeft: ['[', 219], BracketRight: [']', 221], Backslash: ['\\', 220],
  Semicolon: [';', 186], Quote: ["'", 222], Backquote: ['`', 192], Comma: [',', 188], Period: ['.', 190], Slash: ['/', 191],
  NumpadAdd: ['+', 107], NumpadSubtract: ['-', 109], NumpadMultiply: ['*', 106], NumpadDivide: ['/', 111], NumpadDecimal: ['.', 110],
};

/** The key behind a code name, or null if no keyboard has one by that name. */
export function keyInfo(code: string): KeyInfo | null {
  const named = NAMED[code];
  if (named) return { code, key: named[0], keyCode: named[1] };
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return { code, key: m[1].toLowerCase(), keyCode: m[1].charCodeAt(0) };
  m = /^(Digit|Numpad)([0-9])$/.exec(code);
  if (m) return { code, key: m[2], keyCode: Number(m[2]) + (m[1] === 'Digit' ? 48 : 96) };
  m = /^F([1-9]|1[0-2])$/.exec(code);
  if (m) return { code, key: code, keyCode: 111 + Number(m[1]) };
  return null;
}
