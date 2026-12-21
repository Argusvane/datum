# Building a form

This is a tour of the builder in the order an author works. It edits one form definition at a time. A page that hosts the builder is described in [The builder element](/builder-element) and [Embedding the builder](/embedding-the-builder); nothing here needs that.

## The bar

One bar runs across the top. From the start:

- **The document**: the form's name and kind or, in a journey's or layout's designer, ‹ Journeys or ‹ Layouts and the journey or layout you are editing, with a dropdown to switch, rename, duplicate, reorder, set the default or delete.
- **Undo and Redo.** Each acts on the side you are working on, the form, a PDF layout or a journey.
- **The workspaces**, in the middle, as tabs on a wide bar and as a menu on a narrower one.
- **Search commands.** Opens the command palette (see below).
- In a journey's designer, **Map** and **Step**, to switch views; in a layout's designer, **Preview PDF**.
- **Try it**, or **Back to editing** while you are trying the form (see below). Where there is nothing to try (Logic, Data, Languages, Print, an overview, a journey's map) its place stays empty, so the buttons beside it never move.
- **Changes not saved**, a cue that shows while the form differs from the saved one. On a narrower bar it reads **Unsaved**.
- Any buttons the page that hosts the builder adds.
- **Full window**, which makes the builder cover the page it sits in.
- **The menu (⋮).** New form, Open form file…, Download form, Dark mode, and a Save when the page that hosts the builder provides one.
  - New and Open ask before they replace the form.
  - A new form starts with a Submit button. Download warns when a form has none, because nobody could send it.

## The workspaces

A workspace is what you are doing. Each has its own tab on the bar and its own page below it.

| Workspace | What you do there |
|---|---|
| **Form** | The canvas. Add components, arrange them in containers, tabs and steps, and set each one's label, help, validation and look in the inspector. [Components](/components) lists them. |
| **Logic** | Rules written as formulas: show, hide, require, calculate, set options. See [Rules and formulas](/formulas). Each rule names the fields it reads and the tests that pin it. |
| **Data** | The data model and the data sources: the keys a record carries, built from a JSON sample or schema, and the option lists the form loads from outside itself. See [Data model and data sources](/data). |
| **Languages** | The form's languages and every text in each of them, in one grid. See [Languages](/languages). |
| **Journeys** | Multi-step flows over the same form: steps, the rules that go from one to the next, a flow map, a Check answers step and a Try it that walks the path. See [Journeys](/journeys). |
| **PDF** | Layouts: pages drawn from the form's components, or an existing fillable PDF with its fields mapped to the answers. See [PDFs](/pdf). |
| **Print** | What the browser's printed copy carries: which versions are offered, the header and footer lines, page breaks and what shows on paper only, beside a preview sheet. See [Print](/print). |

Journeys and PDF open on a list of cards, one per journey or layout. Opening a card puts that document's designer on the page, with a back link on the bar (‹ Journeys, ‹ Layouts). A page can hide any workspace; see [Leaving parts out](/leaving-parts-out).

Switching workspace never loses an edit: if a panel holds one that is not applied, the builder asks first.

## The strip and its panels

A strip of buttons down the side opens the panels that apply to the whole form. Each button has its name under its icon. One panel is open at a time, and the button opens and closes it. Which buttons show depends on the workspace. Wherever there are components to add (the form, a journey, a layout), **Add** at the top of the strip opens the Components panel.

| Panel | What it holds | Where it shows |
|---|---|---|
| **Form settings** | The form's own settings, which are the inspector for the form as a whole: its identity (id, version), the Header & footer choices, PDF choices, the journey it opens as. | Form, Journeys, PDF |
| **Header & footer** | What the form shows above and below its fields, one part to a row: form title, form description, heading, text, HTML, image, language switcher, and groups that put parts side by side. It has a Parts view and a read-only JSON view, and Apply and Discard. | Form |
| **Components** | The palette: every component type, in groups, with a filter. Click one to add it after the selection, or drag it onto the form. **Add** opens it. | Form, Journeys, PDF |
| **Outline** | The form as a tree, in reading order. Click a row to select it. Components that a rule is hiding right now are marked. | Form, Logic, Journeys, PDF |
| **Variables** | What a rule or a PDF text may name: fields by id, scopes such as `row.` and `host.`, the functions of the formula language, and the placeholders a text may hold. Click one to copy it. | Logic, Data, Journeys, PDF, Print |
| **Tests** | The form's scenarios, run as you edit. See [Testing a form](/testing). | every workspace but Languages |
| **View** | How the canvas looks, not the form: see below. | Form |
| **Settings** | What Try it uses, and the language the canvas shows: see below. | every workspace |

## The canvas

The canvas is the form as it will be drawn, with editing around it.

**Selecting.** Click a component to select it. Its name and its actions appear on the selection toolbar (below); the same actions are in the command palette.

**Adding.** Point at a field on the canvas and press the **+** on its bottom edge: a card offers the common types that fit there, with a filter for the rest, and adds the one you pick straight after that field. The first field in the form, a section or a step also has a **+** on its top edge, to add before it; in a data grid's row the **+** is on a column's side. A section, a step or a tab has its own **+** at the start of its bottom edge, to add after the whole of it, beside its last field's; each **+** names its place when you point at it. From the keyboard, select a field and press A, or Add after (**+**) on its toolbar, for the same card. Or press Add, then click a type in the Components panel to add it after the selection or drag it onto the canvas where you want it, or search the palette for "Add …". Containers, tabs and steps take components dropped inside them.

**The selection toolbar.** A selected component carries a small dark toolbar over its top right corner (top left in a right-to-left page): Move up, Move down, Move to…, Add after, Duplicate, Add logic and Delete. It stays the same size at any zoom; scroll the component out of view and the toolbar waits at the canvas's edge. On a phone it runs across the bottom instead, with an Edit button that opens the inspector and no Add after.

**Moving.** Drag a component by its grip. For a place a drag cannot reach, press M, or Move to…: the arrow keys walk through every place the component may go and Enter moves it there (Move mode), or a dialog names the container and position. A component can only go where it is allowed.

**Duplicating.** Duplicate copies the component, with what is inside it, next to the original under new ids.

**Deleting.** Delete, or the Delete key, asks first. If rules, journey pages or PDF layouts read the component, the question lists them and offers to remove those references too; without that they stay, and are flagged as missing.

**Zoom and pan.** A row along the top of the sheet holds the width buttons at its start and the zoom at its end. They show the form at desktop (1280), tablet (768) or phone (390) width, and zoom in steps from 25% to 200%. Fit shows the whole form. On a narrow canvas the widths fold behind one ⋯ button, and the zoom stays on the row; on a very narrow one it keeps only zoom out and in (press 0 to fit). Drag the sheet's edges for a width of your own, and drag empty canvas or hold Shift with the arrow keys to pan. Every key is in [Keyboard shortcuts](/shortcuts).

**Steps and tabs.** On a form with steps, the middle of that row names the step ("Step 2 of 4 · Business details"), with Previous step and Next step buttons to bring each into view.

## The inspector

The inspector follows the selection. At the top are the component's name and type, with the ⋯ menu at the end of that row, then a filter box, then a row of tabs. On a phone the inspector is a sheet, and the name and type move into its top row, between the grab and Close: a long name is cut short there, and a screen reader hears it whole as the sheet's name. The ⋯ menu then ends the filter's row, after "Show set only". Tap the row to raise or lower the sheet, or drag it. While the phone's keyboard is up, the sheet sits on top of it, with its footer and the box you are typing in still in view, and it goes back to the height you left it at when the keyboard goes. The other sheets and the larger editors do the same.

| Tab | Holds |
|---|---|
| **Field** | The component's settings in sections, such as Content (label, help, placeholder), Data (where options come from, the data key), Validation, Behavior and Presentation. The ID and the path its answer is **saved to** are here. With the form itself selected, this tab is called Settings. |
| **Style** | The look options of the component's design system, when it has any. |
| **Logic** | The component's rules, with a count. Shown for components that can have rules. Each rule is a formula with a plain-words reading beneath it; Open in Logic goes to the workspace. |
| ⋯ **Edit JSON** | The component's JSON, to read and edit. |
| ⋯ **Show all help** | Not a tab: a switch that opens the help of every setting. |
| ⋯ **Delete** | On a phone only, last, and after a line when other items come before it: deletes the component, asking first as Delete does in the footer elsewhere. |

A section's heading stays at the top of the panel while you scroll through its settings, so you can see which section you are in; the next section's heading takes its place. Fold a section by its heading and the heading says what is inside it: what is set there ("Set: Label, Description +2"), or, when nothing is, what it holds ("Holds: Data key, When hidden"). A screen reader hears every name. Which sections start open has not changed.

The filter box finds settings on every tab. Type two letters or more and the tabs step aside: what matches by name is listed under the tab and section it is on, such as "Style · PDF", with its rules from Logic and its Style options among them, and you edit it there as on its tab. A setting that only mentions the words in its choices or its help is behind a line, "Also in choices or help", that opens to it with its help shown. A line under the box says how many settings match by name (or, when none does, how many mention the words), or that nothing matches and where it looked; **Clear** at its end, or Escape in the box, empties it. Everyday words find settings too: "mandatory" finds Required, "hide" the visibility settings and rules, "readonly" Disabled and its rules. The filter empties when you select something else. A component with only a few settings, such as a journey's route, has no filter box.

**Show set only**, beside the filter box (in the narrower Form panel, on the line under it), lists only what has been set on the component: the settings that hold a value, the rules that are on and the Style options that are chosen, from every tab, under the same tab and section headings as the filter's results, and you edit them there. A Look is listed rather than the CSS classes it writes, and "Check the answer as" rather than the pattern it fills in; the ID and Saves to are not listed. A line under the box says how many are set, and how many of those are not applied yet, or "Nothing set yet." A setting you clear stays in the list until you turn the toggle off or select something else. After that an empty box is not listed; a tick you take off a setting that was applied is, because the form keeps it as off. The toggle stays on as you select other components, and text in the filter box narrows the list further. Opening the JSON view turns it off. The JSON view has no filter box, and opening it empties the filter. Settings the host page manages show "Managed by the site." instead of a box.

Two short settings that go together share a row, each with its own name, **?** and help under its own box: Prefix and Suffix, Min length and Max length, Keyboard and Spell check, a number's Minimum and Maximum, a data grid's Minimum rows and Maximum rows, an image's Width and Height, and in a PDF layout the page size and orientation, the header and footer band heights, and the sizes and positions of a box, a table, an image and a signature. Where the panel is too narrow for two boxes you can read, they sit one under the other as before: numbers and short texts share a row from about 250 pixels of panel content (the properties panel at its usual width, a phone), a pair of choices such as Keyboard and Spell check from about 320 (the properties panel dragged wider, a phone of 390 pixels), and in the Form panel at its usual 240 pixels none do. Tab goes to the first, then the second. The filter and **Show set only** draw them side by side when they list both, and one alone when they list only that one.

**Help.** The **?** beside a setting's name opens a line of help under its box, and closes it again. Where a setting's choices say what they do, such as **When hidden**, the chosen one's sentence is under its box, and the **?** lists every choice with its sentence under the help. **Show all help**, in the ⋯ menu, opens every one, on every tab, and they stay open as you move between tabs and components, until you turn it off or the page reloads. While it is on, the panel says "Showing help for every setting." at the top, with **Hide**; Hide, or choosing Show all help again, closes all the help, including any you opened one at a time. A **?** you press while it is on closes or reopens its own setting's help and no other. The inspector and the Form panel each have their own Show all help. A component with only a few settings does not offer it, though its help stays open when you come to it from one that does; nor does the JSON view. The Print workspace's card has the **?** beside its settings and no Show all help. An open **?** is drawn in a pale tint with an outline, where it used to be a solid dark dot.

Texts you write in sentences grow with what you type: Description, Tooltip, Note on paper, Empty text, Pattern message, Alternative text, and an HTML block's Content. Each starts one line tall, grows to four lines, then scrolls inside its box. Their keys are a one-line box's: Enter applies and Escape asks before it discards. A line break cannot be typed there, and one you paste becomes a space; a line break the text already holds is kept and shown. An HTML block's Content is source, in a fixed-width font: Enter starts a new line, and Escape there discards nothing. The Print workspace's Note on paper grows the same way; Enter there writes the note at once.

**Open larger**, under the box, opens a long text in a dialog with one large box. An HTML block's Content always has it. The other texts that grow have it past 160 characters, and one-line settings such as Pattern, an image's URL and CSS classes past 40. It is in the inspector and the Form panel. The dialog holds the text as you have it in the panel, under the setting's name and help, with Content and Pattern in a fixed-width font. **Done** puts what you typed back in the panel and closes; nothing is applied until Apply, and Discard still takes it away. **Cancel**, Escape and × close it, and ask first when you have changed the text. Enter starts a new line in Content and does nothing in the other texts, where a pasted line break becomes a space.

Rows that open an editor say what they hold. **Options** names the first two options and counts the rest, "3 options: Alberta, British Columbia, +1", with the labels in the form's default language, or an option's value when it has no label. **Validation messages** names its codes the same way, "2 codes: required, pattern". The names stay on one line, cut short when there is no room; a screen reader hears every name, and **Edit options…** and **Edit messages…** show them all. **Saves to** wraps a long path over as many lines as it needs, so you can read and copy all of it.

### Apply and Discard

The inspector edits a draft.

- Nothing reaches the form until Apply (or Enter), so a session of typing is one Undo step.
- A "Not applied" mark shows while there is a draft. Where Delete shares the footer with Discard and Apply, the mark takes a line of its own above the three buttons, so they stay on one row at the panel's default width.
- Discard throws the draft away.
- On a phone, Delete is the last item in the ⋯ menu, and the footer shows only while there is a draft or a problem: "Not applied", Discard and Apply in one row. The rest of the time the settings have its room. The first character you type brings it up.
- Moving to another component, another panel or workspace asks first.

### Problems

A problem is shown under the box it concerns, and the footer summarises them: one problem is its message, several are a count that opens a list, and either leads to the box.

- Apply is never greyed out for a problem, because a disabled button says nothing. Press it and the builder takes you to the first problem instead of applying, saying "Not saved" and what the problem is.
- The one exception is a value Apply cannot take at all, such as a pattern that is not a regular expression or a minimum above its maximum. Apply is disabled and the message under the box says why.

A note is not a problem. When two settings work against each other, a quiet line under the box says so: Disabled ticked while an Enabled when rule is on (under Disabled, and under the rule on the Logic tab), Hide label ticked with a Placeholder and no Description, or Answers may be free text ticked with no data source set. It follows the edit as you type and goes with Discard; Apply goes ahead, and the footer does not count it.

**Required with a rule.** While a Required when rule is on, a line under Required says the rule as the Logic workspace lists it, such as "Require Email address when Contact me by is Email", with **Edit**, which opens the rule on the Logic tab with its formula ready to type in. A screen reader hears the line with Required. It follows the rule wherever it changes: on the Logic tab, in the filter's results, in the Logic workspace, and with Apply, Discard, Undo and Redo. It says "Has a rule" until the Logic workspace's code has loaded, which happens without holding the panel up, and for a formula that code cannot put in words, such as one that does not parse. A rule only adds to the tick: with Required ticked as well the field is always required, and the line says so under the rule.

## Undo and redo

Undo and Redo step back and forward through every applied change on the side you are on. The form, each PDF layout and each journey keep a history of their own, and a rename that carried references with it (rules, journeys, layouts, tests) is undone as one step. Ctrl+Z and Ctrl+Shift+Z do the same on the canvas.

## Try it

**Try it** on the bar fills the form as a person would, with the real runtime: rules fire, validation runs, journeys move. The button reads Preview in a designer that has nothing to fill, and Back to editing returns to the canvas. A panel beside the form shows:

- **Last submit**: whether the form was accepted, refused or could not be sent, and when. A form with no Submit button says so, with a button that adds one.
- **Typed answers** and **Clear answers**.
- **Show the form** as Fill in or Read only, and Print.
- **Checks**: Check now or as answers change, in the browser and, with the sandbox, on the server.
- **Submission data**: the answers as a submission carries them, with a Copy button.
- **WebAssembly validation**: run the sandbox's checks, the ones a server runs, in the browser.
- **PDF**: Preview PDF, which prints the layout the answers choose.

Record, in the Tests panel, turns what you do in Try it into a test.

A rule that reads a `host.` value has nothing to read in Try it until you give it some: set **Host values** in the Settings panel.

## The View panel

The View panel changes how the canvas looks. None of it is written into the form.

| Setting | Does |
|---|---|
| **Preview width** | Fit page, or a width from a list of devices (360 to 1024). |
| **Design system** | Draws the canvas with another design system, when the page offers several. See [Design-system bindings](/bindings). |
| **Show components a rule hides** | On by default: components hidden by a rule are drawn faded so you can reach and edit them. Try it shows the form as a person sees it. |
| **Form chrome** | The page's frame, whether the page fixes it, and whether the header, footer and language switcher show, for the preview only. |

## The Settings panel

The Settings panel is the builder's own, never the form's.

- **Language.** The language the canvas shows the form in. A form in one language has only a note pointing at Languages.
- **Submitting in Try it.** A stand-in for your server, so you can try how the form behaves before there is one. These values are used by Try it in Form, Logic, Journeys and PDF. The settings are:
  - What the server does: accepts, refuses, or cannot be reached.
  - How long it takes, 0 to 10,000 milliseconds.
  - Where "Submitting…" shows (top, bottom) and its text.
  - For an accepted form, the receipt's kind, title, message and reference (`{n}` becomes six random digits), and where it shows, plus whether the answers stay editable or turn read only.
  - For a refused form, the refusal message.
- **Host values.** A JSON object, such as `{ "role": "admin" }`, that the rules read under `host.` while you try the form.
  - It applies when you leave the box.
  - Text that is not a JSON object is reported under the box, and the last good values stay in use.
  - Clear the box for none.
  - The form keeps none of it, and the checks that run on the server's side in Try it are given the same values.
- **Data sources.** Each source the form names, shown as Simulated, From the page or Not provided. Give one a list of your own, one `value | label` a line, to try the form with it.

## Edit JSON

The ⋯ menu on the inspector opens the selected component's JSON. Edit it, and it applies like any other draft: text that does not parse, or that breaks a limit, is reported with its line and column and is not applied. The Form settings panel shows the form's own JSON the same way, and the Header & footer panel shows its parts as read-only JSON.

## The command palette

Ctrl+K (Cmd+K on a Mac), or the search button on the bar, opens a box that filters every command as you type and runs one with Enter. A command that cannot run is greyed. The groups are:

- **Workspaces.**
- **Add.** Every component the form accepts.
- **Go to.** Every component.
- **Edit.** Undo, redo, duplicate, move, delete, add logic.
- **Documents.** Open or make a journey or layout.
- **View.** Panels, full window, Try it, widths, show hidden components.
- Any commands the page added.

## Where to go next

- [Components](/components) lists every component and its settings.
- [Rules and formulas](/formulas) and [Testing a form](/testing) cover the Logic workspace and the Tests panel.
- [Data model and data sources](/data), [Languages](/languages), [Journeys](/journeys) and [PDFs](/pdf) and [Print](/print) cover the other workspaces.
- [Keyboard shortcuts](/shortcuts) lists every key.

## Saving

The definition is one JSON document. **Download form** saves it as a file, so it goes through the review and approval you already use for code:

- keep it in your repository
- see every change as a diff
- publish the version you approved

A server host registers each form by id and version, accepts a submission only for a version it has, and keeps each record under the version it answers.
