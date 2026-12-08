import { readFileSync } from 'node:fs';

// Byte-for-byte AI-DEMO-Standalone shared/json/JsonPane.css. The sibling path works
// from source and dist; check-ui-standard rejects edits to this lab copy.
export const JSON_PANE_CSS = readFileSync(
  new URL('./jsonPaneCss.css', import.meta.url),
  'utf8',
);
