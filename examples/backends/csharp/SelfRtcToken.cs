// .NET 6+ — no NuGet packages.  Drop this class into your project.
using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

public static class SelfRtcToken
{
    /// <summary>Signs an access token. Pass room = null for calling (session) tokens.</summary>
    public static string Create(string apiKey, string apiSecret, string identity, string? name = null, string? room = null, int ttlSeconds = 6 * 3600)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var payload = new Dictionary<string, object>
        {
            ["iss"] = apiKey, ["sub"] = identity, ["iat"] = now, ["exp"] = now + ttlSeconds,
            ["grants"] = new Dictionary<string, bool> { ["publish"] = true, ["subscribe"] = true },
        };
        if (name != null) payload["name"] = name;
        if (room != null) payload["room"] = room;
        static string B64(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var unsigned = B64(Encoding.UTF8.GetBytes("{\"alg\":\"HS256\",\"typ\":\"JWT\"}")) + "." + B64(JsonSerializer.SerializeToUtf8Bytes(payload));
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(apiSecret));
        return unsigned + "." + B64(hmac.ComputeHash(Encoding.UTF8.GetBytes(unsigned)));
    }
}
