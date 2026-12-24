import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';

const flag = 'data-flat-entry';

// Read the actual root element rather than assuming a position or quoting
// convention for the flag. Preserve all other source bytes in the control.
export function flatEntryFixture(html) {
  const dom = new JSDOM(html, {includeNodeLocations:true});
  try {
    const root = dom.window.document.documentElement;
    const staged = root.getAttribute(flag) === 'staged';
    const location = dom.nodeLocation(root)?.attrs?.[flag];
    return {
      staged,
      rollback() {
        assert.ok(staged && location, 'the packaged entry must enable fallback');
        // Remove just the attribute, leaving adjacent attributes and scripts
        // byte-identical. The whitespace preceding it is harmless.
        return html.slice(0, location.startOffset) + html.slice(location.endOffset);
      },
    };
  } finally {
    dom.window.close();
  }
}
