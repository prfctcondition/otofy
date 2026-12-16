export function buildStreamerbotSongRequestScript(
  apiToken: string,
  replyLanguage: 'en' | 'ru' = 'en'
): string {
  const safeToken = (apiToken || 'YOUR_OTOFY_TOKEN_HERE').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const safeLang = replyLanguage === 'ru' ? 'ru' : 'en';

  return `// Otofy Song Requests for Streamer.bot
// If Compile asks for System.dll: open the "References" tab -> click "Find Refs" -> Save and Compile.
using System;
using System.IO;
using System.Net;
using System.Text;
using Newtonsoft.Json;

public class CPHInline
{
    private const string OtofyEndpoint = "http://127.0.0.1:19847/api/sr/request";
    private const string OtofyToken = "${safeToken}";
    private const string ReplyLanguage = "${safeLang}"; // "ru" or "en"
    // Kept false by default (and keep "Skip Reward Requests Queue" unchecked on Twitch) so redemptions stay UNFULFILLED and can be refunded from the OBS Dock.
    private const bool AutoFulfillOnAccept = false;

    private class OtofyTrackDto
    {
        public string title { get; set; }
        public string artist { get; set; }
    }

    private class OtofyResponseDto
    {
        public bool ok { get; set; }
        public string message { get; set; }
        public bool immediate { get; set; }
        public int position { get; set; }
        public OtofyTrackDto track { get; set; }
    }

    public bool Execute()
    {
        string user = GetArg("user");
        if (string.IsNullOrWhiteSpace(user)) user = GetArg("userName");
        if (string.IsNullOrWhiteSpace(user)) user = "Viewer";

        string query = GetArg("rawInput");
        if (string.IsNullOrWhiteSpace(query)) query = GetArg("input0");
        query = (query ?? string.Empty).Trim();

        string rewardId = GetArg("rewardId");
        string redemptionId = GetArg("redemptionId");
        bool isRedemption = !string.IsNullOrWhiteSpace(rewardId) && !string.IsNullOrWhiteSpace(redemptionId);

        if (string.IsNullOrWhiteSpace(query))
        {
            CancelRedemptionIfNeeded(isRedemption, rewardId, redemptionId);
            Reply(
                string.Format("@{0}, please specify a song name or YouTube / SoundCloud / Spotify link.", user),
                string.Format("@{0}, укажите название трека или ссылку на YouTube / SoundCloud / Spotify. Баллы возвращены!", user));
            return false;
        }

        try
        {
            string jsonBody = JsonConvert.SerializeObject(new
            {
                query = query,
                requestedBy = user,
                rewardId = rewardId,
                redemptionId = redemptionId
            });
            byte[] bodyBytes = Encoding.UTF8.GetBytes(jsonBody);

            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(OtofyEndpoint);
            req.Method = "POST";
            req.ContentType = "application/json";
            req.Timeout = 15000;
            req.Headers["X-Otofy-Token"] = OtofyToken;
            req.ContentLength = bodyBytes.Length;

            using (Stream reqStream = req.GetRequestStream())
            {
                reqStream.Write(bodyBytes, 0, bodyBytes.Length);
            }

            string responseBody = "";
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            using (StreamReader reader = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
            {
                responseBody = reader.ReadToEnd();
            }

            OtofyResponseDto data = JsonConvert.DeserializeObject<OtofyResponseDto>(responseBody);
            if (data == null || !data.ok)
            {
                string reasonMsg = (data != null && !string.IsNullOrWhiteSpace(data.message)) ? data.message : "Request rejected";
                CancelRedemptionIfNeeded(isRedemption, rewardId, redemptionId);
                Reply(
                    string.Format("@{0}, song request rejected ({1}){2}", user, reasonMsg, isRedemption ? " — points refunded!" : "."),
                    string.Format("@{0}, трек отклонён ({1}){2}", user, reasonMsg, isRedemption ? " — баллы возвращены!" : "."));
                return false;
            }

            if (AutoFulfillOnAccept)
            {
                FulfillRedemptionIfNeeded(isRedemption, rewardId, redemptionId);
            }

            string title = (data.track != null && !string.IsNullOrWhiteSpace(data.track.title)) ? data.track.title : "Track";
            string artist = (data.track != null && !string.IsNullOrWhiteSpace(data.track.artist)) ? data.track.artist : "";
            string displayTrack = string.IsNullOrWhiteSpace(artist) ? title : (artist + " - " + title);
            int pos = data.position > 0 ? data.position : 1;

            if (data.immediate)
            {
                Reply(
                    string.Format("@{0}, now playing \\"{1}\\"!", user, displayTrack),
                    string.Format("@{0}, трек \\"{1}\\" включён!", user, displayTrack));
            }
            else
            {
                Reply(
                    string.Format("@{0}, \\"{1}\\" added to queue (#{2}).", user, displayTrack, pos),
                    string.Format("@{0}, трек \\"{1}\\" добавлен в очередь (#{2}).", user, displayTrack, pos));
            }

            return true;
        }
        catch (WebException wex)
        {
            string errMsg = wex.Message;
            try
            {
                if (wex.Response != null)
                {
                    using (StreamReader r = new StreamReader(wex.Response.GetResponseStream(), Encoding.UTF8))
                    {
                        OtofyResponseDto errDto = JsonConvert.DeserializeObject<OtofyResponseDto>(r.ReadToEnd());
                        if (errDto != null && !string.IsNullOrWhiteSpace(errDto.message))
                            errMsg = errDto.message;
                    }
                }
            }
            catch { }

            CPH.LogWarn("OtofySongRequest HTTP error: " + errMsg);
            CancelRedemptionIfNeeded(isRedemption, rewardId, redemptionId);
            Reply(
                string.Format("@{0}, song request failed ({1}){2}", user, errMsg, isRedemption ? " — points refunded!" : "."),
                string.Format("@{0}, не удалось добавить трек ({1}){2}", user, errMsg, isRedemption ? " — баллы возвращены!" : "."));
            return false;
        }
        catch (Exception ex)
        {
            CPH.LogWarn("OtofySongRequest error: " + ex.Message);
            CancelRedemptionIfNeeded(isRedemption, rewardId, redemptionId);
            Reply(
                string.Format("@{0}, Otofy is currently unavailable{1}", user, isRedemption ? " — points refunded!" : "."),
                string.Format("@{0}, Otofy сейчас недоступен{1}", user, isRedemption ? " — баллы возвращены!" : "."));
            return false;
        }
    }

    private string GetArg(string key)
    {
        if (args != null && args.TryGetValue(key, out object val) && val != null)
            return val.ToString();
        return string.Empty;
    }

    private void FulfillRedemptionIfNeeded(bool isRedemption, string rewardId, string redemptionId)
    {
        if (!isRedemption) return;
        try { CPH.TwitchRedemptionFulfill(rewardId, redemptionId); }
        catch (Exception ex) { CPH.LogWarn("Fulfill error: " + ex.Message); }
    }

    private void CancelRedemptionIfNeeded(bool isRedemption, string rewardId, string redemptionId)
    {
        if (!isRedemption) return;
        try
        {
            if (!CPH.TwitchRedemptionCancel(rewardId, redemptionId))
            {
                CPH.LogWarn("OtofySongRequest: TwitchRedemptionCancel returned false. Twitch API only allows cancelling UNFULFILLED rewards created inside Streamer.bot itself (Platforms -> Twitch -> Channel Point Rewards -> Add), not rewards created on the Twitch web dashboard.");
            }
        }
        catch (Exception ex) { CPH.LogWarn("Refund error: " + ex.Message); }
    }

    private void Reply(string enText, string ruText)
    {
        string msg = string.Equals(ReplyLanguage, "ru", StringComparison.OrdinalIgnoreCase) ? ruText : enText;
        CPH.SendMessage(msg, true);
    }
}
`;
}

export function buildStreamerbotRefundScript(
  replyLanguage: 'en' | 'ru' = 'en'
): string {
  const safeLang = replyLanguage === 'ru' ? 'ru' : 'en';

  return `// Otofy Refund Action for Streamer.bot
// Create an Action named "Otofy Refund" -> Sub-Actions -> Core -> C# -> Execute C# Code -> Save and Compile.
// Also enable Servers/Clients -> HTTP Server on port 7474 in Streamer.bot.
// Note: Twitch only allows refunding UNFULFILLED redemptions for Channel Point rewards created inside Streamer.bot itself (AutoFulfillOnAccept = false by default).
using System;

public class CPHInline
{
    private const string ReplyLanguage = "${safeLang}"; // "ru" or "en"

    public bool Execute()
    {
        string rewardId = GetArg("rewardId");
        string redemptionId = GetArg("redemptionId");
        string user = GetArg("user");
        if (string.IsNullOrWhiteSpace(user)) user = "Viewer";
        string trackTitle = GetArg("trackTitle");

        if (string.IsNullOrWhiteSpace(rewardId) || string.IsNullOrWhiteSpace(redemptionId))
        {
            CPH.LogWarn("OtofyRefund: missing rewardId or redemptionId.");
            return false;
        }

        bool refunded = false;
        try
        {
            refunded = CPH.TwitchRedemptionCancel(rewardId, redemptionId);
        }
        catch (Exception ex)
        {
            CPH.LogWarn("OtofyRefund error: " + ex.Message);
        }

        if (refunded)
        {
            string trackPart = string.IsNullOrWhiteSpace(trackTitle) ? string.Empty : string.Format(" (\\"{0}\\")", trackTitle);
            Reply(
                string.Format("@{0}, your song request{1} was removed and your channel points have been refunded.", user, trackPart),
                string.Format("@{0}, заказ трека{1} отменён, баллы канала возвращены!", user, trackPart));
        }
        else
        {
            CPH.LogWarn("OtofyRefund: TwitchRedemptionCancel returned false. Twitch API only allows cancelling UNFULFILLED redemptions for Channel Point rewards created inside Streamer.bot itself (Platforms -> Twitch -> Channel Point Rewards -> Add), not rewards created on the Twitch web dashboard (or the redemption may already be fulfilled).");
        }

        return refunded;
    }

    private string GetArg(string key)
    {
        if (args != null && args.TryGetValue(key, out object val) && val != null)
            return val.ToString();
        return string.Empty;
    }

    private void Reply(string enText, string ruText)
    {
        string msg = string.Equals(ReplyLanguage, "ru", StringComparison.OrdinalIgnoreCase) ? ruText : enText;
        CPH.SendMessage(msg, true);
    }
}
`;
}
