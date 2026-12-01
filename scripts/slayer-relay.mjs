#!/usr/bin/env node
/**
 * Local Anime Slayer relay.
 *
 * Anime Slayer (anslayer.com) blocks datacenter IPs such as Render's with a
 * Cloudflare 403. This tiny relay runs on a residential connection, forwards
 * the few API calls the player needs, and can publish its public tunnel URL so
 * the deployed site picks it up automatically.
 *
 * Usage:
 *   node scripts/slayer-relay.mjs                 # listen on :8787
 *   node scripts/slayer-relay.mjs --tunnel        # also start a Cloudflare quick tunnel
 *   node scripts/slayer-relay.mjs --publish       # publish the tunnel URL to the site
 *   node scripts/slayer-relay.mjs --tunnel --publish
 */
import http from "node:http";
import https from "node:https";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const PORT = Number(process.env.SLAYER_RELAY_PORT || 8787);
const ORIGIN = "https://anslayer.com";
const CLIENT_ID = "android-app2";
const CLIENT_SECRET = "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PUBLISH_URL =
  process.env.SLAYER_RELAY_PUBLISH_URL ||
  "https://rust-anime.onrender.com/api/admin/relay?key=rust-fix-2026";
const args = new Set(process.argv.slice(2));

function forward(req, res) {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    // Accept both /anime/public/<path> (direct style) and /<path> (Worker
    // style). The deployed site uses the Worker-style root, so /v-qs.php has
    // to become /anime/public/v-qs.php upstream.
    let rawPath = req.url || "/";
    if (!rawPath.startsWith("/anime/public/")) {
      rawPath = "/anime/public" + (rawPath.startsWith("/") ? rawPath : "/" + rawPath);
    }
    const target = new URL(rawPath, ORIGIN);
    const headers = {
      "Client-Id": req.headers["client-id"] || CLIENT_ID,
      "Client-Secret": req.headers["client-secret"] || CLIENT_SECRET,
      Accept: req.headers.accept || "application/json",
      "User-Agent": UA,
      "Accept-Language": "ar,en;q=0.9",
      Referer: "https://anslayer.com/",
    };
    if (req.headers["content-type"]) headers["Content-Type"] = req.headers["content-type"];
    if (body.length) headers["Content-Length"] = String(body.length);

    const started = Date.now();
    const upstream = https.request(
      {
        hostname: target.hostname,
        port: 443,
        path: target.pathname + target.search,
        method: req.method,
        headers,
        timeout: 25000,
      },
      (up) => {
        const outHeaders = {
          "Content-Type": up.headers["content-type"] || "application/octet-stream",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
          "Cache-Control": "no-store",
        };
        res.writeHead(up.statusCode || 502, outHeaders);
        up.pipe(res);
        console.log(
          `[relay] ${req.method} ${target.pathname}${target.search.slice(0, 60)} -> ${up.statusCode} (${Date.now() - started}ms)`
        );
      }
    );
    upstream.on("timeout", () => upstream.destroy(new Error("upstream timeout")));
    upstream.on("error", (err) => {
      console.error(`[relay] ${req.method} ${req.url} -> ${err.message}`);
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({ error: "relay_failed", message: err.message }));
    });
    if (body.length) upstream.write(body);
    upstream.end();
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    });
    res.end();
    return;
  }
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, uptime: process.uptime() }));
    return;
  }
  forward(req, res);
});

server.listen(PORT, () => {
  console.log(`[relay] listening on http://127.0.0.1:${PORT}`);
  if (args.has("--tunnel")) startTunnel();
});

function publish(url) {
  const endpoint = PUBLISH_URL;
  const body = JSON.stringify({ url });
  try {
    const u = new URL(endpoint);
    const mod = u.protocol === "http:" ? http : https;
    const r = mod.request(
      { hostname: u.hostname, port: u.port || (u.protocol === "http:" ? 80 : 443), path: u.pathname + u.search, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } },
      (res) => {
        let t = "";
        res.on("data", (c) => (t += c));
        res.on("end", () => console.log(`[relay] publish -> ${res.statusCode} ${t.slice(0, 120)}`));
      }
    );
    r.on("error", (e) => console.error("[relay] publish failed:", e.message));
    r.write(body);
    r.end();
  } catch (e) {
    console.error("[relay] publish error:", e.message);
  }
}

function startTunnel() {
  const candidates = [
    path.join(os.tmpdir(), "cloudflared.exe"),
    path.join(process.cwd(), "cloudflared.exe"),
    "cloudflared",
  ];
  const bin = candidates.find((p) => p === "cloudflared" || fs.existsSync(p)) || "cloudflared";
  console.log(`[relay] starting cloudflared quick tunnel (${bin})...`);
  const child = spawn(bin, ["tunnel", "--url", `http://127.0.0.1:${PORT}`, "--no-autoupdate"], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let found = false;
  const onData = (buf) => {
    const text = buf.toString();
    const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !found) {
      found = true;
      console.log(`\n[relay] PUBLIC URL: ${m[0]}\n`);
      fs.writeFileSync(path.join(process.cwd(), "slayer-relay-url.txt"), m[0] + "\n");
      if (args.has("--publish")) publish(m[0]);
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code) => {
    console.error(`[relay] cloudflared exited (${code})`);
    if (!found) console.error("[relay] no tunnel URL was produced");
  });
}
