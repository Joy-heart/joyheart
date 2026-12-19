import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import esbuild from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(resolve(root, "package.json"));
const source = await readFile(resolve(root, "app/lib/photos/image-validation.ts"), "utf8");
if (/const codecsReady = \(async \(\) =>/.test(source) || /startCodecs\(\)\(\s*\)/.test(source)) {
  throw new Error("Codec startup still runs at module scope. Workers reject that as jpeg_decoder_warmup.");
}
if (!source.includes("function ensureCodecsReady")) {
  throw new Error("Codec startup must be deferred until a request calls ensureCodecsReady().");
}

const JPEG_BASE64 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////2wBDAVVaWnhpeOuCguv/////////////////////////////////////////////////////////////////////////wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIgAf//Z";
const WEBP_BASE64 = "UklGRjwAAABXRUJQVlA4IDAAAAAQAgCdASoCAAIAAQAcJaACdLoB+AH4AAPIAP7i4L/20MU+IP2Tf/vvhlvdv/MUAAA=";

function decodeBase64(value) {
  return Buffer.from(value, "base64");
}
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const typeBytes = Buffer.from(type);
  const output = Buffer.alloc(12 + data.length);
  output.writeUInt32BE(data.length, 0);
  typeBytes.copy(output, 4);
  data.copy(output, 8);
  output.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 8 + data.length);
  return output;
}
function syntheticPng(width, height) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const offset = row + 1 + x * 4;
      raw[offset] = (x * 255) / Math.max(1, width - 1);
      raw[offset + 1] = (y * 255) / Math.max(1, height - 1);
      raw[offset + 2] = 160;
      raw[offset + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const dir = await mkdtemp(resolve(tmpdir(), "joyheart-codec-cold-"));
const simdShim = resolve(dir, "simd-shim.mjs");
await writeFile(simdShim, `export async function simd() {
  return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]));
}
`);
const entry = resolve(dir, "worker-entry.mjs");
await writeFile(entry, `import { validateAndNormalizePhoto, PhotoValidationError } from ${JSON.stringify(resolve(root, "app/lib/photos/image-validation.ts"))};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const mime = url.searchParams.get("mime") ?? "";
    try {
      const bytes = await request.arrayBuffer();
      const output = await validateAndNormalizePhoto(bytes, mime);
      return Response.json({
        ok: true,
        width: output.width,
        height: output.height,
        mimeType: output.mimeType,
        sourceMimeType: output.sourceMimeType,
        bytes: output.fileSizeBytes,
      });
    } catch (error) {
      const stage = error instanceof PhotoValidationError ? error.stage : "unexpected";
      return Response.json({
        ok: false,
        stage,
        message: error instanceof Error ? error.message : "Photo processing failed.",
      }, { status: 422 });
    }
  },
};
`);

const wasmFiles = new Map();
const wasmModulePlugin = {
  name: "joyheart-wasm-module",
  setup(build) {
    build.onResolve({ filter: /\.wasm\?module$/ }, (args) => ({
      path: args.path,
      namespace: "joyheart-wasm-module",
      pluginData: { resolveDir: args.resolveDir },
    }));
    build.onLoad({ filter: /.*/, namespace: "joyheart-wasm-module" }, async (args) => {
      const specifier = args.path.slice(0, -"?module".length);
      const file = args.path.startsWith(".")
        ? resolve(args.pluginData.resolveDir, specifier)
        : require.resolve(specifier);
      const moduleName = file.split("/").pop();
      wasmFiles.set(moduleName, file);
      return {
        contents: `export { default } from ${JSON.stringify(moduleName)};\n`,
        loader: "js",
      };
    });
    build.onResolve({ filter: /\.wasm$/ }, (args) => {
      if (wasmFiles.has(args.path)) return { path: args.path, external: true };
      return null;
    });
  },
};

await esbuild.build({
  absWorkingDir: root,
  entryPoints: [entry],
  outfile: resolve(dir, "worker.js"),
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  alias: { "@": root, "wasm-feature-detect": simdShim },
  plugins: [wasmModulePlugin],
  logLevel: "silent",
});

const port = 8794;
const { copyFile } = await import("node:fs/promises");
for (const [moduleName, file] of wasmFiles) {
  await copyFile(file, resolve(dir, moduleName));
}
const wasmModules = [...wasmFiles.keys()].map((name) => `    (name = ${JSON.stringify(name)}, wasm = embed ${JSON.stringify(name)}),`).join("\n");
await writeFile(resolve(dir, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "main", worker = .mainWorker) ],
  sockets = [ (name = "http", address = "127.0.0.1:${port}", http = (), service = "main") ],
);
const mainWorker :Workerd.Worker = (
  compatibilityDate = "2026-11-08",
  compatibilityFlags = ["nodejs_compat"],
  modules = [
    (name = "worker.js", esModule = embed "worker.js"),
${wasmModules}
  ],
);
`);

const workerd = resolve(root, "node_modules/@cloudflare/workerd-linux-64/bin/workerd");
const child = spawn(workerd, ["serve", resolve(dir, "config.capnp")], { stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });

async function ready() {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("workerd exited early.\n" + stderr);
    try {
      const cold = await upload(decodeBase64(JPEG_BASE64), "image/jpeg");
      if (!cold.body.ok || cold.body.stage === "jpeg_decoder_warmup") {
        throw new Error("Cold-start JPEG upload failed: " + JSON.stringify(cold.body));
      }
      return cold;
    } catch (error) {
      if (error instanceof Error && /fetch failed|ECONNREFUSED|ECONNRESET/.test(error.message)) {
        await new Promise((resolveWait) => setTimeout(resolveWait, 200));
        continue;
      }
      throw error;
    }
  }
  throw new Error("Codec worker did not start.\n" + stderr);
}

async function upload(bytes, mime) {
  const response = await fetch(`http://127.0.0.1:${port}/?mime=${encodeURIComponent(mime)}`, {
    method: "POST",
    body: bytes,
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.json();
  return { status: response.status, body };
}

try {
  const cold = await ready();
  const jpeg = decodeBase64(JPEG_BASE64);
  const webp = decodeBase64(WEBP_BASE64);
  const png = syntheticPng(2, 2);
  const largePng = syntheticPng(960, 540);
  const cases = [
    ["cold jpeg", jpeg, "image/jpeg", 2, 2],
    ["repeat jpeg", jpeg, "image/jpeg", 2, 2],
    ["third jpeg", jpeg, "image/jpeg", 2, 2],
    ["png", png, "image/png", 2, 2],
    ["webp", webp, "image/webp", 2, 2],
    ["android image/jpg", jpeg, "image/jpg", 2, 2],
    ["android empty mime", jpeg, "", 2, 2],
    ["android octet-stream", jpeg, "application/octet-stream", 2, 2],
    ["large png", largePng, "image/png", 960, 540],
  ];
  const results = [];
  for (const [label, bytes, mime, width, height] of cases) {
    const result = await upload(bytes, mime);
    if (!result.body.ok || result.body.width !== width || result.body.height !== height || result.body.mimeType !== "image/webp") {
      throw new Error(label + " failed: " + JSON.stringify(result));
    }
    results.push({ label, width: result.body.width, height: result.body.height, bytes: result.body.bytes });
  }
  const concurrent = await Promise.all([1, 2, 3, 4].map(() => upload(jpeg, "image/jpeg")));
  if (concurrent.some((result) => !result.body.ok || result.body.width !== 2)) {
    throw new Error("Concurrent JPEG uploads failed: " + JSON.stringify(concurrent));
  }
  const invalid = await upload(Buffer.from("not an image"), "image/jpeg");
  if (invalid.body.ok || invalid.body.stage === "jpeg_decoder_warmup" || invalid.body.stage === "jpeg_decoder_init") {
    throw new Error("Invalid image was accepted or mislabeled as a decoder startup failure: " + JSON.stringify(invalid));
  }
  const truncated = await upload(jpeg.subarray(0, jpeg.length - 2), "image/jpeg");
  if (truncated.body.ok || truncated.body.stage === "jpeg_decoder_warmup" || truncated.body.stage === "jpeg_decoder_init") {
    throw new Error("Truncated JPEG was accepted or blamed on decoder startup: " + JSON.stringify(truncated));
  }
  const evidence = {
    success: true,
    runtime: "workerd production-style global scope",
    coldStart: { width: cold.body.width, height: cold.body.height, bytes: cold.body.bytes },
    results,
    concurrent: concurrent.length,
    invalidStage: invalid.body.stage,
    truncatedStage: truncated.body.stage,
  };
  const evidenceDir = resolve(root, "artifacts");
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(resolve(evidenceDir, "photo-codec-cold-start-evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  child.kill("SIGTERM");
  await rm(dir, { recursive: true, force: true });
}
