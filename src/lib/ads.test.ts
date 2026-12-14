import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adAccountVisibleToClient,
  adAccountsForClientWhere,
} from "./ads";

test("assigned ad account is visible only to its client", () => {
  const account = { clientId: "client-a", shared: false };
  assert.equal(adAccountVisibleToClient(account, "client-a"), true);
  assert.equal(adAccountVisibleToClient(account, "client-b"), false);
});

test("shared ad account is visible to every client, even unassigned", () => {
  assert.equal(
    adAccountVisibleToClient({ clientId: null, shared: true }, "client-a"),
    true,
  );
  assert.equal(
    adAccountVisibleToClient({ clientId: "client-a", shared: true }, "client-b"),
    true,
  );
});

test("unassigned unshared ad account is visible to nobody", () => {
  assert.equal(
    adAccountVisibleToClient({ clientId: null, shared: false }, "client-a"),
    false,
  );
});

test("where clause stays workspace-scoped (tenant isolation)", () => {
  assert.deepEqual(adAccountsForClientWhere("ws-1", "client-a"), {
    workspaceId: "ws-1",
    OR: [{ clientId: "client-a" }, { shared: true }],
  });
});
