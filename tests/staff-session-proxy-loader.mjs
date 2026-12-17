import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolvePath(dirname(fileURLToPath(import.meta.url)), "..");
const serverShim = pathToFileURL(resolvePath(root, "node_modules/vinext/dist/shims/server.js")).href;
const supabaseMock = pathToFileURL(resolvePath(root, "tests/staff-session-supabase-mock.mjs")).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") return { url: serverShim, shortCircuit: true };
  if (specifier === "@supabase/ssr") return { url: supabaseMock, shortCircuit: true };
  if (context.parentURL?.endsWith("/proxy.ts") && specifier.startsWith(".")) {
    return { url: pathToFileURL(resolvePath(dirname(fileURLToPath(context.parentURL)), `${specifier}.ts`)).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
