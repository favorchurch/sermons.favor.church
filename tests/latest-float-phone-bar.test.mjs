import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
const phone = css.slice(css.indexOf('@media (max-width: 760px) {\n  .latest-float { left: 0'));

// Rico 12-07: with the phone sheet open there is one "Recent sermons" bar, never a second collapsed bar under the sheet.
test('an open phone Recent sheet hides the collapsed bar', () => {
  assert.match(phone, /\.latest-float\[data-open=true\] \.lf-bar \{ display: none; \}/);
});

test('an open phone Recent sheet sits on the screen edge where the bar was', () => {
  assert.match(phone, /\.latest-float\[data-open=true\] \.lf-panel \{ bottom: 0;/);
});
