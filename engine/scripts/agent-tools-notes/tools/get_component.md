Result:

```ts
interface GetComponentResult extends AgentOk {
  node: FullNode;
  location: { parentId?: string; slotId?: string; index?: number };
  children?: { slotId: string; ids: string[]; allowedTypes?: string[]; multiple: boolean }[];
  properties: PropertyInfo[];           // what set_properties takes, with the person's unsaved edit applied
  rules: Record<string, { formula: string; run?: string; parses: boolean; problem?: FormulaProblem }>;
  ruleKeys: string[];                   // the rule keys this component may carry
  problems: { target: string; message: string }[];           // the builder's own findings on it
  notes: { target?: string; message: string; severity?: "error" | "warning"; code?: string }[];   // code: set when the note is one a check also reports, so a caller can tell the two apart
  cssClassWarning?: string;
  dependents: { items: Dependent[]; lines: string[] };       // what reads this component, worded
  moveTargets: MoveTargetRef[];         // where move_component may put it (≤ 50)
  hasUnsavedDraft: boolean;
}
```

A property whose unsaved edit differs from the form carries `committedValue` beside `value`.

Failure modes: `bad-input`, `unknown-component`, `builder-required`, `builder-unknown`, `builder-not-ready`, `too-large`, `cancelled`, `internal`.

Example, the Topic dropdown (Message's rule reads it):

```json
// call get_component
{"componentId": "topic"}
// result
{
  "ok": true,
  "tool": "get_component",
  "builder": "contact-request",
  "revision": 1,
  "node": {"id": "topic", "type": "select", "label": "Topic", "index": 2, "depth": 1, "parentId": "root", "slotId": "content", "path": "topic", "options": 3, "configuration": {"label": "Topic", "options": [{"value": "sales", "label": "Sales"}, {"value": "support", "label": "Support"}, {"value": "other", "label": "Other"}]}},
  "location": {"parentId": "root", "slotId": "content", "index": 2},
  "properties": [
    {"propertyPath": "label", "label": "Label", "section": "content", "kind": "localized-text", "value": "Topic", "shape": "string, in the form's default language (translations: languages { action: 'translate' })"},
    {"propertyPath": "description", "label": "Description", "section": "content", "kind": "localized-text", "value": null, "description": "Shown with the field on screen at all times, and read out with it by screen readers.", "shape": "string, in the form's default language (translations: languages { action: 'translate' })"},
    {"propertyPath": "placeholder", "label": "Placeholder", "section": "content", "kind": "localized-text", "value": null, "description": "Shown in the empty box, or in a dropdown while nothing is chosen, and gone once there is an answer: it cannot stand in for the label.", "shape": "string, in the form's default language (translations: languages { action: 'translate' })"},
    {"propertyPath": "tooltip", "label": "Tooltip", "section": "content", "kind": "localized-text", "value": null, "description": "Shown on hover, and as the control's accessible description.", "shape": "string, in the form's default language (translations: languages { action: 'translate' })"},
    {"propertyPath": "dataKey", "label": "Data key", "section": "data", "kind": "text", "value": null, "description": "The name this answer is stored under in the submitted data. Blank uses the ID. Two answers in one object cannot share a name. Letters, digits, _ and - only.", "placeholder": "topic"},
    {"propertyPath": "options", "label": "Options", "section": "data", "kind": "options", "value": [{"value": "sales", "label": "Sales"}, {"value": "support", "label": "Support"}, {"value": "other", "label": "Other"}], "description": "The choices this field offers. A data source, when one is set, takes precedence.", "options": [{"value": "sales", "label": "Sales"}, {"value": "support", "label": "Support"}, {"value": "other", "label": "Other"}], "shape": "[{ value, label }], or set configuration.data.sourceId for a data source"},
    {"propertyPath": "data.sourceId", "label": "Data source", "section": "data", "kind": "select", "value": null, "description": "Options come from this source; it takes precedence over inline options.", "choices": [{"value": "", "label": "— none —"}, {"value": "provinces", "label": "provinces"}]},
    {"propertyPath": "data.answersFree", "label": "Answers may be free text", "section": "data", "kind": "checkbox", "value": null, "description": "Suggestions are not the only answers allowed: the answer is not checked against the data source's list (it still keeps the field's own limits). Leave off to refuse an answer the list does not hold."},
    {"propertyPath": "required", "label": "Required", "section": "validation", "kind": "checkbox", "value": null, "description": "While the field shows, the form cannot be sent without an answer; a checkbox must be ticked. For one required only sometimes, leave this off and use a “Required when” rule."},
    {"propertyPath": "messages", "label": "Validation messages", "section": "validation", "kind": "messages", "value": null, "description": "This field's own text per validation code, over the form's and the page's.", "shape": "{ <code>: text }"},
    {"propertyPath": "disabled", "label": "Disabled", "section": "behavior", "kind": "checkbox", "value": null, "description": "The person cannot use it. An “Enabled when” rule decides instead of this tick wherever the rule runs, so use one for something disabled only sometimes."},
    {"propertyPath": "hideLabel", "label": "Hide label", "section": "presentation", "kind": "checkbox", "value": null, "description": "Still announced by screen readers."},
    {"propertyPath": "cssClass", "label": "CSS classes", "section": "presentation", "kind": "text", "value": null, "description": "Space-separated class names, added to this component's element."},
    {"propertyPath": "print.on", "label": "Shown", "section": "print", "kind": "select", "value": null, "description": "On paper only is not offered here: this holds an answer, holds something that does, or is a step or tabs, and a person filling the form must see it.", "choices": [{"value": "", "label": "On screen and on paper"}, {"value": "screen", "label": "On screen only", "description": "Left off every printed copy, with everything inside it."}, {"value": "paper", "label": "On paper only", "description": "Printed but not shown on screen, for content with no answer: HTML, an image, or a group of only those."}]},
    {"propertyPath": "print.breakBefore", "label": "Start on a new page", "section": "print", "kind": "checkbox", "value": null, "description": "A printed copy begins a new sheet at this component."},
    {"propertyPath": "print.show", "label": "When a rule hides it", "section": "print", "kind": "select", "value": null, "description": "How it prints from the live form. A read-only form prints what it shows.", "choices": [{"value": "", "label": "As on screen", "description": "Left off while a rule hides it, unless something around it or inside it is set to Always."}, {"value": "always", "label": "Always", "description": "Printed with its contents even while a rule hides it, and then with its Note on paper."}, {"value": "answered", "label": "Only when it has an answer", "description": "Printed while it holds an answer, even while a rule hides it."}]},
    {"propertyPath": "print.note", "label": "Note on paper", "section": "print", "kind": "localized-text", "value": null, "description": "Printed beside it while a rule hides it, with When a rule hides it set to Always. Empty: \"Complete only if it applies to you.\"", "shape": "string, in the form's default language (translations: languages { action: 'translate' })"},
    {"propertyPath": "pdf.rendition", "label": "PDF rendition", "section": "pdf", "kind": "select", "value": null, "description": "How this appears in a generated PDF. A layout's binding may still override it.", "choices": [{"value": "", "label": "Default", "description": "Left to the PDF layout's or theme's choice for this type, else the type's own."}, {"value": "text", "label": "Text", "description": "The label and the answer, printed as text."}, {"value": "field", "label": "Field", "description": "A form field holding the answer, which a person can fill in or change in a PDF viewer."}, {"value": "checklist", "label": "Checklist", "description": "Every option with a box or circle beside it, the chosen ones marked."}, {"value": "ruled", "label": "Ruled", "description": "The label and a blank line to write on by hand, or several for a text area, with any answer from the first line."}]},
    {"propertyPath": "pdf.exclude", "label": "Leave out of PDFs", "section": "pdf", "kind": "checkbox", "value": null, "description": "A generated PDF draws no field for it, even where its layout places one. A template layout that maps it, or layout text that names it in double braces, still writes its answer. Printing from the browser is set under On paper."}
  ],
  "rules": {},
  "ruleKeys": ["visibleWhen", "requiredWhen", "enabledWhen", "readonlyWhen", "validWhen", "value", "defaultValue"],
  "problems": [],
  "notes": [],
  "dependents": {"items": [{"kind": "rule", "componentId": "message", "name": "Message", "rule": "requiredWhen"}], "lines": ["Rule “requiredWhen” of Message"]},
  "moveTargets": [
    {"parentId": "root", "slotId": "content", "label": "root", "depth": 0, "siblings": 4, "current": 2},
    {"parentId": "details", "slotId": "content", "label": "Details", "depth": 1, "siblings": 2}
  ],
  "hasUnsavedDraft": false
}
```
