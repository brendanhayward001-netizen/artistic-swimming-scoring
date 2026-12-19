import { test } from "node:test";
import assert from "node:assert/strict";
import { Q } from "../src/rational.ts";

test("parse and format", () => {
  assert.equal(Q.parse("4.7").toFixed(4), "4.7000");
  assert.equal(Q.parse("-1.0").toFixed(1), "-1.0");
  assert.equal(Q.parse("12.4").div(Q.int(3)).toFixed(4), "4.1333");
});

test("rounding modes on exact halves", () => {
  const h = Q.parse("2.00005");
  assert.equal(h.toFixed(4, "half-up"), "2.0001");
  assert.equal(h.toFixed(4, "half-even"), "2.0000");
  assert.equal(h.toFixed(4, "truncate"), "2.0000");
  assert.equal(Q.parse("-2.00005").toFixed(4, "half-up"), "-2.0001");
});

test("no float drift", () => {
  // 0.1 + 0.2 in floats is 0.30000000000000004
  assert.ok(Q.parse("0.1").add(Q.parse("0.2")).eq(Q.parse("0.3")));
});
