<div align="center">

  <img src="./readme-assets/hero-showcase.png" alt="Otofy desktop interface" width="100%" />

  <br />
  <br />

  <h1>音 · Otofy</h1>

  <p>
    Local-first desktop music player with YouTube Music and SoundCloud streaming.<br />
    No accounts, no ads, no telemetry.
  </p>

  <p>
    <a href="https://github.com/prfctcondition/otofy/releases/latest">
      <img src="https://img.shields.io/github/v/release/prfctcondition/otofy?label=Release&color=142347&style=flat-square" alt="Latest release" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-27272A?style=flat-square" alt="Platform" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-27272A?style=flat-square" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="https://github.com/prfctcondition/otofy/releases/latest">
      <strong>Download for Windows (.exe)</strong>
    </a>
    &nbsp;·&nbsp;
    <a href="#linux">
      <strong>Download for Linux (.AppImage / .deb / .rpm / .pacman)</strong>
    </a>
    &nbsp;·&nbsp;
    <a href="https://github.com/prfctcondition/otofy-mobile/releases/latest">
      <strong>Download for Android (.apk)</strong>
    </a>
    &nbsp;·&nbsp;
    <a href="#building-from-source">Build from source</a>
    &nbsp;·&nbsp;
    <a href="https://github.com/prfctcondition/otofy/releases">Changelog</a>
    &nbsp;·&nbsp;
    <a href="#regional-restrictions--vpn-setup">VPN Guide (EN / RU)</a>
  </p>

</div>

---

## Overview

Otofy combines streaming from **YouTube Music** and **SoundCloud** with a fast local library stored in `IndexedDB`. Everything stays on your machine — playlists, liked tracks, listening history, offline downloads, and local audio files — without sign-ups, subscriptions, or background tracking.

---

## Features

### Audio & Playback
- **Dual-Deck Engine**: Web Audio API A/B pipeline with seamless crossfade (`0–10s`) and gapless queue transitions.
- **10-Band Graphic Equalizer**: Real-time biquad filter bank (`32 Hz` – `16 kHz`, `±12 dB`) with built-in presets.
- **Background Reliability**: `backgroundThrottling: false`, `powerSaveBlocker` during playback, and a 12-second buffering watchdog with automatic stream cache invalidation so playback stays alive while minimized or in fullscreen games.
- **Synced Lyrics**: Click-to-seek synchronized lyrics (LRCLIB) in both the sidebar and GPU-composited fullscreen mode.

### Catalog, Discovery & Import
- **Dual-Source Streaming**: Search YouTube Music and SoundCloud together or filter by source, with `ALL | CLEAN | RAW` search modes, right-click track context menus, inline playlist Play/Pause, and direct URL resolution.
- **My Wave, Weekly Genre Picks & 45+ Scenes**: Personalized stream (`Remix` / `Tune`), **Weekly Picks for You** (curated mixes generated from your favorite genres that quietly refresh every 7 days across all 8 languages), **Discover Weekly**, **Trending**, and a **Moods & Genres** explorer covering 45+ subgenres.
- **Instant Library & Playlist Import**: Import your **Spotify** playlists & Liked Songs (preserving original `Date Added` timestamps) with silent background stream matching and a compact progress widget in the top bar; connect **YouTube** via official system-browser Google OAuth 2.0 PKCE or **SoundCloud**; or paste any public playlist link.
- **Optional Otofy Cloud, Otofy Connect & Listen Together**: Sync playlists, likes, original dates, and cropped WebP profile avatars across devices; control playback bidirectionally and hand off audio seamlessly between Desktop and [Otofy Mobile](https://github.com/prfctcondition/otofy-mobile) over local Wi-Fi (**Otofy Connect**); or host real-time **Listen Together** rooms with join approval and synchronized playback.

### Offline & Local Library
- **Batch Downloader**: Download albums or full playlists with bundled FFmpeg transcoding, parallel worker limits, and embedded ID3 tags + `500×500` cover art.
- **Local Audio Files**: Scan and play local `.mp3`, `.flac`, `.opus`, and `.m4a` folders with metadata extraction.
- **Portable Backups & Sharing**: Export/import your entire library via `.oto` files or share individual playlists using link-free JSON codes.
- **Power Workflow**: Multi-select (`Ctrl/Cmd + Click`, `Shift + Click`), drag-and-drop queue reordering, Add to Queue from any track menu, deterministic Recents sorting, offline album snapshots, and exportable playback/network diagnostic logs in Settings.

### Performance & Desktop Integration
- **High-Refresh-Rate UI**: Native VSync rendering adapted to your monitor refresh rate (`60` – `240+ Hz`), virtualized track tables for `1000+` track playlists, and a dedicated local artwork cache (`otofy-art://`).
- **Focus Sleep**: Automatically pauses visual animation loops when minimized or unfocused to keep idle CPU/GPU near zero without affecting audio, Discord RPC, or OBS output.
- **Minimalist Themes & Layout**: Light mode and True OLED Dark mode (`#000000`) with synchronized View Transition switching, a resizable/collapsible sidebar, and **8 languages** (`EN`, `RU`, `ES`, `ZH`, `FR`, `JA`, `DE`, `PT`).
- **Native Integrations**: Windows taskbar thumbnail controls (`Like`, `Prev`, `Play/Pause`, `Next`), dynamic window titles, Windows SMTC, Discord Rich Presence, and OBS integration.

---

<div align="center">
  <img src="./readme-assets/genres-showcase.png" alt="Otofy Moods and Genres explorer" width="100%" />
  <p><sub>Moods & Genres explorer with 45+ curated subgenres and scenes.</sub></p>
</div>

---

<div align="center">
  <img src="./readme-assets/lyrics-showcase.png" alt="Otofy fullscreen synchronized lyrics" width="100%" />
  <p><sub>Fullscreen synchronized lyrics with click-to-seek navigation.</sub></p>
</div>

---

## Installation

### Windows
1. Download `Otofy-Windows-installer.exe` from the [latest release](https://github.com/prfctcondition/otofy/releases/latest).
2. Run the installer and launch Otofy from your Desktop or Start Menu.

### Linux
Native `x64` packages are built automatically on every release (Wayland + X11, MPRIS2 media keys, XDG autostart, Flatpak/Snap Discord RPC):

- **Kali / Ubuntu / Debian / Linux Mint / Pop!_OS (`.deb`):**
  ```bash
  sudo apt install ./Otofy-Linux-x64.deb
  ```
- **Fedora / openSUSE / RHEL (`.rpm`):**
  ```bash
  sudo dnf install ./Otofy-Linux-x64.rpm
  ```
- **Arch Linux / Manjaro / EndeavourOS / CachyOS (`.pacman`):**
  ```bash
  sudo pacman -U ./Otofy-Linux-x64.pacman
  ```
- **Universal (any distro, SteamOS — `.AppImage` with built-in 1-click auto-update):**
  ```bash
  chmod +x Otofy-Linux-x64.AppImage
  ./Otofy-Linux-x64.AppImage
  # On Ubuntu 24.04+ with AppArmor restrictions, add --no-sandbox if needed
  ```

### Building from Source
Requires **Node.js 18+** and **Git**.

```bash
git clone https://github.com/prfctcondition/otofy.git
cd otofy
npm install

# Run in development
npm run electron:dev

# Build Windows installer -> release/Otofy-Windows-installer.exe
npm run dist

# Build Linux packages (.AppImage, .deb, .rpm, .pacman, .tar.gz)
npm run dist:linux
```

---

## Regional Restrictions & VPN Setup

If tracks fail to load, downloads return `403 Forbidden`, or lyrics, covers, cloud sync, or updates do not work due to regional restrictions or DPI filtering (for example, in Russia), see the VPN & DPI-bypass guide:

**[English](docs/VPN_GUIDE.md)** · **[Русский](docs/VPN_GUIDE.ru.md)**

It includes:
- Full list of Otofy domains and processes (`Otofy.exe`, bundled `ffmpeg.exe`) audited from source
- Why **TUN mode** is recommended over System Proxy
- Ready-to-use rules for **NekoBox / NekoRay / Throne**, **v2rayN**, **Hiddify**, **Happ**, **Clash Verge Rev / Mihomo**, **AmneziaVPN**, **Zapret**, and **ByeDPI / Proxifier**

---

## Stack

Electron 36 · React 19 · TypeScript 5.8 · Tailwind CSS 4 · Zustand · Dexie (IndexedDB) · Web Audio API · hls.js · FFmpeg

---

## Support & License

Otofy is free and open-source under the [MIT License](LICENSE).
If you find it useful, you can support development on [Ko-fi](https://ko-fi.com/prfctcondition).
