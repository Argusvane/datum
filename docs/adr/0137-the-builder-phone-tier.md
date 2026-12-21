# ADR 0137: The builder's phone tier

## Status

Accepted.

## Context

Under 768px the builder cannot draw its Narrow layout squeezed: a captioned strip and its Add down the start edge, drawers floating over a 300px canvas, a canvas toolbar, a document row and the bar's three groups at the top leave nothing a thumb can use. Phones get full editing, with the same markup, events and text as the other tiers, in a layout built for them.

## Decision

1. **A tier inside Narrow, set by the same observer.** The width observer of ADR 0099 (decision 11) that sets `data-narrow` under 900px sets `data-phone` under 768px of the shell's own box (`PHONE_MAX`), whatever the window.
   - A window shorter than 500px with a coarse pointer (a phone held on its side) is also a phone, whatever the shell's width.
   - The look and the behaviour both key on that one attribute.
   - The shell copies it onto every part with a shadow root of its own: the canvas, the inspector, the side panels, and the Logic, Data, Languages and overview surfaces and the palette once loaded.
   - Each part styles itself under `:host([data-phone])`. `phoneLayout` reads it.
2. **One top row.** It holds a Menu button named by the workspace with its problem count ("Menu. Form workspace, 2 problems"), undo and redo in one pill, Try it, and the host's Save (its `toolbar-start` controls), in the wide bar's order.
   - Try it is its glyph alone, named by its word: a play mark, and a back arrow while the form is tried (Back to editing). It shows where the canvas can be tried (ADR 0141).
   - In a designer, Menu is its glyph alone and a back title follows it: the document's name over its kind, which returns to the overview.
   - The workspace tabs and select, the document label, the palette and full-window buttons, the save cue, the file menu, a mode's actions and the host's other slots are not on the row.
   - The row orders its own parts below zero, so a Save that arrives through a forwarding slot lands last.
3. **A menu drawer.** Menu opens a drawer from the start edge, a modal dialog over a scrim. It lists:
   - the workspaces with their counts;
   - in Journeys or PDF, that mode's documents, All layouts or All journeys, and the open document's options (Rename, Duplicate, Move up and down, Set as default, a two-step Delete);
   - the canvas (Try it, Show hidden components as a switch, zoom on a page with a fixed width);
   - the host's file actions;
   - Search commands and Full window.

   Its head names the form and, from `<datum-form-builder>`'s `dirty`, whether it is saved (`saveState`). The host's bar slots (`history`, `comments`, `publish`, `account`, `toolbar`, `canvas-actions`) move into its last section, "From the page"; a mode's own actions (Preview PDF) into a section before it, under the mode's name, since they are the designer's, not the page's. The slot elements move, never what the host slotted, and they go back when the shell widens. The host's bar controls are therefore reachable on a phone only through the drawer; a host that wants a second action on the row puts it in `toolbar-start` beside Save.
4. **The bottom bar.** Add and the strip are laid flat as labelled tabs, each item its glyph over its word, as on the wide strip (Add, Form, Header).
   - Form shows Add, Outline, Form, More.
   - Logic shows Outline, Variables, Settings, Tests.
   - Data shows Variables, Settings, Tests.
   - A designer shows Add, Outline, Form, More; a journey's Step view, Add, Fields, Outline, More.
   - Tests, an author's check rather than a way to change the form, sorts after Settings.
   - At most four items show; past four, the first three show and More lists the rest, the host's strip items included. Script places the items (an inline `order`) and marks the overflow. A host's overflowed item is hidden inline too, so no class of its own brings it back.
   - While the form is tried, Results takes More's place and Add is off.
   - Overviews have no bottom bar.
   - Try it is on the top row, not the bottom bar, in Form and in the designers alike; the drawer offers it too (ADR 0141).
5. **Bottom sheets.** Every drawer becomes a sheet over a scrim: the side column, the inspector, More, Try it's results, Logic's rule editor and Data's row editor. One is up at a time.
   - The side column and the inspector rise to 70% of the box, or to the full box from the handle row the shell draws above them, which also holds Close. The tall choice is remembered per panel for the page.
   - Over the inspector the handle row names what the sheet holds: the component's name, cut off with an ellipsis when it does not fit, and its type, between the grab and Close. The inspector says the title (`sheetTitle`, and `builder-sheet-title` when it changes, a rename typed in Label included, which paints nothing), and the sheet's dialog is labelled by it (`aria-labelledby`), where it was once a fixed "Settings". The panel's own head then leaves the name out: its ⋯ ends the filter's row, after "Show set only", or keeps a row of its own where no filter is drawn (the JSON view). The grab stays a real button over the whole row, its grip at the row's start, so a tap on the name raises or lowers the sheet and a drag from anywhere in the row moves it, as before. The side column's sheets (the Form panel, Outline, Components and the rest) keep a row with no title: each panel draws a head of its own, and its dialog is named by the panel.
   - On a small phone (a shell under 360px wide or under 600px tall) both open at the full box by default, and lowering one is remembered the same way.
   - The on-screen keyboard. A phone's keyboard shrinks the visual viewport and leaves the layout viewport, which the sheets are laid out against, as it was, so it covered the bottom of a sheet: its footer and often the box being typed in. While a sheet is up the shell follows `visualViewport` (its `resize` and `scroll`, listened to only then, and taken off when the last sheet goes or the builder leaves the page). When the visual viewport is shorter than the layout viewport and its bottom (`offsetTop + height`) is above the shell's, the shell writes how far that is (`--db-keyboard-inset`) and how much of its box is in view above it (`--db-keyboard-room`) on its box with `data-keyboard`. Every sheet reads the two: the side column and the inspector with their handle row, More, the menu drawer, and Logic's and Data's editors sit on the keyboard, and the side column and the inspector are no taller than the room left, less the 8px a full-height sheet leaves at the top. The box being typed in is then scrolled into its sheet's view (`block: "nearest"`). The tall choice is not touched: a sheet at 70% is drawn no taller than the room while the keyboard is up (above most phone keyboards 70% of a builder that fills the window is more than is left, so the sheet fills the room; in a builder that does not fill the window, or above a small keyboard, 70% can fit and is kept), and is at its own height again when the keyboard goes, so there is no separate rise to full height to remember or forget. The builder's modal dialogs (the options editor, the larger text editor, the prompts) keep to the part of the builder's box above the keyboard on the phone tier, and the box being typed in stays in the dialog's view (`modal-place.ts`). With no keyboard, off the phone tier, or with no `visualViewport`, nothing is written. Try it's results sheet holds no box to type in, so it is left as it is. A small landscape phone leaves little: at 640×360 with a keyboard of 144px the inspector's head, filter, tabs and footer fill the 216px left, and the box being typed in is not in view. The arithmetic is tested by driving `visualViewport` values, and the browser harness checks each sheet's bottom, its footer and the box being typed in against a faked keyboard (a shorter `visualViewport`); a real keyboard on iOS Safari and Android Chrome is still to be checked by hand.
   - A sheet is a modal dialog: everything behind it is `inert`, focus goes into it, and focus returns to what opened it when the last sheet goes. Escape and the scrim close it.
   - Closing the inspector with an unapplied draft asks first (`requestLeave`).
   - Logic and Data draw their own sheet and say so with `builder-sheet-change`, and the shell then dims and stills its bars.
   - On a phone the inspector and the Form panels drop `data-floating`, so they draw as one framed panel with its footer pinned at the foot. The footer is one row, Not applied, Discard and Apply, and shows only while there is a draft or a problem to report; otherwise the settings get its room. Delete is the last item of the panel's ⋯ menu, after a separator, so a deletable subject always has the menu (ADR 0111, decisions 10 and 16).
6. **A workspace switch puts every sheet away.** The inspector is folded, Try it ends, and Results, More and the drawer close. A layout's zoom does not carry to another tree.
7. **The canvas.** The form lays out at the canvas's width: no device switch, grips or drag handles, and the pan hand answers the mouse only, so a finger scrolls.
   - The canvas's row keeps only the steps stepper and "Previewing", each when it applies: no widths, no zoom (a designer's zoom is in the drawer).
   - Selecting never opens the inspector. Edit, which leads the full-width selection bar above the bottom bar, a second tap on the selected component, and Enter do.
   - Picking a component in the Components or Outline sheet puts the sheet away.
   - A page with a fixed width (a PDF layout) opens at Fit, and two fingers zoom it.
   - Every workspace opens on a phone with no panel up.
8. **The surfaces.** Data's schema table is a list of cards, each a whole tap target: label, key, kind and "Required: …". Logic's filters scroll in one row. The palette is a tall sheet from the window's bottom edge. The Try panel is the Results sheet, with a head and a Close.
## Consequences

- Phones get every workspace, both designers, Try it, the palette and the file actions, with no second builder: the same markup, events, tests and text.
- Placed boxes in the PDF designer are not dragged by touch: numbers on the Style tab and the selection bar's moves serve instead. The journey map's pinch is its own zoom buttons.
