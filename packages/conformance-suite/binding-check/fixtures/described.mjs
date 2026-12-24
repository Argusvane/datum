import { form } from "./_util.mjs";
// Fields with help and a count, refused while they are empty: all of it belongs in the control's description.
const counted = (id, type, label, description) => ({
  id,
  type,
  configuration: { label, description, required: true, maxLength: 120, characterCount: true }
});
export default {
  id: "described",
  title: "Required fields with help and a character count",
  definition: form([
    counted("title", "text", "Title", "A few words."),
    counted("story", "textarea", "Story", "A few sentences.")
  ])
};
