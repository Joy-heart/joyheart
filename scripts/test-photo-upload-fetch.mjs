import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const routeSource = await readFile(resolve(root, "app/api/profile-photos/route.ts"), "utf8");
if (!routeSource.includes('redirect: "manual"')) {
  throw new Error('Upload route must call the photo processor with redirect: "manual".');
}
if (routeSource.includes('redirect: "error"')) {
  throw new Error('Upload route still contains redirect: "error", which Workers reject.');
}

const workerdCandidates = [
  resolve(root, "node_modules/@cloudflare/workerd-linux-64/bin/workerd"),
  resolve(root, "node_modules/workerd/bin/workerd"),
];
let workerdBin;
for (const candidate of workerdCandidates) {
  try {
    await readFile(candidate);
    workerdBin = candidate;
    break;
  } catch {}
}
if (!workerdBin) throw new Error("workerd binary was not found. Run npm ci first.");

const body = "jpeg-bytes-0123456789";
if (Buffer.byteLength(body) !== 21) throw new Error("Fixture body length changed.");

const upstream = createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const received = Buffer.concat(chunks);
    if (request.url === "/redirect") {
      response.writeHead(302, { location: "https://example.invalid/stolen" });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(received);
  });
});
await new Promise((resolveListen) => upstream.listen(0, "127.0.0.1", resolveListen));
const upstreamPort = upstream.address().port;
const dir = await mkdtemp(resolve(tmpdir(), "joyheart-photo-fetch-"));
const workerJs = `export default {
  async fetch(request) {
    const url = new URL(request.url);
    const mode = url.searchParams.get("mode");
    const target = url.searchParams.get("target");
    try {
      const response = await fetch(target, { method: "POST", body: ${JSON.stringify(body)}, redirect: mode });
      const echoed = await response.arrayBuffer();
      return Response.json({
        ok: true,
        status: response.status,
        type: response.type,
        location: response.headers.get("location"),
        echoed: echoed.byteLength,
      });
    } catch (error) {
      return Response.json({ ok: false, fetchError: error instanceof Error ? error.message : String(error) });
    }
  },
};
`;
const config = `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    (name = "main", worker = .mainWorker),
    (name = "internet", network = (allow = ["public", "private", "127.0.0.1/32", "::1/128"])),
  ],
  sockets = [ (name = "http", address = "127.0.0.1:0", http = (), service = "main") ],
);
const mainWorker :Workerd.Worker = (
  compatibilityDate = "2026-11-08",
  compatibilityFlags = ["nodejs_compat"],
  modules = [ (name = "worker.js", esModule = embed "worker.js") ],
  globalOutbound = "internet",
);
`;
await writeFile(resolve(dir, "worker.js"), workerJs);
await writeFile(resolve(dir, "config.capnp"), config);
const child = spawn(workerdBin, ["serve", resolve(dir, "config.capnp"), "--control-fd=3"], { stdio: ["ignore", "pipe", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });
function controlPort() {
  return new Promise((resolvePort, rejectPort) => {
    const timer = setTimeout(() => rejectPort(new Error("workerd did not report a port.\n" + stderr)), 20000);
    const lines = createInterface({ input: child.stdio[3] });
    lines.on("line", (line) => {
      try {
        const message = JSON.parse(line);
        if (message.port) { clearTimeout(timer); lines.close(); resolvePort(message.port); }
      } catch {}
    });
    child.on("exit", (code) => { clearTimeout(timer); rejectPort(new Error("workerd exited " + code + ".\n" + stderr)); });
  });
}
try {
  const port = await controlPort();
  const base = `http://127.0.0.1:${port}`;
  const manual = await (await fetch(`${base}/?mode=manual&target=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/echo`)}`)).json();
  const redirected = await (await fetch(`${base}/?mode=manual&target=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/redirect`)}`)).json();
  const rejected = await (await fetch(`${base}/?mode=error&target=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/echo`)}`)).json();
  const result = { manual, redirected, redirectErrorRejected: typeof rejected.fetchError === "string" && rejected.fetchError.includes("fetch_redirect_error") };
  if (!manual.ok || manual.status !== 200 || manual.type !== "default" || manual.location !== null || manual.echoed !== 21) throw new Error("manual redirect did not echo the body: " + JSON.stringify(result));
  if (!redirected.ok || redirected.status !== 302 || redirected.location !== "https://example.invalid/stolen" || redirected.echoed !== 0) throw new Error("redirect was followed or not exposed: " + JSON.stringify(result));
  if (!result.redirectErrorRejected) throw new Error("redirect mode error was not rejected: " + JSON.stringify(rejected));
  console.log(JSON.stringify(result));
} finally {
  child.kill("SIGTERM");
  upstream.close();
  await rm(dir, { recursive: true, force: true });
}
