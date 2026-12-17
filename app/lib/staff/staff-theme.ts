export type JoyheartTheme = "light" | "dark";

// JoyHeart publishes a light site theme and has no member appearance setting.
// An explicit light or dark choice wins. "system" is the only case that may
// consult the operating system. Anything else stays light.
export function resolveJoyheartTheme(preference: string | null | undefined, systemDark = false): JoyheartTheme {
  if (preference === "dark" || preference === "light") return preference;
  if (preference === "system") return systemDark ? "dark" : "light";
  return "light";
}
