import assert from "node:assert/strict";
import test from "node:test";
import { countryCode } from "../src/lib/country.ts";

test("an ISO code passes through in lower case", () => {
  assert.equal(countryCode("CN"), "cn");
  assert.equal(countryCode(" us "), "us");
});

test("a country name resolves to its code in the languages the site renders", () => {
  assert.equal(countryCode("China"), "cn");
  assert.equal(countryCode("中国"), "cn");
  assert.equal(countryCode("United States"), "us");
  assert.equal(countryCode("Singapore"), "sg");
  assert.equal(countryCode("Australia"), "au");
  assert.equal(countryCode("日本"), "jp");
});

test("unknown or empty values stay unresolved", () => {
  for (const value of [undefined, "", "   ", "Not a country", "Atlantis"])
    assert.equal(countryCode(value), undefined, String(value));
});
