import { test } from "node:test";
import assert from "node:assert/strict";
import { nextFocusableIndex, openDialog, pressDialogKey, restoreDialogFocus } from "../app/lib/discovery/dialog-focus.ts";

const opener = { isConnected: true };
const removedOpener = { isConnected: false };
const nextCard = { isConnected: true };
const filters = { isConnected: true };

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

test("an open dialog keeps the page inert while Tab and Shift+Tab stay inside", () => {
  const opened = openDialog();
  assert.equal(opened.backgroundInert, true);
  const tabbed = pressDialogKey(opened, "Tab", 4, { connected: true, removed: false, hasNextCard: true });
  assert.equal(tabbed.open, true);
  assert.equal(tabbed.backgroundInert, true);
  assert.equal(tabbed.index, 0);
  const shifted = pressDialogKey(tabbed, "Shift+Tab", 4, { connected: true, removed: false, hasNextCard: true });
  assert.equal(shifted.backgroundInert, true);
  assert.equal(shifted.index, 3);
});

test("Escape closes the dialog, releases the page, and restores a connected opener", () => {
  const closed = pressDialogKey(openDialog(), "Escape", 4, { connected: true, removed: false, hasNextCard: true });
  assert.equal(closed.open, false);
  assert.equal(closed.backgroundInert, false);
  assert.equal(closed.focus, "opener");
  assert.equal(restoreDialogFocus(opener, nextCard, filters, false), opener);
});

test("a disconnected match opener moves focus to the next card", () => {
  assert.equal(restoreDialogFocus(removedOpener, nextCard, filters, true), nextCard);
  const closed = pressDialogKey(openDialog(), "Escape", 2, { connected: false, removed: true, hasNextCard: true });
  assert.equal(closed.focus, "next-card");
  assert.equal(closed.backgroundInert, false);
});

test("block or the last card moves focus to the stable control when nothing else remains", () => {
  assert.equal(restoreDialogFocus(removedOpener, { isConnected: false }, filters, true), filters);
  assert.equal(restoreDialogFocus(null, null, filters, true), filters);
  const closed = pressDialogKey(openDialog(), "Escape", 2, { connected: false, removed: true, hasNextCard: false });
  assert.equal(closed.focus, "stable-control");
});
