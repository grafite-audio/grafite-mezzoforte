// Exact fractions as [numerator, denominator]. Always reduced, with a
// positive denominator. Musical durations are fractions of a whole note.

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return Math.abs(a);
}

export function fraction(n, d = 1) {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || d === 0)
    throw new RangeError(`Invalid fraction ${n}/${d}`);
  if (n === 0) return [0, 1];
  const divisor = gcd(n, d) * Math.sign(d);
  return [n / divisor, d / divisor];
}

export function isFraction(value) {
  return Array.isArray(value) && value.length === 2 &&
    value.every(Number.isSafeInteger) && value[1] > 0 &&
    (value[0] === 0 ? value[1] === 1 : gcd(value[0], value[1]) === 1);
}

export const add = (a, b) => fraction(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
export const subtract = (a, b) => add(a, [-b[0], b[1]]);
export const multiply = (a, b) => fraction(a[0] * b[0], a[1] * b[1]);
export const sum = values => values.reduce(add, [0, 1]);
export const compare = (a, b) => Math.sign(subtract(a, b)[0]);
export const equal = (a, b) => a[0] === b[0] && a[1] === b[1];

// Splits a written duration into its note value and number of dots:
// [3, 8] -> {base: [1, 4], dots: 1}. Returns null when one note cannot
// write it, as for 5/8.
export function notated([n, d]) {
  if (n <= 0 || (d & (d - 1)) !== 0) return null;
  let odd = n;
  while (odd % 2 === 0) odd /= 2;
  const dots = [1, 3, 7, 15].indexOf(odd);
  if (dots < 0) return null;
  const base = fraction(n / odd * 2 ** dots, d);
  return compare(base, [2, 1]) > 0 || compare(base, [1, 256]) < 0
    ? null : {base, dots};
}
