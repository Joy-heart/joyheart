import { resolve as resolvePath } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = resolvePath(fileURLToPath(new URL(".", import.meta.url)), "..");
const serverShim = pathToFileURL(resolvePath(root, "node_modules/vinext/dist/shims/server.js")).href;
function localModule(specifier) {
  const base = resolvePath(root, specifier.startsWith("@/") ? specifier.slice(2) : specifier);
  for (const candidate of [base, base + ".ts", base + ".tsx", base + ".js", resolvePath(base, "index.ts")]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  throw new Error("Unable to resolve test module: " + specifier);
}
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") return { url: serverShim, shortCircuit: true };
  if (specifier === "mediabunny") return { url: localModule("tests/voice-note-mediabunny-mock.mjs"), shortCircuit: true };
  if (specifier === "@/app/lib/supabase/server") return { url: localModule("tests/voice-note-server-mock.mjs"), shortCircuit: true };
  if (specifier === "@/app/lib/supabase/admin") return { url: localModule("tests/voice-note-admin-mock.mjs"), shortCircuit: true };
  if (specifier.startsWith("@/")) return { url: localModule(specifier), shortCircuit: true };
  return nextResolve(specifier, context);
}
