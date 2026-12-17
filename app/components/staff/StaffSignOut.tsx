"use client";

import { useState } from "react";
import { supabase } from "@/app/lib/supabase/client";

export default function StaffSignOut() {
  const [failed, setFailed] = useState(false);

  async function signOut() {
    if (!supabase) {
      setFailed(true);
      return;
    }
    setFailed(false);
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) {
      setFailed(true);
      return;
    }
    window.location.assign("/");
  }

  return (
    <>
      <button className="staff-console-signout" type="button" onClick={signOut}>Sign out</button>
      {failed ? <p className="staff-console-signout-error" role="alert">We could not sign you out. Please try again.</p> : null}
    </>
  );
}
