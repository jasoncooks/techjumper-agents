import test from "node:test";
import assert from "node:assert/strict";
import { claimsEscalation, normalizeSmsText } from "./guardrails.js";

test("normalizeSmsText converts typographic punctuation and strips emoji", () => {
  const input =
    `Hi \u2014 there \u2013 it\u2019s 9\u20135 \u201cgreat\u201d\u2026 ` +
    `\u{1f527}\u{1f680}\u{1f468}\u200d\u{1f469}\u200d\u{1f467}`;
  const output = normalizeSmsText(input);

  assert.doesNotMatch(output, /[\u2012\u2013\u2014\u2015]/);
  assert.doesNotMatch(output, /[\u2018\u2019\u201c\u201d\u2026]/);
  assert.doesNotMatch(output, /[\u{1f000}-\u{1faff}\u2600-\u27bf]/u);
  assert.match(output, /Hi, there/);
  assert.match(output, /9-5/);
  assert.match(output, /"great"\.\.\./);
  assert.match(output, /it's/);
});

test("normalizeSmsText collapses spacing and leaves plain text intact", () => {
  assert.equal(normalizeSmsText("  Thanks\n\nfor   texting.  "), "Thanks for texting.");
  assert.equal(normalizeSmsText("closed \u2014 Friday"), "closed, Friday");
  assert.equal(normalizeSmsText("open 9\u20135"), "open 9-5");
});

test("claimsEscalation spots promises the state machine may not have made", () => {
  assert.equal(claimsEscalation("I will flag this as urgent and have the owner call you."), true);
  assert.equal(claimsEscalation("The owner has been alerted."), true);
  assert.equal(claimsEscalation("We are escalating this now."), true);
  assert.equal(claimsEscalation("What is the service address?"), false);
  assert.equal(claimsEscalation("The owner will confirm shortly."), false);
});
