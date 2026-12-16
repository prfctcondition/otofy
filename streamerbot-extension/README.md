# Otofy Song Requests for Streamer.bot

Zero-OAuth, zero-Spotify-Premium song request integration between **Twitch (Streamer.bot)** and **Otofy**.

- Works with **Twitch Channel Point Redemptions** (with automatic `CPH.TwitchRedemptionFulfill` on success and automatic `CPH.TwitchRedemptionCancel` **point refund** on errors/offline/rejections) AND **`!sr <song or link>`** chat commands.
- Supports **plain text search**, **YouTube / YouTube Music links**, **SoundCloud links**, and **Spotify track links** (automatically matched in Otofy).
- When your regular music is playing, a viewer request triggers an immediate **3-second crossfade** into the requested song. If another viewer's request is already playing, new requests queue in strict FIFO order right behind it, then smoothly return to your playlist.

---

## English Setup Guide (3 Steps)

### Step 1: Enable Song Requests in Otofy
1. Open **Otofy -> Settings -> Streamer.bot Song Requests**.
2. Turn ON **Enable Song Requests API**.
3. Configure your limits (Max Duration, Max Queue, Max per Viewer, Blacklisted Keywords).
4. Click **Copy Streamer.bot C# Script** — it automatically includes your personal API Token.

### Step 2: Create the Action in Streamer.bot
1. Open **Streamer.bot -> Actions -> Add** (name it e.g. `Otofy Song Request`).
2. Add Sub-Action: **Core -> C# -> Execute C# Code**.
3. Paste the copied C# script (or `OtofySongRequest.cs` with your token filled in).
   - Optional: Change `ReplyLanguage = "en";` to `"ru"` for Russian chat replies.
   - Click **Compile** to verify zero errors, then **Save and Compile**.
4. Attach Triggers to this Action:
   - **Twitch -> Channel Points -> Channel Reward Redemption**: select your Song Request reward (make sure **"Require Viewer to Enter Text"** is enabled on Twitch!).
   - *(Optional)* **Core -> Commands -> Command Triggered**: add `!sr` to also allow chat requests.

### Step 3: Optional Companion Commands (`!skip` & `!song`)

#### `!skip` (Moderator / Broadcaster only)
Create a new Action triggered by `!skip` (Permissions: Moderators/Broadcaster) and add **Execute C# Code**:
```csharp
using System;
using System.Net.Http;

public class CPHInline
{
    private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
    private const string OtofyToken = "YOUR_OTOFY_TOKEN_HERE";

    public bool Execute()
    {
        try
        {
            using (var req = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:19847/api/sr/skip"))
            {
                req.Headers.Add("X-Otofy-Token", OtofyToken);
                var res = Http.SendAsync(req).GetAwaiter().GetResult();
                if (res.IsSuccessStatusCode)
                    CPH.SendMessage("Skipped to the next track.", true);
            }
        }
        catch (Exception ex) { CPH.LogWarn("Otofy skip error: " + ex.Message); }
        return true;
    }
}
```

#### `!song` / `!queue`
Create an Action triggered by `!song` or `!queue` and add **Execute C# Code**:
```csharp
using System;
using System.Net.Http;
using Newtonsoft.Json.Linq;

public class CPHInline
{
    private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
    private const string OtofyToken = "YOUR_OTOFY_TOKEN_HERE";

    public bool Execute()
    {
        try
        {
            using (var req = new HttpRequestMessage(HttpMethod.Get, "http://127.0.0.1:19847/api/sr/queue"))
            {
                req.Headers.Add("X-Otofy-Token", OtofyToken);
                var res = Http.SendAsync(req).GetAwaiter().GetResult();
                if (!res.IsSuccessStatusCode) return false;

                var data = JObject.Parse(res.Content.ReadAsStringAsync().GetAwaiter().GetResult());
                var np = data["nowPlaying"];
                var pending = data["pendingRequests"] as JArray;

                if (np == null || !np.HasValues)
                {
                    CPH.SendMessage("Nothing is playing right now.", true);
                    return true;
                }

                string msg = $"Now Playing: {np["artist"]} - {np["title"]}";
                string reqBy = np["requestedBy"]?.Value<string>();
                if (np["isSongRequest"]?.Value<bool>() == true && !string.IsNullOrWhiteSpace(reqBy))
                    msg += $" (requested by @{reqBy})";

                if (pending != null && pending.Count > 0)
                    msg += $" | Pending requests: {pending.Count}";

                CPH.SendMessage(msg, true);
            }
        }
        catch (Exception ex) { CPH.LogWarn("Otofy !song error: " + ex.Message); }
        return true;
    }
}
```

---

## Инструкция по настройке (на русском, 3 шага)

### Шаг 1: Включите заказы треков в Otofy
1. Откройте **Otofy -> Настройки -> Streamer.bot Song Requests**.
2. Включите тумблер **Enable Song Requests API**.
3. Настройте ограничения (макс. длительность, размер очереди, лимит на зрителя, чёрный список слов).
4. Нажмите **Copy Streamer.bot C# Script** — скрипт скопируется сразу с вашим личным токеном доступа.

### Шаг 2: Создайте Action в Streamer.bot
1. В **Streamer.bot -> Actions -> Add** создайте действие `Otofy Song Request`.
2. Добавьте Sub-Action: **Core -> C# -> Execute C# Code**.
3. Вставьте скопированный C# код (при желании поменяйте `ReplyLanguage = "en";` на `"ru"`, чтобы ответы в чате были на русском языке).
4. Нажмите **Compile -> Save and Compile**.
5. Привяжите триггер:
   - **Twitch -> Channel Points -> Channel Reward Redemption**: выберите вашу награду за баллы канала (в настройках награды на Twitch обязательно включите ввод текста от зрителя!).
   - *(По желанию)* **Core -> Commands -> Command Triggered**: добавьте команду `!sr`.

> Если трек отклонён (слишком длинный, дубликат, лимит зрителя) или Otofy закрыт, скрипт автоматически вызывает `CPH.TwitchRedemptionCancel(...)` — **баллы канала возвращаются зрителю!**

### Шаг 3: Дополнительно (`!skip`, `!song`, `!pause`, `!resume`)
Используйте готовые сниппеты выше или следующие локальные эндпоинты (с заголовком `X-Otofy-Token`):
- `POST http://127.0.0.1:19847/api/sr/request` — `{ "query": "...", "requestedBy": "username" }`
- `GET  http://127.0.0.1:19847/api/sr/queue`
- `POST http://127.0.0.1:19847/api/sr/skip`
- `POST http://127.0.0.1:19847/api/sr/pause`
- `POST http://127.0.0.1:19847/api/sr/resume`
