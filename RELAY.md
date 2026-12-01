# Arabic playback relay (Anime Slayer)

The site streams Arabic **hardsubbed** episodes from Anime Slayer. Anime
Slayer's Cloudflare rules reject requests coming from datacenters, so Render
always gets `403`. A tiny relay that runs on a home connection forwards the
three API calls the player needs and publishes its public tunnel URL to the
site.

```
browser → rust-anime.onrender.com/api/player
              │  (server-side)
              ▼
        relay URL from `app_settings` table
              │
              ▼
   https://<random>.trycloudflare.com  →  Cloudflare quick tunnel
              │
              ▼
       127.0.0.1:8787 (this computer)  →  https://anslayer.com/anime/public/…
```

The video itself (`s5.anslayer.com/.../h.mp4?token=…`) is fetched directly by
the viewer's browser, not through the relay, so bandwidth stays local to the
viewer.

## Keep it running

* `start-slayer-relay.bat` — starts the relay and its tunnel in a console.
* `run-slayer-relay.vbs` — same thing, hidden. A shortcut to this file lives in
  `shell:startup`, so the relay starts when you log in.
* Runtime binaries and logs: `%LOCALAPPDATA%\slayer-relay\`
  (`node.exe`, `cloudflared.exe`, `relay.log`).

If the computer is off, the site falls back to the TMDB/IMDb players, which are
correct but only have English (or no) subtitles.

## How the site finds the relay

On startup (and every 10 minutes) the relay POSTs its tunnel URL to
`/api/admin/relay?key=…`. The player reads `app_settings.slayer_relay_url` and
caches it for a minute, so a new tunnel URL takes effect without a redeploy.
`SLAYER_PROXY_URL` still overrides everything if you ever deploy a permanent
Worker instead.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Player shows an English embed | `%LOCALAPPDATA%\slayer-relay\relay.log`; is `node.exe` running? |
| `403` in the player logs | The relay is up but the tunnel URL is stale — restart the relay; it republishes. |
| `429` in the relay log | Anime Slayer rate-limited this IP. Wait a few minutes; don't run audits in parallel with playback. |
| Tunnel URL changed | Nothing to do: the relay publishes it on startup. |
