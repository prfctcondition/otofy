# VPN & DPI-Bypass Setup Guide for Otofy

**English** · [Русский](VPN_GUIDE.ru.md)

If tracks fail to search or play in **Otofy**, downloads return `403 Forbidden`, or covers, lyrics, cloud sync, or auto-updates do not load, the cause is almost always **proxy mode**, **split routing**, or **ISP DPI filtering / regional blocks**.

This guide is derived directly from Otofy's source code (`electron/`, `src/`, `cloudflare-worker/`) and tailored for popular VPN and DPI-bypass clients commonly used in restricted regions (including Russia).

---

## Table of Contents

1. [Core Rule: Use TUN Mode, Not System Proxy](#1-core-rule-use-tun-mode-not-system-proxy)
2. [Processes (`.exe`) for App-Based Routing](#2-processes-exe-for-app-based-routing)
3. [Full Otofy Domain List](#3-full-otofy-domain-list)
4. [What Must Stay Direct (Bypass VPN)](#4-what-must-stay-direct-bypass-vpn)
5. [Ready-to-Use Client Configurations](#5-ready-to-use-client-configurations)
   - [NekoBox / NekoRay / Throne (sing-box)](#nekobox--nekoray--throne-sing-box)
   - [v2rayN (Xray / sing-box)](#v2rayn-xray--sing-box)
   - [Hiddify (Hiddify Next)](#hiddify-hiddify-next)
   - [Happ](#happ)
   - [Clash Verge Rev / Mihomo](#clash-verge-rev--mihomo)
   - [AmneziaVPN / AmneziaWG](#amneziavpn--amneziawg)
   - [Zapret (`zapret-discord-youtube` by Flowseal)](#zapret-zapret-discord-youtube-by-flowseal)
   - [ByeDPI / ByeByeDPI & Proxifier](#byedpi--byebyedpi--proxifier)
6. [Troubleshooting Common Issues](#6-troubleshooting-common-issues)
7. [Why YouTube Works in a Browser but Fails in Otofy](#7-why-youtube-works-in-a-browser-but-fails-in-otofy)

---

## 1. Core Rule: Use TUN Mode, Not System Proxy

Otofy uses **three separate networking stacks** at the same time:

| Stack | Traffic Covered | Respects Windows System Proxy? |
|---|---|---|
| **Chromium / Electron `net.fetch`** (`setProxy({ mode: 'system' })`) | UI requests, `<audio>` / `hls.js` streaming, YouTube API (`innertubeService`, `ytResolver`), YouTube audio downloads to temp files (`downloadService`), lyrics, Otofy Cloud / Listen Together | Yes |
| **Node.js `globalThis.fetch` (`undici`)** | SoundCloud API & HLS manifests (`scResolver`, `cloudSyncService`), **YouTube stream verification (`verifyStreamUrl`)**, Spotify import (`spotifyService`, `songRequestService`), artwork cache (`coverCacheService`), auto-updater (`updateService`) | **No** — bypasses system proxy! |
| **Bundled `ffmpeg.exe`** | Direct HLS streaming for **SoundCloud** downloads *(YouTube audio is fetched via `net.fetch` first and passed as a local file)* | **No** — bypasses system proxy! |

> **Takeaway:**
> Enable **TUN mode** (virtual network adapter / VPN mode) with Administrator privileges so **all three stacks** (`Otofy.exe`, Node.js `fetch`, and `ffmpeg.exe`) are routed properly.
> In **System Proxy-only** mode, `verifyStreamUrl`, SoundCloud, covers, Spotify imports, and updates bypass the proxy and go straight through your ISP.

> **Critical note on `403 Forbidden` (`googlevideo.com`):**
> YouTube binds signed `googlevideo.com` URLs to the **exit IP of the requester** (`&ip=...`).
> If `music.youtube.com` / `youtube.com` go direct (or through VPN server A) while `googlevideo.com` goes through VPN server B (or vice versa), YouTube immediately returns **`403 Forbidden`**.
> **All Google/YouTube domains must exit through the same route and IP address.**

> [!WARNING]
> **Prefer a clean VPN (TUN) over Zapret — especially don't run them together.**
> DPI-bypass tools like **Zapret** (`winws.exe` / WinDivert) intercept and mutate raw packets at the OS driver level. Running Zapret simultaneously with a VPN — or relying on aggressive fake/split TLS strategies against Cloudflare-backed endpoints — can corrupt TLS handshakes, stall Range requests, split exit routes, and cause random `403` errors or infinite buffering in Otofy. On a **clean VPN in TUN mode** (with Zapret stopped or Otofy domains excluded), everything works far more reliably.

---

## 2. Processes (`.exe`) for App-Based Routing

If your VPN client supports process-based routing (in TUN mode):

| Process | Default Path (Windows) | Purpose |
|---|---|---|
| `Otofy.exe` | `%LOCALAPPDATA%\Programs\Otofy\Otofy.exe` | Main app, YouTube/SoundCloud streaming, search, lyrics, cloud sync, YouTube downloads, auto-updater |
| `ffmpeg.exe` | `%LOCALAPPDATA%\Programs\Otofy\resources\app.asar.unpacked\node_modules\@ffmpeg-installer\win32-x64\ffmpeg.exe` | Required **only for SoundCloud downloads** (YouTube files are downloaded by `Otofy.exe`) |

> **Tip:** prefer matching the bundled `ffmpeg.exe` via `process_path` / `process_path_regex` instead of a bare `ffmpeg.exe` name so unrelated system installs of FFmpeg are unaffected.

---

## 3. Full Otofy Domain List

All domains below are verified directly against Otofy's source code (`electron/services/*`, `src/services/*`, `cloudflare-worker/*`).

### A. YouTube & YouTube Music (must share **one** route)

| Domain (suffix) | Purpose | Required |
|---|---|---|
| `music.youtube.com` | Search, charts, recommendations, Wave, library, account sync | Yes |
| `youtube.com` (`www.youtube.com`) | Link resolution, Innertube player endpoints, `Referer` | Yes |
| `youtu.be` | Short track links pasted into search or import | Recommended |
| `youtubei.googleapis.com` | Internal YouTube Innertube API | Yes |
| `googlevideo.com` | **Audio streams** (`rr*.sn-*.googlevideo.com`) | Yes |
| `ytimg.com` (`i.ytimg.com`) | Track thumbnails and artwork | Yes |
| `ggpht.com` (`yt3.ggpht.com`) | Artist avatars and YouTube Music covers | Yes |
| `googleusercontent.com` (`lh3.googleusercontent.com`, `yt3.googleusercontent.com`) | Album/playlist covers from YouTube Music | Yes |
| `accounts.google.com`, `accounts.youtube.com`, `myaccount.google.com` | YouTube Music sign-in cookies | Only for YouTube login |
| `gstatic.com` | Google sign-in page assets | Only for YouTube login |

### B. SoundCloud

| Domain (suffix) | Purpose | Required |
|---|---|---|
| `soundcloud.com` | Main site, `client_id` lookup, `Referer`/`Origin`, account login | Yes |
| `on.soundcloud.com` | Short SoundCloud links | Recommended |
| `api-v2.soundcloud.com` | Search, metadata, playlists, stream URL resolution | Yes |
| `sndcdn.com` | Static JS (`a-v2.sndcdn.com`), covers (`i1`–`i4.sndcdn.com`), HLS/progressive audio (`cf-hls-media.sndcdn.com`, `cf-media.sndcdn.com`, `cf-hls-opus-media.sndcdn.com`, `cf-preview-media.sndcdn.com`) | Yes |
| `soundcloud.cloud` | Modern AAC HLS streams (`playback.media-streaming.soundcloud.cloud`, `license.media-streaming.soundcloud.cloud`) | Yes |

### C. Lyrics

| Domain (suffix) | Purpose | Required |
|---|---|---|
| `lrclib.net` | Primary synchronized lyrics provider (LRC) | Yes |
| `lrc.red` | Word-level sync and fallback lyrics lookup | Yes |

### D. Otofy Cloud, Listen Together & Auto-Updater

| Domain (suffix) | Purpose | Required |
|---|---|---|
| `otofy-cloud.otofy.workers.dev` *(or `workers.dev`)* | Cloudflare Worker: auth, cloud sync (HTTPS + WSS), **Listen Together** rooms, update check proxy (`/v1/update/latest`) | Yes (for cloud sync / Listen Together / auto-updates) |
| `github.com` | Fallback update checks and release pages | Recommended |
| `api.github.com` | Fallback GitHub Releases API (Tier 2) | Recommended |
| `githubusercontent.com` (`objects.githubusercontent.com`, `release-assets.githubusercontent.com`) | Direct installer `.exe` downloads (GitHub release redirects) | Yes (for auto-updates) |
| `prfctcondition.github.io` | Listen Together web invite page (`join.html`) | Recommended |

> **About Supabase (`*.supabase.co`):**
> **You do NOT need to add `supabase.co` to your VPN.** All client authentication and sync requests are proxied through `otofy-cloud.otofy.workers.dev`.

### E. Spotify Import (Optional)

| Domain (suffix) | Purpose | Required |
|---|---|---|
| `open.spotify.com` | Public playlist import (`/embed/...`, `/oembed`) | Only for Spotify import |
| `api-partner.spotify.com` | Playlist track listing (`pathfinder/v1/query`) | Only for Spotify import |

### F. Web Fonts (Optional, Cosmetic)

| Domain (suffix) | Purpose | Required |
|---|---|---|
| `fonts.googleapis.com` | UI and landing page fonts | No |
| `fonts.gstatic.com` | Font files | No |

---

## 4. What Must Stay Direct (Bypass VPN)

Keep these local addresses and ports **out of the VPN tunnel** so local features keep working:

- **Loopback & private LAN:** `localhost`, `127.0.0.1`, `::1`, `192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12` (`ip_is_private: true`)
- **OBS Overlay:** `127.0.0.1:19847` (TCP)
- **Otofy Connect (LAN phone control):** `49217` (TCP HTTP/WS) and `49218` (UDP broadcast discovery)
- **Discord Rich Presence:** local named pipe `\\.\pipe\discord-ipc-0` (no external domains)
- **Streamer.bot Webhook** *(if Song Requests are enabled)*: your local Streamer.bot URL

---

## 5. Ready-to-Use Client Configurations

### NekoBox / NekoRay / Throne (sing-box)

> On Windows, **Throne** is the actively maintained successor to NekoRay (`sing-box` core). Run with **TUN Mode** enabled (as Administrator).

**Option 1 — simplest & safest (by process):**
Open **Preferences → Routing Settings → Custom route (JSON)** and add:

```json
{
  "rules": [
    {
      "ip_is_private": true,
      "outbound": "direct"
    },
    {
      "process_name": [
        "Otofy.exe"
      ],
      "outbound": "proxy"
    },
    {
      "process_path_regex": [
        ".*\\\\Otofy\\\\.*\\\\ffmpeg\\.exe$"
      ],
      "outbound": "proxy"
    }
  ]
}
```

**Option 2 — by domain suffix:**

```json
{
  "rules": [
    {
      "ip_is_private": true,
      "outbound": "direct"
    },
    {
      "domain_suffix": [
        "youtube.com",
        "youtu.be",
        "youtubei.googleapis.com",
        "googlevideo.com",
        "ytimg.com",
        "ggpht.com",
        "googleusercontent.com",
        "accounts.google.com",
        "myaccount.google.com",
        "gstatic.com",
        "soundcloud.com",
        "sndcdn.com",
        "soundcloud.cloud",
        "lrclib.net",
        "lrc.red",
        "otofy-cloud.otofy.workers.dev",
        "workers.dev",
        "github.com",
        "api.github.com",
        "githubusercontent.com",
        "prfctcondition.github.io",
        "open.spotify.com",
        "api-partner.spotify.com"
      ],
      "outbound": "proxy"
    }
  ]
}
```

> On **NekoBox for Android**, enable VPN mode and use the same `domain_suffix` entries under **Route Settings** (`process_name` rules do not apply on Android).

---

### v2rayN (Xray / sing-box)

1. Update to **v2rayN v7+** and enable **Enable Tun** (TUN mode, as Administrator).
2. Under **Settings → Regional presets setting**, select **Russia** (uses `runetfreedom` lists so domestic traffic stays `direct` and blocked services go `proxy`).
3. Open **Settings → Routing Setting** and add a rule **above** general rules targeting `proxy`:
   - **Domain (Xray syntax):**
     ```text
     domain:youtube.com
     domain:youtu.be
     domain:youtubei.googleapis.com
     domain:googlevideo.com
     domain:ytimg.com
     domain:ggpht.com
     domain:googleusercontent.com
     domain:accounts.google.com
     domain:myaccount.google.com
     domain:gstatic.com
     domain:soundcloud.com
     domain:sndcdn.com
     domain:soundcloud.cloud
     domain:lrclib.net
     domain:lrc.red
     domain:otofy-cloud.otofy.workers.dev
     domain:github.com
     domain:api.github.com
     domain:githubusercontent.com
     domain:prfctcondition.github.io
     domain:open.spotify.com
     domain:api-partner.spotify.com
     ```
   - Or under **Process** (when using `sing-box` core + TUN), add `Otofy.exe` and the path to bundled `ffmpeg.exe`.
4. Ensure `geoip:private` → `direct` stays at the **very top** (for OBS and Otofy Connect).

---

### Hiddify (Hiddify Next)

Hiddify runs on the `sing-box` core:

1. Enable **TUN / VPN Service** *(do not use System Proxy alone)*.
2. Go to **Settings → Routing** and set **Region: Russia** (keeps local domains/IPs direct while proxying YouTube, SoundCloud, Cloudflare, and GitHub).
3. Optionally add the domains from [Section 3](#3-full-otofy-domain-list) to custom proxy rules (or select the app in **App-based routing** on Android).
4. Keep **Bypass LAN** / `geoip-private` enabled for **Otofy Connect** and **OBS Overlay**.

---

### Happ

1. Use **VPN / TUN mode** *(default on iOS/Android)*.
2. If your subscription already ships with Russia bypass rules, verify these domains are routed via `proxy`:
   - `youtube.com`, `googlevideo.com`, `youtubei.googleapis.com`, `ytimg.com`, `ggpht.com`, `googleusercontent.com`
   - `soundcloud.com`, `sndcdn.com`, `soundcloud.cloud`
   - `lrclib.net`, `lrc.red`
   - `otofy-cloud.otofy.workers.dev` (or `workers.dev`)
   - `github.com`, `githubusercontent.com`, `prfctcondition.github.io`
   - `open.spotify.com`, `api-partner.spotify.com` *(for Spotify import)*
3. If using allowlist-style split tunneling, add all domains above (or route the app directly on mobile) and never send `youtube.com` and `googlevideo.com` through different exit nodes.

---

### Clash Verge Rev / Mihomo

1. Enable **TUN Mode** in the main window (instead of System Proxy alone).
2. In your profile (**Merge / Script / Global Extend Config**), prepend these rules before `MATCH`:

```yaml
prepend-rules:
  # Localhost, LAN, OBS Overlay (19847), and Otofy Connect (49217/49218) — always DIRECT
  - IP-CIDR,127.0.0.0/8,DIRECT,no-resolve
  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve
  - IP-CIDR,172.16.0.0/12,DIRECT,no-resolve
  - IP-CIDR,192.168.0.0/16,DIRECT,no-resolve

  # Option A: route all of Otofy (and its bundled ffmpeg for SoundCloud) via PROXY
  - PROCESS-NAME,Otofy.exe,PROXY
  - PROCESS-PATH-REGEX,.*\\Otofy\\.*\\ffmpeg\.exe$,PROXY

  # Option B: route by domain (replace PROXY with your proxy group name if different)
  - DOMAIN-SUFFIX,youtube.com,PROXY
  - DOMAIN-SUFFIX,youtu.be,PROXY
  - DOMAIN-SUFFIX,youtubei.googleapis.com,PROXY
  - DOMAIN-SUFFIX,googlevideo.com,PROXY
  - DOMAIN-SUFFIX,ytimg.com,PROXY
  - DOMAIN-SUFFIX,ggpht.com,PROXY
  - DOMAIN-SUFFIX,googleusercontent.com,PROXY
  - DOMAIN-SUFFIX,accounts.google.com,PROXY
  - DOMAIN-SUFFIX,myaccount.google.com,PROXY
  - DOMAIN-SUFFIX,gstatic.com,PROXY
  - DOMAIN-SUFFIX,soundcloud.com,PROXY
  - DOMAIN-SUFFIX,sndcdn.com,PROXY
  - DOMAIN-SUFFIX,soundcloud.cloud,PROXY
  - DOMAIN-SUFFIX,lrclib.net,PROXY
  - DOMAIN-SUFFIX,lrc.red,PROXY
  - DOMAIN-SUFFIX,otofy-cloud.otofy.workers.dev,PROXY
  - DOMAIN-SUFFIX,workers.dev,PROXY
  - DOMAIN-SUFFIX,github.com,PROXY
  - DOMAIN-SUFFIX,api.github.com,PROXY
  - DOMAIN-SUFFIX,githubusercontent.com,PROXY
  - DOMAIN-SUFFIX,prfctcondition.github.io,PROXY
  - DOMAIN-SUFFIX,open.spotify.com,PROXY
  - DOMAIN-SUFFIX,api-partner.spotify.com,PROXY
```

> Keep either **Option A** (process-based, recommended) or **Option B** (domain-based). Option A guarantees `youtube.com` and `googlevideo.com` always share one exit IP.

---

### AmneziaVPN / AmneziaWG

Important limitation of **AmneziaVPN**:
- Native **Site-based split tunneling** uses **IPv4/CIDR JSON entries**, not dynamic domain suffixes — domains must be pre-resolved to IP ranges.
- On Windows, **App-based split tunneling** typically acts as an *exclusion list* (selected `.exe` files bypass the VPN).

**Recommended setup for AmneziaVPN:**
1. **Best & most reliable:** route **all traffic through VPN** and exclude local/domestic sites or apps via split tunneling. Both `Otofy.exe` and `ffmpeg.exe` then share one clean exit IP with zero `403` errors.
2. If you specifically need *only selected sites via VPN*:
   - Use router-level FQDN routing (e.g., Keenetic / Entware with `sing-box` or `nfqws`), or import pre-resolved IPv4 CIDRs in Amnezia's JSON format:
     ```json
     [
       {
         "hostname": "googlevideo.com",
         "ips": ["142.250.0.0/15"],
         "ip": "142.250.0.0/15"
       }
     ]
     ```
   - **Caveat:** `googlevideo.com` and Cloudflare (`sndcdn.com`, `workers.dev`, `lrc.red`) rotate across large IP pools; partial/stale IP lists frequently cause timeouts or `403 Forbidden`, and very large JSON lists can slow down the desktop client UI.
3. Make sure `Otofy.exe` is **not** accidentally added to Windows app exclusions, and keep local LAN accessible for **Otofy Connect** (`49217`/`49218`) and **OBS** (`127.0.0.1:19847`).

---

### Zapret (`zapret-discord-youtube` by Flowseal)

> [!CAUTION]
> **Recommended only as a fallback without a VPN.**
> Whenever possible, run Otofy over a **clean VPN in TUN mode with Zapret disabled**. Because Zapret injects modified/fake TCP/UDP packets via the WinDivert driver, it frequently conflicts with VPN virtual adapters and can disrupt Otofy's streaming pipeline:
> - **Driver-level conflict with VPNs:** running `winws.exe` alongside a TUN VPN causes double packet interception, dropped connections, TLS handshake resets, or unpredictable routing.
> - **Fragile Cloudflare & CDN behavior:** `workers.dev` (Cloud Sync / Listen Together), `sndcdn.com`, `soundcloud.cloud`, and `lrc.red` can stall or return errors under `fake`/`multisplit` strategies when ISP DPI rules shift.
> - **Long-lived media streams & Range requests:** `googlevideo.com` verification (`verifyStreamUrl`), chunked playback, and `ffmpeg.exe` HLS downloads are more sensitive to packet reordering/loss than ordinary web browsing.
> - **No IP change (geo-blocks still fail):** Zapret only masks DPI signatures — it cannot bypass server-side Russian IP blocks (`open.spotify.com`, geo-restricted SoundCloud tracks, etc.).
>
> If you *must* use a VPN and Zapret at the same time, either stop `winws.exe` while testing issues or exclude Otofy's domains in `lists/list-exclude-user.txt` so they pass unmodified through your VPN.

If you are **not** using a VPN and want to try Zapret standalone:

1. Add these domains to `lists/list-general-user.txt` (create the file if missing; subdomains are matched automatically):

```text
# YouTube / YouTube Music
youtube.com
youtu.be
youtubei.googleapis.com
googlevideo.com
ytimg.com
ggpht.com
googleusercontent.com
accounts.google.com
myaccount.google.com
gstatic.com

# SoundCloud
soundcloud.com
sndcdn.com
soundcloud.cloud

# Lyrics
lrclib.net
lrc.red

# Otofy Cloud / Listen Together / Updater
otofy-cloud.otofy.workers.dev
workers.dev
github.com
api.github.com
githubusercontent.com
prfctcondition.github.io

# Spotify (only needed for Spotify playlist import)
open.spotify.com
api-partner.spotify.com
```

2. Keep `ipset-all.txt` up to date via `service.bat` and pick a `general` strategy that works cleanly with your ISP.
3. **Limitations (when a real VPN is required):**
   - Zapret only defeats **DPI/throttling** — it does **not** change your IP. Services that geo-block Russian IPs (e.g., `open.spotify.com`, certain SoundCloud/Cloudflare routes, or `lrc.red`) still require a real VPN.
   - **Never mix** Zapret on `youtube.com` with a VPN on `googlevideo.com` — mismatched IPs trigger `403 Forbidden`.
   - If a Cloudflare-backed domain (`workers.dev`, `sndcdn.com`) breaks under your chosen strategy, test another `general` preset or move that domain to `list-exclude-user.txt` and route it via VPN.

---

### ByeDPI / ByeByeDPI & Proxifier

- **ByeDPI / ByeByeDPI** expose a local **SOCKS5 proxy** (e.g., `127.0.0.1:1080`).
- On **Windows**, System Proxy mode does **not** catch Node.js `fetch()` (`verifyStreamUrl`, SoundCloud, covers, Spotify, updates) or `ffmpeg.exe`.
- Prefer a **TUN-capable VPN**, or force `Otofy.exe` and the bundled `ffmpeg.exe` through your SOCKS5 proxy using **Proxifier** (keeping `localhost`, `127.0.0.1`, `192.168.*.*`, and `10.*.*.*` set to `Direct`).

---

## 6. Troubleshooting Common Issues

| Symptom | Likely Cause | Fix |
|---|---|---|
| Search works, but YouTube tracks won't play or downloads fail with **`403 Forbidden`** | 1) System Proxy without TUN (`verifyStreamUrl` bypasses proxy)<br>2) `youtube.com` and `googlevideo.com` exit via different IPs<br>3) **Zapret** running alongside VPN (WinDivert conflict / split routing)<br>4) Blocked/flagged datacenter IP on your VPN node | Stop **Zapret** (`winws.exe`) and enable a clean VPN in **TUN mode**; route all Google/YouTube domains (or all of `Otofy.exe`) via **one** exit node; try a cleaner VPN location |
| YouTube works, **SoundCloud** fails (or SC downloads fail) | 1) No TUN (`scResolver` uses Node `fetch`)<br>2) Missing `sndcdn.com` / `soundcloud.cloud`<br>3) Bundled `ffmpeg.exe` blocked during SC download | Enable **TUN** and include `soundcloud.com`, `sndcdn.com`, `soundcloud.cloud`, and bundled `ffmpeg.exe` |
| Lyrics always show `No lyrics found` | `lrclib.net` or `lrc.red` unreachable / Cloudflare throttled | Route `lrclib.net` and `lrc.red` through VPN or `list-general-user.txt` |
| Missing album/playlist covers | `ytimg.com`, `ggpht.com`, `googleusercontent.com`, or `i1-i4.sndcdn.com` blocked (fetched via Node `fetch` in `coverCacheService`) | Enable **TUN** and add cover CDN domains |
| **Cloud Sync / Listen Together** or update modal fails | `otofy-cloud.otofy.workers.dev` / `workers.dev` blocked, or GitHub installer redirect (`githubusercontent.com`) blocked | Route `otofy-cloud.otofy.workers.dev`, `github.com`, `api.github.com`, and `githubusercontent.com` through VPN |
| **Spotify** playlist import fails | Spotify geo-blocks Russian IPs (`open.spotify.com`, `api-partner.spotify.com`) — Zapret cannot bypass geo-blocks | Route `open.spotify.com` and `api-partner.spotify.com` through a VPN |
| **Otofy Connect** or **OBS Overlay** stops working | VPN captures loopback / LAN traffic | Enable `Bypass LAN` / `ip_is_private: true → direct`, keeping ports `19847`, `49217`, and `49218` local |
| YouTube Music login fails | Google auth domains blocked or split from `music.youtube.com` | Route `accounts.google.com`, `accounts.youtube.com`, `myaccount.google.com`, and `gstatic.com` through the same VPN node as `music.youtube.com` |

---

## 7. Why YouTube Works in a Browser but Fails in Otofy

1. **Browser VPN extensions** only proxy browser tabs — they do not touch `Otofy.exe` or `ffmpeg.exe`.
2. **System Proxy without TUN** lets Electron's UI through, while **Node.js `fetch()`** (`verifyStreamUrl`, SoundCloud, covers, Spotify, updates) bypasses the proxy completely.
3. **Split exit IPs:** if `music.youtube.com` uses your home IP (Zapret) and `googlevideo.com` uses a VPN IP (or load-balanced nodes), Google rejects the signed URL with **`403 Forbidden`**.
4. **VPN IP reputation:** overloaded or free VPN IPs are frequently rate-limited or rejected with `403` by Google and Cloudflare — switching to another node usually resolves it immediately.
5. **UDP/QUIC or IPv6 leaks:** if your ISP drops QUIC (UDP `443`) or your VPN mishandles IPv6, disable IPv6 on the adapter or force TCP/TLS in your VPN client.
