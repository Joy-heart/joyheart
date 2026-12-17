import { resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolvePath(fileURLToPath(new URL(".", import.meta.url)), "..");
const serverShim = pathToFileURL(resolvePath(root, "node_modules/vinext/dist/shims/server.js")).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") return { url: serverShim, shortCircuit: true };
  if (specifier === "@/app/lib/supabase/server") {
    return { url: pathToFileURL(resolvePath(root, "tests/photo-cleanup-server-mock.mjs")).href, shortCircuit: true };
  }
  if (specifier === "@/app/lib/supabase/admin") {
    return { url: pathToFileURL(resolvePath(root, "tests/photo-cleanup-admin-mock.mjs")).href, shortCircuit: true };
  }
  if (specifier.startsWith("@/")) {
    return { url: pathToFileURL(resolvePath(root, specifier.slice(2))).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
