"use client";

import { useEffect } from "react";
import { resolveJoyheartTheme } from "@/app/lib/staff/staff-theme";

export default function StaffTheme() {
  useEffect(() => {
    const root = document.documentElement;
    const declared = root.dataset.theme;
    const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const previous = declared;
    root.dataset.theme = resolveJoyheartTheme(declared, systemDark);
    return () => {
      if (previous) root.dataset.theme = previous;
      else delete root.dataset.theme;
    };
  }, []);
  return null;
}
