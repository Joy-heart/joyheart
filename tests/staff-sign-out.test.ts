import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  MEMBER_SIGNOUT_FAILURE,
  STAFF_REVOCATION_FAILURE,
  STAFF_ROLE_CHECK_FAILURE,
  signOutCurrentAccount,
  signOutScopeForRole,
} from "../app/lib/auth/staff-sign-out.ts";

type Call = { rpc?: string; scope?: string; keys: string[] };

function client(role: unknown, roleError: unknown = null, signOutError: unknown = null) {
  const calls: Call[] = [];
  return {
    calls,
    rpc: async (name: "joyheart_current_staff_role") => {
      calls.push({ rpc: name, keys: [name] });
      return { data: role, error: roleError };
    },
    auth: {
      signOut: async (options: { scope: "local" | "global" }) => {
        calls.push({ scope: options.scope, keys: Object.keys(options) });
        return { error: signOutError };
      },
    },
  };
}

test("staff sign-out revokes every session for the current user only", async () => {
  for (const role of ["moderator", "admin", "super_admin"]) {
    assert.equal(signOutScopeForRole(role), "global");
  }
  const staff = client(null);
  const result = await signOutCurrentAccount(staff, "staff");
  assert.deepEqual(result, { ok: true, scope: "global" });
  assert.deepEqual(staff.calls, [{ scope: "global", keys: ["scope"] }]);
});

test("a staff revocation failure stays signed in and does not reveal session data", async () => {
  const staff = client(null, null, new Error("network down"));
  const result = await signOutCurrentAccount(staff, "staff");
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.message, STAFF_REVOCATION_FAILURE);
  assert.equal(staff.calls.length, 1);
  assert.equal(staff.calls[0].scope, "global");
  assert.doesNotMatch(result.ok ? "" : result.message, /token|jwt|network down/i);
});

test("member sign-out stays local and staff roles use global revocation", async () => {
  assert.equal(signOutScopeForRole(null), "local");
  const member = client(null);
  assert.deepEqual(await signOutCurrentAccount(member, "account"), { ok: true, scope: "local" });
  assert.deepEqual(member.calls[0], { rpc: "joyheart_current_staff_role", keys: ["joyheart_current_staff_role"] });
  assert.deepEqual(member.calls[1], { scope: "local", keys: ["scope"] });

  for (const role of ["moderator", "admin", "super_admin"]) {
    const staff = client(role);
    assert.deepEqual(await signOutCurrentAccount(staff, "account"), { ok: true, scope: "global" });
    assert.deepEqual(staff.calls[1], { scope: "global", keys: ["scope"] });
  }
});

test("member and staff sign-out failures do not revoke the wrong account", async () => {
  const member = client(null, null, new Error("offline"));
  const memberResult = await signOutCurrentAccount(member, "account");
  assert.equal(memberResult.ok, false);
  if (!memberResult.ok) assert.equal(memberResult.message, MEMBER_SIGNOUT_FAILURE);
  assert.equal(member.calls[1].scope, "local");

  const unknown = client(null, new Error("network down"));
  const unknownResult = await signOutCurrentAccount(unknown, "account");
  assert.deepEqual(unknownResult, { ok: false, scope: null, message: STAFF_ROLE_CHECK_FAILURE });
  assert.equal(unknown.calls.length, 1);

  const moderator = client("moderator", null, new Error("network down"));
  const moderatorResult = await signOutCurrentAccount(moderator, "account");
  assert.equal(moderatorResult.ok, false);
  if (!moderatorResult.ok) assert.equal(moderatorResult.message, STAFF_REVOCATION_FAILURE);
  assert.equal(moderator.calls.filter((call) => call.scope === "local").length, 0);
});

test("thrown role-check and sign-out failures stay on the safe message", async () => {
  const roleCalls: string[] = [];
  const roleThrew = {
    rpc: async (name: "joyheart_current_staff_role") => {
      roleCalls.push(name);
      throw new Error("role rpc exploded");
    },
    auth: {
      signOut: async () => {
        roleCalls.push("sign-out");
        return { error: null };
      },
    },
  };
  assert.deepEqual(await signOutCurrentAccount(roleThrew, "account"), {
    ok: false,
    scope: null,
    message: STAFF_ROLE_CHECK_FAILURE,
  });
  assert.deepEqual(roleCalls, ["joyheart_current_staff_role"]);

  const globalThrew = {
    calls: [] as string[],
    rpc: async () => ({ data: "admin", error: null }),
    auth: {
      signOut: async (options: { scope: "local" | "global" }) => {
        globalThrew.calls.push(options.scope);
        throw new Error("global logout exploded");
      },
    },
  };
  assert.deepEqual(await signOutCurrentAccount(globalThrew, "staff"), {
    ok: false,
    scope: "global",
    message: STAFF_REVOCATION_FAILURE,
  });
  assert.deepEqual(await signOutCurrentAccount(globalThrew, "account"), {
    ok: false,
    scope: "global",
    message: STAFF_REVOCATION_FAILURE,
  });
  assert.deepEqual(globalThrew.calls, ["global", "global"]);

  const localThrew = {
    calls: [] as string[],
    rpc: async () => ({ data: null, error: null }),
    auth: {
      signOut: async (options: { scope: "local" | "global" }) => {
        localThrew.calls.push(options.scope);
        throw new Error("local logout exploded");
      },
    },
  };
  assert.deepEqual(await signOutCurrentAccount(localThrew, "account"), {
    ok: false,
    scope: "local",
    message: MEMBER_SIGNOUT_FAILURE,
  });
  assert.deepEqual(localThrew.calls, ["local"]);
});

test("the staff button revokes globally and member auth flows stay local", () => {
  const staffButton = readFileSync(new URL("../app/components/staff/StaffSignOut.tsx", import.meta.url), "utf8");
  const header = readFileSync(new URL("../app/components/SiteHeader.tsx", import.meta.url), "utf8");
  const auth = readFileSync(new URL("../app/components/auth/AuthForms.tsx", import.meta.url), "utf8");
  assert.match(staffButton, /signOutCurrentAccount\(supabase, "staff"\)/);
  assert.match(staffButton, /STAFF_REVOCATION_FAILURE/);
  assert.doesNotMatch(staffButton, /scope:\s*"local"|userId|email/);
  assert.match(header, /signOutCurrentAccount\(supabase, "account"\)/);
  assert.doesNotMatch(header, /scope:\s*"local"/);
  assert.match(auth, /signOut\(\{ scope: "local" \}\)/);
});
