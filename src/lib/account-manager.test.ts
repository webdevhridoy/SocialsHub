import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SKIP_ASSIGNMENT,
  accountHealth,
  deleteConfirmationMatches,
  deleteDecision,
  suggestedClientId,
  validateAssignments,
} from "./account-manager";

const NOW = new Date("2026-12-14T00:00:00Z");

test("accountHealth derives expired / expiring / disconnected", () => {
  assert.equal(accountHealth("connected", null, NOW), "connected");
  assert.equal(
    accountHealth("connected", new Date("2027-06-01T00:00:00Z"), NOW),
    "connected",
  );
  assert.equal(
    accountHealth("connected", new Date("2026-12-18T00:00:00Z"), NOW),
    "expiring_soon",
  );
  assert.equal(
    accountHealth("connected", new Date("2026-12-01T00:00:00Z"), NOW),
    "expired",
  );
  assert.equal(accountHealth("disconnected", null, NOW), "disconnected");
  assert.equal(
    accountHealth("needs_reauthorization", null, NOW),
    "needs_reauthorization",
  );
});

test("deleteDecision allows only history-free accounts", () => {
  assert.deepEqual(
    deleteDecision({
      destinations: 0,
      comments: 0,
      accountInsights: 0,
      postInsights: 0,
    }),
    { allowed: true },
  );
  const blocked = deleteDecision({
    destinations: 3,
    comments: 12,
    accountInsights: 30,
    postInsights: 4,
  });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.equal(blocked.total, 49);
    assert.match(blocked.reason, /3 post destination/);
    assert.match(blocked.reason, /Disconnect/);
  }
});

test("validateAssignments accepts skips and in-workspace clients", () => {
  const valid = new Set(["client-a", "client-b"]);
  const result = validateAssignments(
    ["client-a", SKIP_ASSIGNMENT, "client-b"],
    3,
    valid,
  );
  assert.deepEqual(result, {
    ok: true,
    assignments: [
      { index: 0, clientId: "client-a" },
      { index: 2, clientId: "client-b" },
    ],
    skipped: 1,
  });
});

test("validateAssignments rejects forged / missing choices wholesale", () => {
  const valid = new Set(["client-a"]);
  assert.equal(validateAssignments(["other-tenant"], 1, valid).ok, false);
  assert.equal(validateAssignments([null], 1, valid).ok, false);
  assert.equal(validateAssignments([], 2, valid).ok, false);
  assert.equal(validateAssignments([""], 1, valid).ok, false);
});

test("deleteConfirmationMatches is trim/case-insensitive but exact", () => {
  assert.equal(deleteConfirmationMatches("  Krishi Bazar ", "Krishi Bazar"), true);
  assert.equal(deleteConfirmationMatches("krishi bazar", "Krishi Bazar"), true);
  assert.equal(deleteConfirmationMatches("Krishi", "Krishi Bazar"), false);
  assert.equal(deleteConfirmationMatches("", "Krishi Bazar"), false);
});

test("suggestedClientId matches brand names in Page/IG names", () => {
  const clients = [
    { id: "krishi", name: "Krishi Bazar" },
    { id: "turf", name: "TurfFlow" },
    { id: "raifa", name: "Raifa's Mart" },
  ];
  assert.equal(suggestedClientId("Krishi Bazar - কৃষিবাজার", null, clients), "krishi");
  assert.equal(suggestedClientId("@krishibazar.si", "krishibazar.si", clients), "krishi");
  assert.equal(suggestedClientId("TurfFlow", null, clients), "turf");
  assert.equal(suggestedClientId("Raifa's Mart", null, clients), "raifa");
  assert.equal(suggestedClientId("Some Other Page", null, clients), null);
});
