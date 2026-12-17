# Discovery keyboard checks

The app has no dialog library. Details and Match use the same focus cycle in `app/lib/discovery/dialog-focus.ts`.

Check these by hand on a signed-in Discovery session:

1. Tab to Details and press Enter. Focus moves into the dialog. A screen reader announces the dialog and the member's name.
2. Tab moves through Close, View full profile, Report, and Block, then returns to Close.
3. Shift+Tab moves the other way and does not land on Filters, the card, or the browser chrome behind the dialog.
4. Escape closes Details and returns focus to the Details button.
5. Like or Pass. After the next card is on screen, focus is on that card. If it was the last card, focus is on Filters. Focus must not stay on the card that just left.
6. Like someone who already likes you. Focus moves into the match dialog. Tab stays on Open matches and Keep discovering. Escape, or Keep discovering, closes it. Focus goes to the next profile card. If that was the last card, focus goes to Filters.
7. Block the member from Details. The dialog closes and focus goes to the next card, or to Filters when the deck is empty. It must not return to the button that was removed with the card.
8. While either dialog is open, the page behind it is inert: it does not take keyboard focus, and pointer events on the card do nothing.
