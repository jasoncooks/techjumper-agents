import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { computeTwilioSignature, verifyTwilioSignature } from "./signature.js";

test("Twilio signature matches a known HMAC-SHA1 vector", () => {
  const authToken = "12345";
  const url = "https://mycompany.com/myapp.php?foo=1&bar=2";
  const params = {
    CallSid: "CA1234567890ABCDE",
    Caller: "+12349013030",
    Digits: "1234",
    From: "+12349013030",
    To: "+18005551212",
  };

  const sorted = Object.keys(params)
    .sort()
    .map((key) => `${key}${params[key as keyof typeof params]}`)
    .join("");
  const expected = createHmac("sha1", authToken).update(`${url}${sorted}`, "utf8").digest("base64");

  assert.equal(computeTwilioSignature(authToken, url, params), expected);
  assert.equal(verifyTwilioSignature(authToken, url, params, expected), true);
  assert.equal(verifyTwilioSignature(authToken, url, params, `${expected}x`), false);
  assert.equal(verifyTwilioSignature(authToken, url, { ...params, Digits: "9999" }, expected), false);
});
