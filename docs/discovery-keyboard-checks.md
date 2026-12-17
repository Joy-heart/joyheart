# Discovery keyboard checks

The app has no dialog library. Details and Match use the same focus cycle in `app/lib/discovery/dialog-focus.ts`.

Check these by hand on a signed-in Discovery session:

1. Tab to Details and press Enter. Focus moves into the dialog. A screen reader announces the dialog and the member's name.
2. Tab moves through Close, View full profile, Report, and Block, then returns to Close.
3. Shift+Tab moves the other way and does not land on Filters, the card, or the browser chrome behind the dialog.
4. Escape closes Details and returns focus to the Details button.
5. Like someone who already likes you. Focus moves into the match dialog. Tab stays on Open matches and Keep discovering.
6. Escape, or Keep discovering, closes the match dialog and returns focus to the card.
7. While either dialog is open, the page behind it does not scroll into a focused control and pointer events on the card do nothing.
