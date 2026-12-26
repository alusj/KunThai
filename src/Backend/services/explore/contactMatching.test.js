import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  LOOKUP_BATCH,
  buildContactLookup,
  contactEmailKey,
  contactNumberKey,
  contactsHomeCountry,
  lookupBatches,
  peopleFromMatches,
} from "./contactMatching.js";

test("every way a Sierra Leone number is saved gives the one form accounts are kept under", () => {
  for (const saved of [
    "076123456",
    "076 123 456",
    "076-123-456",
    "(076) 123 456",
    "76123456",
    "+23276123456",
    "+232 76 123 456",
    "+232 (0)76 123456",
    "0023276123456",
    "23276123456",
    "+23276123456,,12",
    "076123456 ext 4",
  ]) {
    assert.equal(contactNumberKey(saved, "SL"), "+23276123456", saved);
  }
});

test("a number that carries another country's code keeps it", () => {
  assert.equal(contactNumberKey("+44 7700 900123", "SL"), "+447700900123");
  assert.equal(contactNumberKey("+1 (415) 555-0132", "SL"), "+14155550132");
  assert.equal(contactNumberKey("011 232 76 123 456", "US"), "+23276123456");
  assert.equal(contactNumberKey("23276123456", "US"), "+23276123456");
});

test("codes, short numbers and half numbers are not looked up", () => {
  for (const saved of ["*144#", "#31#076123456", "117", "0761", "", null, "Mum"]) {
    assert.equal(contactNumberKey(saved, "SL"), "", String(saved));
  }
});

test("emails match whatever their capitals", () => {
  assert.equal(contactEmailKey(" Aminata@Gmail.com "), "aminata@gmail.com");
  assert.equal(contactEmailKey("aminata"), "");
});

test("local numbers belong to the SIM's country first, then the account's own number", () => {
  assert.equal(contactsHomeCountry({ simCountry: "sl", ownPhone: "+447700900123", chosenCountry: "GB" }), "SL");
  assert.equal(contactsHomeCountry({ ownPhone: "+23276123456", chosenCountry: "US", regionCountry: "US" }), "SL");
  assert.equal(contactsHomeCountry({ chosenCountry: "GH", regionCountry: "US" }), "GH");
  assert.equal(contactsHomeCountry({ regionCountry: "NG" }), "NG");
  assert.equal(contactsHomeCountry(), "");
});

test("a big address book goes in batches, each number once", () => {
  const contacts = Array.from({ length: 1203 }, (_, index) => ({ name: `Person ${index}`, phones: [`+23276${String(100000 + index)}`] }));
  contacts.push({ name: "Again", phones: ["076100000"] });
  const batches = lookupBatches(buildContactLookup(contacts, { countryIso: "SL" }));
  assert.deepEqual(batches.map((batch) => batch.phones.length), [LOOKUP_BATCH, LOOKUP_BATCH, 203]);
  assert.equal(new Set(batches.flatMap((batch) => batch.phones)).size, 1203);
});

test("each account shows the contact as it was saved, once, in name order", () => {
  const lookup = buildContactLookup(
    [
      { name: "", phones: ["076 123 456"] },
      { name: "Mum", phones: ["+232 76 123 456"], emails: ["Mariama@gmail.com"] },
      { name: "abdul tailor", phones: ["077 555 111"] },
      { name: "Not on KunThai", phones: ["078 000 000"] },
    ],
    { countryIso: "SL" },
  );
  const people = peopleFromMatches(
    [
      { user_id: "u1", matched_phone: null, matched_email: "mariama@gmail.com", display_name: "Mariama Kamara" },
      { user_id: "u1", matched_phone: "+23276123456", matched_email: null, display_name: "Mariama Kamara", connected: true },
      { user_id: "u2", matched_phone: "+23277555111", display_name: "Abdul Sesay", username: "abdul" },
      { user_id: "u3", matched_phone: "+23299999999", display_name: "Nobody asked" },
    ],
    lookup,
  );
  assert.deepEqual(people.map((person) => [person.contactName, person.displayName, person.contactValue]), [
    ["abdul tailor", "Abdul Sesay", "077 555 111"],
    ["Mum", "Mariama Kamara", "+232 76 123 456"],
  ]);
  assert.equal(people[1].connected, true);
});

test("the lookup sends numbers and emails only, never a name", () => {
  const service = readFileSync(new URL("./contactsService.js", import.meta.url), "utf8");
  const sent = service.match(/rpc\("find_contacts_on_kunthai", \{([^}]*)\}/)?.[1] || "";
  assert.match(sent, /p_phones/);
  assert.match(sent, /p_emails/);
  assert.doesNotMatch(sent, /name/i);
});
