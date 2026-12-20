# Настройка VPN и обхода блокировок для Otofy (RU)

[English](VPN_GUIDE.md) · **Русский**

Если в **Otofy** не ищутся или не воспроизводятся треки, падают загрузки с ошибкой `403 Forbidden`, не подгружаются обложки, тексты песен, облачная синхронизация или автообновления — причина почти всегда в **режиме прокси**, **раздельной маршрутизации** или **блокировке/троттлинге DPI (ТСПУ)** отдельных доменов.

Этот гайд составлен напрямую по исходному коду Otofy (`electron/`, `src/`, `cloudflare-worker/`) и адаптирован под популярные в России VPN- и DPI-клиенты.

---

## Содержание

1. [Главное правило: почему нужен TUN, а не System Proxy](#1-главное-правило-почему-нужен-tun-а-не-system-proxy)
2. [Процессы (`.exe`) для правил по приложениям](#2-процессы-exe-для-правил-по-приложениям)
3. [Полный список доменов Otofy](#3-полный-список-доменов-otofy)
4. [Что обязательно оставить напрямую (DIRECT)](#4-что-обязательно-оставить-напрямую-direct)
5. [Готовые настройки под популярные клиенты](#5-готовые-настройки-под-популярные-клиенты)
   - [NekoBox / NekoRay / Throne (sing-box)](#nekobox--nekoray--throne-sing-box)
   - [v2rayN (Xray / sing-box)](#v2rayn-xray--sing-box)
   - [Hiddify (Hiddify Next)](#hiddify-hiddify-next)
   - [Happ](#happ)
   - [Clash Verge Rev / Mihomo](#clash-verge-rev--mihomo)
   - [AmneziaVPN / AmneziaWG](#amneziavpn--amneziawg)
   - [Zapret (`zapret-discord-youtube` от Flowseal)](#zapret-zapret-discord-youtube-от-flowseal)
   - [ByeDPI / ByeByeDPI и Proxifier](#byedpi--byebyedpi-и-proxifier)
6. [Диагностика типовых проблем](#6-диагностика-типовых-проблем)
7. [Почему «YouTube в браузере открывается, а в Otofy — ошибка»](#7-почему-youtube-в-браузере-открывается-а-в-otofy--ошибка)

---

## 1. Главное правило: почему нужен TUN, а не System Proxy

Внутри Otofy одновременно работают **три разных сетевых стека**:

| Стек | Что через него идёт | Слушает ли Windows System Proxy? |
|---|---|---|
| **Chromium / Electron `net.fetch`** (`setProxy({ mode: 'system' })`) | Интерфейс, аудиопотоки `<audio>` / `hls.js`, YouTube API (`innertubeService`, `ytResolver`), загрузка YouTube-аудио во временный файл (`downloadService`), тексты песен, Otofy Cloud / Listen Together | ✅ Да |
| **Node.js `globalThis.fetch` (`undici`)** | SoundCloud API и HLS-манифесты (`scResolver`, `cloudSyncService`), **проверка ссылки YouTube (`verifyStreamUrl`)**, импорт Spotify (`spotifyService`, `songRequestService`), кэш обложек (`coverCacheService`), автообновление (`updateService`) | ❌ **Нет** — идёт в обход системного прокси! |
| **Встроенный `ffmpeg.exe`** | Прямое чтение HLS-потока **SoundCloud** при скачивании треков *(YouTube скачивается через `net.fetch`, поэтому туда передаётся уже локальный файл)* | ❌ **Нет** — идёт в обход системного прокси! |

> **Вывод:**
> Включайте **TUN-режим** (виртуальный сетевой адаптер / VPN mode) с правами администратора — он перехватывает трафик **всех трёх стеков** (`Otofy.exe`, Node.js `fetch` и `ffmpeg.exe`).
> В режиме **System Proxy** (без TUN) часть запросов (`verifyStreamUrl`, SoundCloud, обложки, Spotify, обновления) идёт напрямую через российского провайдера и отваливается по таймауту или блокировке.

> **Критично про `403 Forbidden` на YouTube (`googlevideo.com`):**
> YouTube подписывает ссылки `googlevideo.com` под **IP-адрес того клиента, который запросил поток** (параметр `&ip=...`).
> Если `music.youtube.com` / `youtube.com` идут напрямую (или через один VPN-сервер), а `googlevideo.com` — через другой (или наоборот), сервер сразу вернёт **`403 Forbidden`**.
> **Все домены Google/YouTube должны идти через ОДИН и тот же маршрут (один и тот же выходной IP)!**

> [!WARNING]
> **Лучше чистый VPN (TUN), чем Zapret — особенно не включайте их одновременно.**
> Инструменты обхода DPI вроде **Zapret** (`winws.exe` / драйвер WinDivert) перехватывают и модифицируют сетевые пакеты на уровне ОС. В связке с VPN — или при агрессивных стратегиях `fake`/`multisplit` на доменах за Cloudflare — это может ломать TLS-рукопожатия, подвешивать Range-запросы, разделять маршруты и вызывать плавающие `403` или вечную загрузку треков. На **чистом VPN в TUN-режиме** (с выключенным Zapret или исключёнными доменами Otofy) всё работает заметно стабильнее.

---

## 2. Процессы (`.exe`) для правил по приложениям

Если ваш VPN-клиент поддерживает маршрутизацию по процессам (в TUN-режиме):

| Процесс | Путь по умолчанию (Windows) | Зачем нужен |
|---|---|---|
| `Otofy.exe` | `%LOCALAPPDATA%\Programs\Otofy\Otofy.exe` | Основное приложение, потоки YouTube/SoundCloud, поиск, лирика, облако, скачивание YouTube, автообновление |
| `ffmpeg.exe` | `%LOCALAPPDATA%\Programs\Otofy\resources\app.asar.unpacked\node_modules\@ffmpeg-installer\win32-x64\ffmpeg.exe` | Нужен **только для скачивания треков с SoundCloud** (YouTube-файлы уже скачивает `Otofy.exe`) |

> **Совет:** в правилах по `process_name` лучше указывать **полный путь** к `ffmpeg.exe` (через `process_path`), чтобы не заворачивать в VPN посторонние копии `ffmpeg.exe`, если они есть в системе.

---

## 3. Полный список доменов Otofy

Все домены ниже подтверждены по исходникам (`electron/services/*`, `src/services/*`, `cloudflare-worker/*`).

### A. YouTube и YouTube Music (обязательно **одним маршрутом**)

| Домен (суффикс) | Назначение | Обязательно |
|---|---|---|
| `music.youtube.com` | Поиск, рекомендации, чарты, Wave, библиотека, синхронизация аккаунта | Да |
| `youtube.com` (`www.youtube.com`) | Резолвинг ссылок, плеерные запросы Innertube, `Referer` | Да |
| `youtu.be` | Короткие ссылки на треки при поиске и импорте | Желательно |
| `youtubei.googleapis.com` | Внутренний API YouTube Innertube | Да |
| `googlevideo.com` | **Сами аудиопотоки** (`rr*.sn-*.googlevideo.com`) | Да |
| `ytimg.com` (`i.ytimg.com`) | Обложки треков и превью YouTube | Да |
| `ggpht.com` (`yt3.ggpht.com`) | Аватары артистов и обложки YouTube Music | Да |
| `googleusercontent.com` (`lh3.googleusercontent.com`, `yt3.googleusercontent.com`) | Обложки альбомов/плейлистов YouTube Music | Да |
| `accounts.google.com`, `accounts.youtube.com`, `myaccount.google.com` | Авторизация в аккаунт YouTube Music (куки) | Только при входе в YouTube |
| `gstatic.com` | Скрипты/ресурсы страницы входа Google | Только при входе в YouTube |

### B. SoundCloud

| Домен (суффикс) | Назначение | Обязательно |
|---|---|---|
| `soundcloud.com` | Основной сайт, получение `client_id`, `Referer`/`Origin`, вход в аккаунт | Да |
| `on.soundcloud.com` | Короткие ссылки SoundCloud | Желательно |
| `api-v2.soundcloud.com` | Поиск, метаданные, плейлисты, получение ссылок на потоки | Да |
| `sndcdn.com` | Статика (`a-v2.sndcdn.com`), обложки (`i1`–`i4.sndcdn.com`), HLS-потоки (`cf-hls-media.sndcdn.com`, `cf-media.sndcdn.com`, `cf-hls-opus-media.sndcdn.com`, `cf-preview-media.sndcdn.com`) | Да |
| `soundcloud.cloud` | Современные AAC HLS-потоки (`playback.media-streaming.soundcloud.cloud`, `license.media-streaming.soundcloud.cloud`) | Да |

### C. Тексты песен (Lyrics)

| Домен (суффикс) | Назначение | Обязательно |
|---|---|---|
| `lrclib.net` | Основной источник синхронизированных текстов (LRC) | Да |
| `lrc.red` | Пословная синхронизация и резервный поиск текстов | Да |

### D. Облако, Listen Together и автообновления Otofy

| Домен (суффикс) | Назначение | Обязательно |
|---|---|---|
| `otofy-cloud.otofy.workers.dev` *(или целиком `workers.dev`)* | Cloudflare Worker: авторизация, облачная синхронизация (HTTPS + WSS), комнаты **Listen Together**, прокси проверки обновлений (`/v1/update/latest`) | Да (если используете облако / Listen Together / автообновления) |
| `github.com` | Резервная проверка обновлений и переход к релизу | Желательно |
| `api.github.com` | Резервный API проверки обновлений (Tier 2) | Желательно |
| `githubusercontent.com` (`objects.githubusercontent.com`, `release-assets.githubusercontent.com`) | Прямое скачивание `.exe`-инсталлера при автообновлении (редирект с GitHub Releases) | Да (для автообновлений) |
| `prfctcondition.github.io` | Веб-страница приглашения Listen Together (`join.html`) | Желательно |

> **Про Supabase (`*.supabase.co`):**
> **Добавлять `supabase.co` в VPN НЕ нужно.** Весь клиентский трафик авторизации и синхронизации проксируется через `otofy-cloud.otofy.workers.dev` — клиент напрямую в Supabase не ходит.

### E. Импорт из Spotify (опционально)

| Домен (суффикс) | Назначение | Обязательно |
|---|---|---|
| `open.spotify.com` | Импорт публичных плейлистов (`/embed/...`, `/oembed`) | Только для импорта из Spotify |
| `api-partner.spotify.com` | Загрузка списка треков плейлиста Spotify (`pathfinder/v1/query`) | Только для импорта из Spotify |

### F. Шрифты (опционально, косметика)

| Домен (суффикс) | Назначение | Обязательно |
|---|---|---|
| `fonts.googleapis.com` | Веб-шрифты интерфейса и веб-страниц | Нет |
| `fonts.gstatic.com` | Файлы шрифтов | Нет |

---

## 4. Что обязательно оставить напрямую (DIRECT)

Эти адреса и порты **нельзя заворачивать в VPN**, иначе сломаются локальные функции:

- **Локальные и частные подсети:** `localhost`, `127.0.0.1`, `::1`, `192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12` (`ip_is_private: true`)
- **OBS Overlay:** `127.0.0.1:19847` (TCP)
- **Otofy Connect (управление с телефона по Wi-Fi):** `49217` (TCP HTTP/WS) и `49218` (UDP broadcast discovery)
- **Discord Rich Presence:** работает через локальный named pipe `\\.\pipe\discord-ipc-0` (внешние домены не нужны)
- **Streamer.bot Webhook** *(если включены Song Requests)*: локальный адрес вашего Streamer.bot

---

## 5. Готовые настройки под популярные клиенты

### NekoBox / NekoRay / Throne (sing-box)

> На Windows активно поддерживается **Throne** (преемник NekoRay) на ядре `sing-box`. Обязательно включите **TUN Mode** (запуск от имени администратора).

**Вариант 1 — самый простой и надёжный (по процессу):**
Откройте **Preferences → Routing Settings → Custom route (JSON)** и добавьте:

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

**Вариант 2 — по доменам (если не хотите заворачивать весь процесс целиком):**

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

> В **NekoBox на Android** (если используете мобильную версию/порт) включите VPN-режим и используйте те же `domain_suffix` в **Route Settings** (правила `process_name` на Android не работают).

---

### v2rayN (Xray / sing-box)

1. Обновитесь до **v2rayN v7+** и включите **Enable Tun** (TUN-режим, от имени администратора).
2. В **Settings → Regional presets setting** выберите **Russia** (используются списки `runetfreedom`, где РФ идёт `direct`, а заблокированные сервисы — `proxy`).
3. Чтобы гарантировать единый маршрут для Otofy (без `403` и без потерь SoundCloud/лирики/обновлений), откройте **Settings → Routing Setting**, создайте правило **выше** общих правил с тегом `proxy`:
   - **Domain (для Xray):**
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
   - Либо в **Process** (в режиме ядра `sing-box` + TUN) добавьте `Otofy.exe` и путь до встроенного `ffmpeg.exe`.
4. Убедитесь, что правило `geoip:private` → `direct` находится **самым первым** (для OBS и Otofy Connect).

---

### Hiddify (Hiddify Next)

Hiddify работает на ядре `sing-box`:

1. Включите **TUN / VPN Service** *(не оставляйте только System Proxy!)*.
2. В **Settings → Routing** выберите **Region: Russia** — российские домены/IP пойдут напрямую, а YouTube/SoundCloud/Cloudflare/GitHub — через прокси.
3. При необходимости добавьте домены из [раздела 3](#3-полный-список-доменов-otofy) в пользовательские правила маршрутизации (Proxy), а на **Android** можно отдельно отметить приложение в **App-based routing** (раздельное туннелирование).
4. Проверьте, чтобы локальная сеть (`Bypass LAN` / `geoip-private`) оставалась в исключениях для **Otofy Connect** и **OBS Overlay**.

---

### Happ

Happ работает на базе Xray / подписки с правилами роутинга:

1. Используйте режим **VPN / TUN** *(на iOS/Android это стандартный режим работы)*.
2. Если ваша подписка уже включает российский роутинг (обход RU), проверьте, что в списке `proxy` присутствуют:
   - `youtube.com`, `googlevideo.com`, `youtubei.googleapis.com`, `ytimg.com`, `ggpht.com`, `googleusercontent.com`
   - `soundcloud.com`, `sndcdn.com`, `soundcloud.cloud`
   - `lrclib.net`, `lrc.red`
   - `otofy-cloud.otofy.workers.dev` (или `workers.dev`)
   - `github.com`, `githubusercontent.com`, `prfctcondition.github.io`
   - `open.spotify.com`, `api-partner.spotify.com` *(при импорте из Spotify)*
3. Если в Happ включено раздельное туннелирование с режимом **«Только выбранные»**, добавьте все домены из списка выше (в формате `domain:` или plain suffix — в зависимости от экрана настройки правил в вашей версии Happ) либо добавьте приложение Otofy целиком (на мобильных устройствах).
4. Не включайте раздельную отправку `youtube.com` и `googlevideo.com` в разные профили!

---

### Clash Verge Rev / Mihomo

1. Включите **TUN Mode** в главном окне (вместо одного только System Proxy).
2. В профиле (**Merge / Script / Global Extend Config**) добавьте правила **в начало** секции `rules:` (перед `MATCH`):

```yaml
prepend-rules:
  # Локальная сеть, OBS Overlay (19847) и Otofy Connect (49217/49218) — всегда напрямую
  - IP-CIDR,127.0.0.0/8,DIRECT,no-resolve
  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve
  - IP-CIDR,172.16.0.0/12,DIRECT,no-resolve
  - IP-CIDR,192.168.0.0/16,DIRECT,no-resolve

  # Вариант A: весь Otofy (и его встроенный ffmpeg для SoundCloud) через PROXY
  - PROCESS-NAME,Otofy.exe,PROXY
  - PROCESS-PATH-REGEX,.*\\Otofy\\.*\\ffmpeg\.exe$,PROXY

  # Вариант B: по доменам (замените PROXY на имя вашей группы прокси, если отличается)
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

> В Clash Verge Rev достаточно оставить **либо** Вариант A (по процессу), **либо** Вариант B (по доменам). Вариант A короче и гарантирует, что `youtube.com` и `googlevideo.com` всегда пойдут через один и тот же узел.

---

### AmneziaVPN / AmneziaWG

Важная особенность **AmneziaVPN**:
- Нативный **Site-based split tunneling** в десктопном/мобильном клиенте работает **по IPv4/CIDR (JSON-формат)**, а **не** по динамическим доменным суффиксам (большие списки доменов нельзя просто вставить текстом — их нужно сначала резолвить в IP/подсети).
- **App-based split tunneling** на Windows обычно работает как **список исключений** (выбранные `.exe` идут *мимо* VPN).

**Как настроить идеально с AmneziaVPN:**
1. **Самый стабильный вариант (рекомендуется):** режим **весь трафик через VPN**, а российские сайты/приложения (банки, игры, Госуслуги и т. д.) добавить в исключения (split tunneling по сайтам/приложениям). Тогда **и `Otofy.exe`, и `ffmpeg.exe`, и все CDN гарантированно идут через один IP** — без `403` и проблем с Cloudflare.
2. Если всё же нужен режим *«Только выбранные сайты через VPN»*:
   - Используйте роутер (например, Keenetic с FQDN-маршрутами / Entware + `sing-box` или `nfqws`), либо резолвите домены из [раздела 3](#3-полный-список-доменов-otofy) в IPv4-подсети в формате JSON AmneziaVPN:
     ```json
     [
       {
         "hostname": "googlevideo.com",
         "ips": ["142.250.0.0/15"],
         "ip": "142.250.0.0/15"
       }
     ]
     ```
   - **Осторожно:** у `googlevideo.com` и Cloudflare (`sndcdn.com`, `workers.dev`, `lrc.red`) десятки динамических IP-адресов — старые/частичные списки IP часто дают таймауты или `403 Forbidden`. Не добавляйте в JSON очень длинные списки (на некоторых сборках Windows-клиента это замедляет UI и съедает память).
3. Убедитесь, что `Otofy.exe` **не** добавлен случайно в список исключений (App split tunneling).
4. Проверьте, что локальная сеть остаётся доступной для **Otofy Connect** (`49217`/`49218`) и **OBS** (`127.0.0.1:19847`).

---

### Zapret (`zapret-discord-youtube` от Flowseal)

> [!CAUTION]
> **Используйте только как запасной вариант без VPN.**
> По возможности запускайте Otofy через **чистый VPN в TUN-режиме с выключенным Zapret**. Поскольку Zapret инжектирует поддельные/фрагментированные TCP/UDP-пакеты через драйвер WinDivert, он нередко конфликтует с виртуальными адаптерами VPN и ухудшает стабильность стриминга:
> - **Конфликт на уровне драйвера с VPN:** одновременная работа `winws.exe` и TUN-адаптера приводит к двойному перехвату пакетов, сбросам TLS-сессий, обрывам WebSocket и непредсказуемой маршрутизации.
> - **Нестабильность Cloudflare и CDN:** `workers.dev` (Cloud Sync / Listen Together), `sndcdn.com`, `soundcloud.cloud` и `lrc.red` могут подвисать или отдавать ошибки при стратегиях `fake`/`multisplit`, особенно после обновлений фильтров ТСПУ.
> - **Потоковое аудио и Range-запросы:** проверка потока (`verifyStreamUrl`), подгрузка чанков `googlevideo.com` и загрузка HLS через `ffmpeg.exe` гораздо чувствительнее к потере/перестановке пакетов, чем обычные сайты в браузере.
> - **Не меняет IP (гео-блокировки остаются):** Zapret обходит только DPI/ТСПУ, но не спасает от ограничений по российскому IP (`open.spotify.com`, часть треков SoundCloud и т. д.).
>
> Если вам нужно держать Zapret запущенным ради других программ одновременно с VPN — либо временно останавливайте `winws.exe` при проблемах с Otofy, либо добавьте домены Otofy в `lists/list-exclude-user.txt`, чтобы они шли через VPN без модификации пакетов.

Если вы работаете **без VPN** и хотите попробовать Zapret отдельно:

1. Откройте папку `lists/` и добавьте следующие домены в **`list-general-user.txt`** (поддомены Zapret подхватывает автоматически; если файла нет — создайте его):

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

# Spotify (только если импортируете плейлисты из Spotify)
open.spotify.com
api-partner.spotify.com
```

2. В `service.bat` регулярно обновляйте **`ipset-all.txt`** (актуальные диапазоны IP Google/YouTube/Cloudflare) и следите за режимом **IPSet** / стратегиями (`general (ALT...)` / `fake TLS`), потому что эффективность стратегий зависит от конкретного провайдера (Ростелеком, Дом.ру, МТС, Билайн и др.).
3. **Ограничения Zapret (когда нужен именно VPN):**
   - Zapret обходит **только DPI/ТСПУ**, но **не меняет ваш IP-адрес**. Если конкретный сервис (например, `open.spotify.com`, часть треков/обложек SoundCloud, `lrc.red`, Cloudflare Workers) ограничивает доступ **по гео-IP России**, Zapret не поможет — для этих доменов нужен настоящий VPN.
   - **Не смешивайте** Zapret на `youtube.com` с VPN на `googlevideo.com` — из-за разных IP YouTube вернёт `403 Forbidden`.
   - Если у провайдера ломается доступ к Cloudflare (`workers.dev`, `sndcdn.com`), попробуйте другую стратегию `general` в Zapret либо добавьте проблемный домен через `list-exclude-user.txt` и пускайте его через VPN.

---

### ByeDPI / ByeByeDPI и Proxifier

- **ByeDPI / ByeByeDPI** поднимают локальный **SOCKS5-прокси** (`127.0.0.1:1080` и т. п.).
- На **Windows** системный прокси НЕ перехватывает Node.js `fetch()` (`verifyStreamUrl`, SoundCloud, обложки, Spotify, обновления) и `ffmpeg.exe`.
- Поэтому на ПК используйте либо **VPN с TUN-режимом** (см. выше), либо заверните процессы **`Otofy.exe`** и встроенный **`ffmpeg.exe`** в SOCKS5-прокси через **Proxifier** (при этом не забудьте оставить `localhost`, `127.0.0.1`, `192.168.*.*`, `10.*.*.*` в правиле `Direct`!).

---

## 6. Диагностика типовых проблем

| Симптом | Вероятная причина | Решение |
|---|---|---|
| Поиск работает, но треки YouTube не играют или при скачивании ошибка **`403 Forbidden`** | 1) Включён только System Proxy без TUN (`verifyStreamUrl` идёт мимо прокси)<br>2) `youtube.com` и `googlevideo.com` идут через разные IP/маршруты<br>3) Одновременно с VPN запущен **Zapret** (конфликт WinDivert / разделение маршрутов)<br>4) Плохой/грязный IP датацентра в VPN | Выключите **Zapret** (`winws.exe`) и используйте чистый VPN в **TUN-режиме**; направьте **все** домены Google/YouTube (или целиком `Otofy.exe`) в **один** узел; попробуйте другую локацию VPN |
| YouTube работает, а **SoundCloud** — нет (или не скачиваются треки с SC) | 1) Нет TUN (запросы `scResolver` идут мимо System Proxy)<br>2) Не добавлены `sndcdn.com` / `soundcloud.cloud`<br>3) При скачивании заблокирован `ffmpeg.exe` | Включите **TUN**, добавьте `soundcloud.com`, `sndcdn.com`, `soundcloud.cloud` и встроенный `ffmpeg.exe` в VPN |
| Нет текстов песен (`No lyrics found`) | Недоступны `lrclib.net` или `lrc.red` (часто сидят за Cloudflare) | Добавьте `lrclib.net` и `lrc.red` в VPN / `list-general-user.txt` |
| Нет обложек у треков / плейлистов | Блокировка/таймаут `ytimg.com`, `ggpht.com`, `googleusercontent.com`, `i1-i4.sndcdn.com` (качаются через Node `fetch` в `coverCacheService`) | Включите **TUN** и добавьте домены обложек в VPN |
| Не работает **Cloud Sync / Listen Together** или не появляется модалка обновления | Блокировка или сбой Cloudflare для `otofy-cloud.otofy.workers.dev` / `workers.dev`, либо редиректа `githubusercontent.com` | Добавьте `otofy-cloud.otofy.workers.dev`, `github.com`, `api.github.com`, `githubusercontent.com` в VPN |
| Не работает импорт плейлиста из **Spotify** | Spotify блокирует российские IP (`open.spotify.com`, `api-partner.spotify.com`) — Zapret не поможет | Пускайте `open.spotify.com` и `api-partner.spotify.com` через VPN (включая `Otofy.exe` в TUN) |
| Не работает **Otofy Connect** (телефон не видит ПК) или **OBS Overlay** | VPN перехватывает локальную сеть / `127.0.0.1` | Включите `Bypass LAN` / `ip_is_private: true → direct`, оставьте порты `19847`, `49217`, `49218` локальными |
| Не получается залогиниться в YouTube Music | Ограничены домены входа Google | Добавьте `accounts.google.com`, `accounts.youtube.com`, `myaccount.google.com`, `gstatic.com` в тот же маршрут, что и `music.youtube.com` |

---

## 7. Почему «YouTube в браузере открывается, а в Otofy — ошибка»

Это частая ситуация при работе через слабый/перегруженный VPN или связку «браузерное расширение + Zapret»:

1. **Расширение VPN в браузере** проксирует *только* вкладки браузера и не трогает `Otofy.exe` и `ffmpeg.exe`.
2. **System Proxy без TUN** пропускает интерфейс, но **Node.js `fetch()`** (`verifyStreamUrl`, SoundCloud, обложки, Spotify, обновления) идёт напрямую через провайдера РФ.
3. **Разные выходные IP:** если `music.youtube.com` открылся через Zapret (ваш домашний IP), а поток `googlevideo.com` ушёл через VPN (или разные сервера с балансировкой), Google отклоняет ссылку с **`403 Forbidden`**.
4. **Репутация IP в VPN:** бесплатные или массовые VPN-серверы часто получают `403` / капчу / троттлинг от YouTube и Cloudflare. Проверка простая — переключитесь на другой узел (желательно без балансировщика на каждый запрос).
5. **Блокировка UDP/QUIC или утечка IPv6:** если в VPN криво настроен IPv6 или провайдер режет QUIC (UDP `443`), временно отключите IPv6 на адаптере или включите TCP/TLS fallback в вашем VPN-клиенте.
