"use client";

import { useState } from "react";
import { STAFF_REVOCATION_FAILURE, signOutCurrentAccount } from "@/app/lib/auth/staff-sign-out";
import { supabase } from "@/app/lib/supabase/client";

export default function StaffSignOut() {
  const [failed, setFailed] = useState(false);

  async function signOut() {
    if (!supabase) {
      setFailed(true);
      return;
    }
    setFailed(false);
    const result = await signOutCurrentAccount(supabase, "staff");
    if (!result.ok) {
      setFailed(true);
      return;
    }
    window.location.assign("/");
  }

  return (
    <>
      <button className="staff-console-signout" type="button" onClick={signOut}>Sign out</button>
      {failed ? <p className="staff-console-signout-error" role="alert">{STAFF_REVOCATION_FAILURE}</p> : null}
    </>
  );
}
