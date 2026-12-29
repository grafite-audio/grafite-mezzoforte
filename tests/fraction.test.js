import assert from "node:assert/strict";
import test from "node:test";
import {add, compare, fraction, isFraction, multiply, notated, sum} from "../web/model/fraction.js";

test("fractions are reduced and exact", () => {
  assert.deepEqual(fraction(6, -8), [-3, 4]);
  assert.deepEqual(fraction(0, 5), [0, 1]);
  assert.deepEqual(add([1, 4], [1, 12]), [1, 3]);
  // Three triplet eighths fill exactly one quarter.
  const triplet = multiply([1, 8], [2, 3]);
  assert.deepEqual(triplet, [1, 12]);
  assert.deepEqual(sum([triplet, triplet, triplet]), [1, 4]);
  assert.equal(compare([1, 3], [3, 8]), -1);
  assert.throws(() => fraction(1, 0), RangeError);
  assert.throws(() => fraction(0.5), RangeError);
  assert.equal(isFraction([2, 4]), false);
  assert.equal(isFraction([1, 4]), true);
});

test("written durations split into value and dots", () => {
  assert.deepEqual(notated([1, 4]), {base: [1, 4], dots: 0});
  assert.deepEqual(notated([3, 8]), {base: [1, 4], dots: 1});
  assert.deepEqual(notated([7, 16]), {base: [1, 4], dots: 2});
  assert.deepEqual(notated([3, 2]), {base: [1, 1], dots: 1});
  assert.deepEqual(notated([2, 1]), {base: [2, 1], dots: 0});
  for (const unwritable of [[5, 8], [1, 12], [0, 1], [4, 1], [-1, 4]]) assert.equal(notated(unwritable), null);
});
