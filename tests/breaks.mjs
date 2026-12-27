import assert from "node:assert/strict";
import { createBreaks, betweenDeliveries } from "../docs/game/helsinki/breaks.js";

// No browser or network. A disabled integration must never touch the DOM.
await betweenDeliveries();
await createBreaks("", "live", {})();
let loaded;
const host = { document: {
  createElement: () => ({ dataset: {} }),
  head: { append: script => { loaded = script; } },
} };
const next = createBreaks("ca-pub-0000000000000000", "test", host);
assert.equal(loaded.dataset.adbreakTest, "on");
await next();
assert.equal(host.adsbygoogle.length, 1, "blocked script must not interrupt play");
host.adsbygoogle[0].onReady();
for (const breakStatus of ["noAdPreloaded", "frequencyCapped", "viewed"]) {
  let resumed = false;
  const pending = next().then(() => { resumed = true; });
  const placement = host.adsbygoogle.at(-1);
  assert.equal(placement.type, "next");
  await Promise.resolve();
  assert.equal(resumed, false);
  placement.adBreakDone({ breakStatus });
  await pending;
  assert.equal(resumed, true);
}
host.adsbygoogle = undefined;
await next();
console.log("Verified disabled, unavailable and completed delivery breaks.");
