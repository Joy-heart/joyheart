import { test } from "node:test";
import assert from "node:assert/strict";
import { nextFocusableIndex } from "../app/lib/discovery/dialog-focus.ts";

test("Tab from the dialog title lands on the first control", () => {
  assert.equal(nextFocusableIndex(4, -1, false), 0);
});

test("Shift+Tab from the dialog title lands on the last control", () => {
  assert.equal(nextFocusableIndex(4, -1, true), 3);
});

test("Tab cycles inside the dialog and does not walk past the last control", () => {
  assert.equal(nextFocusableIndex(4, 0, false), 1);
  assert.equal(nextFocusableIndex(4, 3, false), 0);
});

test("Shift+Tab cycles backwards and wraps to the last control", () => {
  assert.equal(nextFocusableIndex(4, 0, true), 3);
  assert.equal(nextFocusableIndex(4, 2, true), 1);
});

test("an empty dialog has nowhere to move focus", () => {
  assert.equal(nextFocusableIndex(0, -1, false), -1);
});
