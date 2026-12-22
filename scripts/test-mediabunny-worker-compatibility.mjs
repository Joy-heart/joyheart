import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import esbuild from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temp = await mkdtemp(resolve(tmpdir(), "joyheart-mediabunny-worker-"));
const fixtureDir = resolve(temp, "fixtures");
const port = 8795;
let worker;
let workerLog = "";
const ffmpeg = (args) => {
  const result = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error("ffmpeg fixture generation failed: " + result.stderr);
};
const makeAudio = (name, duration, format, codec) => {
  const output = resolve(fixtureDir, name);
  const input = ["-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${duration}`, "-t", String(duration), "-vn"];
  if (codec === "opus") input.push("-c:a", "libopus", "-b:a", "24k");
  else input.push("-c:a", "aac", "-b:a", "32k");
  input.push("-f", format, output);
  ffmpeg(input);
  return output;
};

try {
  await mkdir(fixtureDir, { recursive: true });
  const valid = [
    { path: makeAudio("valid.webm", 2, "webm", "opus"), mime: "audio/webm" },
    { path: makeAudio("valid.mp4", 2, "mp4", "aac"), mime: "audio/mp4" },
    { path: makeAudio("valid.ogg", 2, "ogg", "opus"), mime: "audio/ogg" },
  ];
  const tooLong = makeAudio("too-long.webm", 121, "webm", "opus");
  const videoOnly = resolve(fixtureDir, "video-only.mp4");
  ffmpeg(["-f", "lavfi", "-i", "color=c=black:s=32x32:d=1", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", videoOnly]);
  const mixedAudioVideo = resolve(fixtureDir, "mixed-audio-video.mp4");
  ffmpeg([
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
    "-f", "lavfi", "-i", "color=c=black:s=32x32:d=2",
    "-t", "2", "-c:a", "aac", "-b:a", "32k", "-c:v", "libx264",
    "-pix_fmt", "yuv420p", "-shortest", mixedAudioVideo,
  ]);

  const entry = resolve(temp, "worker-entry.mjs");
  await writeFile(entry, `
import { Input, BlobSource, ALL_FORMATS } from "mediabunny";
export default {
  async fetch(request) {
    try {
      const mime = request.headers.get("content-type") || "application/octet-stream";
      const bytes = await request.arrayBuffer();
      const input = new Input({ source: new BlobSource(new Blob([bytes], { type: mime })), formats: ALL_FORMATS });
      const tracks = await input.getAudioTracks();
      const videoTracks = await input.getVideoTracks();
      if (tracks.length === 0) return Response.json({ ok: false, reason: "no_audio_track" }, { status: 415 });
      if (videoTracks.length !== 0) return Response.json({ ok: false, reason: "video_track_present" }, { status: 415 });
      const duration = await input.computeDuration();
      if (!Number.isFinite(duration) || duration <= 0 || duration > 120) {
        return Response.json({ ok: false, reason: "duration_out_of_range", duration }, { status: 415 });
      }
      return Response.json({ ok: true, duration, audioTracks: tracks.length });
    } catch (error) {
      return Response.json({ ok: false, reason: "parse_error", message: error instanceof Error ? error.message : String(error) }, { status: 415 });
    }
  }
};
`);
  await esbuild.build({
    absWorkingDir: root,
    nodePaths: [resolve(root, "node_modules")],
    entryPoints: [entry],
    outfile: resolve(temp, "worker.js"),
    bundle: true,
    format: "esm",
    platform: "browser",
    conditions: ["browser", "import"],
    target: "es2022",
    packages: "bundle",
    logLevel: "silent",
  });
  await writeFile(resolve(temp, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "main", worker = .mainWorker) ],
  sockets = [ (name = "http", address = "127.0.0.1:${port}", http = (), service = "main") ],
);
const mainWorker :Workerd.Worker = (
  compatibilityDate = "2026-11-08",
  modules = [ (name = "worker.js", esModule = embed "worker.js") ],
);
`);
  const workerd = resolve(root, "node_modules/@cloudflare/workerd-linux-64/bin/workerd");
  worker = spawn(workerd, ["serve", resolve(temp, "config.capnp")], { stdio: ["ignore", "pipe", "pipe"] });
  worker.stdout.on("data", chunk => { workerLog = (workerLog + chunk.toString()).slice(-4000); });
  worker.stderr.on("data", chunk => { workerLog = (workerLog + chunk.toString()).slice(-4000); });

  const deadline = Date.now() + 20000;
  let ready = false;
  while (Date.now() < deadline) {
    if (worker.exitCode !== null) throw new Error("workerd exited early: " + workerLog);
    try { const response = await fetch(`http://127.0.0.1:${port}`); if (response.status) { ready = true; break; } } catch {}
    await delay(250);
  }
  if (!ready) throw new Error("workerd did not start: " + workerLog);

  const request = async (path, mime) => {
    const bytes = await readFile(path);
    const response = await fetch(`http://127.0.0.1:${port}`, { method: "POST", headers: { "content-type": mime }, body: bytes });
    return { status: response.status, ...(await response.json()) };
  };
  const results = [];
  for (const fixture of valid) {
    const result = await request(fixture.path, fixture.mime);
    if (result.status !== 200 || result.ok !== true || result.audioTracks < 1 || result.duration < 1.8 || result.duration > 2.5) {
      throw new Error("Valid audio fixture failed in workerd: " + JSON.stringify({ fixture: fixture.path, result }));
    }
    results.push({ format: fixture.mime, ...result });
  }
  const overLimit = await request(tooLong, "audio/webm");
  if (overLimit.status !== 415 || overLimit.reason !== "duration_out_of_range") throw new Error("121-second audio was not rejected: " + JSON.stringify(overLimit));
  const noAudio = await request(videoOnly, "video/mp4");
  if (noAudio.status !== 415 || noAudio.reason !== "no_audio_track") throw new Error("Video-only media was not rejected: " + JSON.stringify(noAudio));
  const mixed = await request(mixedAudioVideo, "audio/mp4");
  if (mixed.status !== 415 || mixed.reason !== "video_track_present") throw new Error("Audio-plus-video media was not rejected: " + JSON.stringify(mixed));
  const corruptPath = resolve(fixtureDir, "corrupt.webm");
  await writeFile(corruptPath, Buffer.from("not a media container"));
  const corrupt = await request(corruptPath, "audio/webm");
  if (corrupt.status !== 415 || corrupt.ok !== false) throw new Error("Corrupt media was not rejected: " + JSON.stringify(corrupt));

  const evidence = {
    runtime: "Cloudflare workerd",
    parser: "mediabunny core package",
    checks: results,
    rejected: { over120Seconds: overLimit, noAudioTrack: noAudio, videoTrackPresent: mixed, corruptContainer: corrupt },
    note: "Compatibility investigation only; production upload endpoint remains fail-closed.",
  };
  const artifactDir = resolve(root, "artifacts");
  await mkdir(artifactDir, { recursive: true });
  await writeFile(resolve(artifactDir, "mediabunny-worker-compatibility.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  if (worker && worker.exitCode === null) {
    try { process.kill(worker.pid, "SIGTERM"); } catch {}
  }
  await rm(temp, { recursive: true, force: true });
}
