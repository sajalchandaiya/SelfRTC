# Backend integration guide: Python, Ruby, PHP, Go, Java, .NET, Node

**Your backend stays exactly as it is.** SelfRTC runs next to it as a separate service, like a database or Redis. Your backend gets **one new endpoint** that answers "who is this user?" with a signed token. The token is a standard HS256 JWT, so there's no SDK to install on the server and no database to share.

```
 Browser / mobile app ──(1) GET /api/selfrtc-token (your login cookie/session)──▶ YOUR backend (Django, Rails, Laravel, …)
                      ◀──(2) { "token": "eyJ…" }  signed with SELFRTC_API_SECRET ───
 Browser / mobile app ──(3) connects with the token ──────────────────────────────▶ SelfRTC server (calls, media)
```

**What you need:**

1. A SelfRTC server, set up as in the [deploy guide](https://github.com/sajalchandaiya/SelfRTC/blob/main/README.md#-deploy-on-your-own-server).
2. An API key and secret from `node server/dist/cli.js create-app` (or any random string of 32+ characters). Set them:
   - on the **SelfRTC server**: `SELFRTC_API_KEYS=<key>:<secret>`
   - on **your backend**: `SELFRTC_API_KEY=<key>` and `SELFRTC_API_SECRET=<secret>`
3. The endpoint below, in your language.

**Token claims:**

| Claim | Value |
|---|---|
| `iss` | your API key |
| `sub` | the logged-in user's ID: this is how others call them (`invite({ to: 'user-42' })`) |
| `name` | display name shown on the other person's screen (optional) |
| `iat` / `exp` | issued-at and expiry, in Unix seconds. 6 hours is a good default. |
| `room` | **omit** for calling. Set it only to join one specific room directly. |
| `grants` | `{"publish": true, "subscribe": true}` |

| Language | Token code | Tested |
|---|---|---|
| [Python](#python-django-flask-fastapi) | standard library | ✅ CI: tokens accepted by the server, plus an end-to-end browser call |
| [Ruby](#ruby-rails-sinatra) | standard library | ✅ CI |
| [PHP](#php-laravel-symfony-plain-php) | no dependencies | ✅ CI (GitHub runners) |
| [Go](#go) | standard library | ✅ CI (GitHub runners) |
| [Java](#java--kotlin-spring-boot) | JDK only | ✅ CI |
| [C# / .NET](#c--net-aspnet-core) | no NuGet packages | ✅ CI (GitHub runners) |
| [Node.js](#nodejs-express-nestjs-fastify) | `node:crypto` | ✅ CI |

Every token function is a real file in [`examples/backends/`](https://github.com/sajalchandaiya/SelfRTC/tree/main/examples/backends). [`tests/backend-tokens.test.mjs`](https://github.com/sajalchandaiya/SelfRTC/blob/main/tests/backend-tokens.test.mjs) runs each one and checks three things against a live server:
- the server accepts the token;
- display names with quotes and accents survive;
- a wrong secret is rejected.

The framework endpoints below are thin wrappers around those functions. Swap the user lookup for your own auth.

> ⚠️ **Never** let the browser choose its own `sub`. Always take the user ID from your server-side session or auth. Never send `SELFRTC_API_SECRET` to the browser or mobile app.

---

## Python (Django, Flask, FastAPI)

[`examples/backends/python/selfrtc_token.py`](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/backends/python/selfrtc_token.py):

```python
"""Python 3.7+ — standard library only.  Usage: python3 selfrtc_token.py <identity> [name] [room]"""
import base64, hashlib, hmac, json, os, sys, time


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def selfrtc_token(api_key, api_secret, identity, name=None, room=None, ttl_seconds=6 * 3600):
    """Signs an access token. Omit `room` for calling (session) tokens."""
    now = int(time.time())
    payload = {"iss": api_key, "sub": str(identity), "iat": now, "exp": now + ttl_seconds,
               "grants": {"publish": True, "subscribe": True}}
    if name:
        payload["name"] = name
    if room:
        payload["room"] = room
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64url(json.dumps(payload, separators=(",", ":")).encode())
    sig = hmac.new(api_secret.encode(), f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{_b64url(sig)}"
```

**Django**
```python
# views.py
import os
from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from .selfrtc_token import selfrtc_token

@login_required
def selfrtc_token_view(request):
    user = request.user
    token = selfrtc_token(os.environ["SELFRTC_API_KEY"], os.environ["SELFRTC_API_SECRET"],
                          str(user.pk), name=user.get_full_name() or user.username)
    return JsonResponse({"token": token})

# urls.py:  path("api/selfrtc-token", views.selfrtc_token_view)
```

**Flask**
```python
import os
from flask import Flask, jsonify
from flask_login import login_required, current_user
from selfrtc_token import selfrtc_token

@app.get("/api/selfrtc-token")
@login_required
def selfrtc_token_route():
    return jsonify(token=selfrtc_token(os.environ["SELFRTC_API_KEY"], os.environ["SELFRTC_API_SECRET"],
                                       str(current_user.id), name=current_user.name))
```

**FastAPI**
```python
import os
from fastapi import Depends, FastAPI
from selfrtc_token import selfrtc_token
from .auth import get_current_user   # your existing auth dependency

app = FastAPI()

@app.get("/api/selfrtc-token")
def selfrtc_token_route(user=Depends(get_current_user)):
    return {"token": selfrtc_token(os.environ["SELFRTC_API_KEY"], os.environ["SELFRTC_API_SECRET"],
                                   str(user.id), name=user.name)}
```

**Runnable demo:** [`examples/backends/python/app.py`](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/backends/python/app.py) uses only the standard library. It serves the [plain HTML page](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/plain-html/index.html) and the token endpoint, so you can try a real call in two browser tabs. An end-to-end test runs exactly this setup in Chromium.

---

## Ruby (Rails, Sinatra)

[`examples/backends/ruby/selfrtc_token.rb`](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/backends/ruby/selfrtc_token.rb):

```ruby
# Ruby 2.6+ — standard library only.  Usage: ruby selfrtc_token.rb <identity> [name] [room]
require 'openssl'
require 'base64'
require 'json'

module SelfRTC
  # Signs an access token. Omit `room` for calling (session) tokens.
  def self.token(api_key:, api_secret:, identity:, name: nil, room: nil, ttl_seconds: 6 * 3600)
    now = Time.now.to_i
    payload = { iss: api_key, sub: identity.to_s, iat: now, exp: now + ttl_seconds,
                grants: { publish: true, subscribe: true } }
    payload[:name] = name if name
    payload[:room] = room if room
    b64 = ->(s) { Base64.urlsafe_encode64(s, padding: false) }
    unsigned = "#{b64.(JSON.generate(alg: 'HS256', typ: 'JWT'))}.#{b64.(JSON.generate(payload))}"
    "#{unsigned}.#{b64.(OpenSSL::HMAC.digest('SHA256', api_secret, unsigned))}"
  end
end
```

**Rails**
```ruby
# config/routes.rb:   get "api/selfrtc-token", to: "selfrtc#token"
# app/controllers/selfrtc_controller.rb
class SelfrtcController < ApplicationController
  before_action :authenticate_user!   # Devise, or your own auth

  def token
    render json: { token: SelfRTC.token(api_key: ENV.fetch("SELFRTC_API_KEY"), api_secret: ENV.fetch("SELFRTC_API_SECRET"),
                                        identity: current_user.id, name: current_user.name) }
  end
end
# put selfrtc_token.rb in lib/ (or config/initializers/) and require it
```

**Sinatra**
```ruby
get "/api/selfrtc-token" do
  halt 401 unless current_user
  content_type :json
  { token: SelfRTC.token(api_key: ENV.fetch("SELFRTC_API_KEY"), api_secret: ENV.fetch("SELFRTC_API_SECRET"),
                         identity: current_user.id, name: current_user.name) }.to_json
end
```

---

## PHP (Laravel, Symfony, plain PHP)

[`examples/backends/php/selfrtc_token.php`](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/backends/php/selfrtc_token.php):

```php
<?php
// PHP 7.4+ — no dependencies.  Usage: php selfrtc_token.php <identity> [name] [room]

function selfrtc_b64url(string $s): string {
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

/** Signs an access token. Omit $room for calling (session) tokens. */
function selfrtc_token(string $apiKey, string $apiSecret, string $identity, ?string $name = null, ?string $room = null, int $ttlSeconds = 21600): string {
    $now = time();
    $payload = ['iss' => $apiKey, 'sub' => $identity, 'iat' => $now, 'exp' => $now + $ttlSeconds,
                'grants' => ['publish' => true, 'subscribe' => true]];
    if ($name) $payload['name'] = $name;
    if ($room) $payload['room'] = $room;
    $unsigned = selfrtc_b64url(json_encode(['alg' => 'HS256', 'typ' => 'JWT'])) . '.' . selfrtc_b64url(json_encode($payload));
    return $unsigned . '.' . selfrtc_b64url(hash_hmac('sha256', $unsigned, $apiSecret, true));
}
```

**Laravel**
```php
// routes/web.php (session auth) or routes/api.php (Sanctum)
Route::middleware('auth')->get('/api/selfrtc-token', function () {
    $user = auth()->user();
    return ['token' => selfrtc_token(env('SELFRTC_API_KEY'), env('SELFRTC_API_SECRET'), (string) $user->id, $user->name)];
});
// add selfrtc_token.php to "autoload": { "files": [...] } in composer.json
```

**Plain PHP**
```php
<?php // api/selfrtc-token.php
session_start();
require __DIR__ . '/../selfrtc_token.php';
if (empty($_SESSION['user_id'])) { http_response_code(401); exit; }
header('Content-Type: application/json');
echo json_encode(['token' => selfrtc_token(getenv('SELFRTC_API_KEY'), getenv('SELFRTC_API_SECRET'),
                                           (string) $_SESSION['user_id'], $_SESSION['user_name'] ?? null)]);
```

---

## Go

[`examples/backends/go/selfrtc_token.go`](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/backends/go/selfrtc_token.go):

```go
// Go 1.18+ — standard library only.
package selfrtc // or your own package

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"time"
)

// SelfRTCToken signs an access token. Pass room == "" for calling (session) tokens.
func SelfRTCToken(apiKey, apiSecret, identity, name, room string, ttl time.Duration) (string, error) {
	now := time.Now().Unix()
	payload := map[string]any{
		"iss": apiKey, "sub": identity, "iat": now, "exp": now + int64(ttl.Seconds()),
		"grants": map[string]bool{"publish": true, "subscribe": true},
	}
	if name != "" {
		payload["name"] = name
	}
	if room != "" {
		payload["room"] = room
	}
	header, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	body, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	enc := base64.RawURLEncoding
	unsigned := enc.EncodeToString(header) + "." + enc.EncodeToString(body)
	mac := hmac.New(sha256.New, []byte(apiSecret))
	mac.Write([]byte(unsigned))
	return unsigned + "." + enc.EncodeToString(mac.Sum(nil)), nil
}
```

**net/http** (works the same in Gin, Echo or Chi: just write the JSON):
```go
http.HandleFunc("/api/selfrtc-token", func(w http.ResponseWriter, r *http.Request) {
	user, ok := currentUser(r) // your auth
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	token, err := SelfRTCToken(os.Getenv("SELFRTC_API_KEY"), os.Getenv("SELFRTC_API_SECRET"), user.ID, user.Name, "", 6*time.Hour)
	if err != nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"token": token})
})
```

---

## Java / Kotlin (Spring Boot)

[`examples/backends/java/SelfRtcToken.java`](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/backends/java/SelfRtcToken.java):

```java
// Java 11+ — JDK only.  Usage: java SelfRtcToken.java <identity> [name] [room]
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

public class SelfRtcToken {
    /** Signs an access token. Pass room = null for calling (session) tokens. */
    public static String create(String apiKey, String apiSecret, String identity, String name, String room, long ttlSeconds) throws Exception {
        long now = System.currentTimeMillis() / 1000;
        StringBuilder p = new StringBuilder("{")
            .append("\"iss\":").append(json(apiKey))
            .append(",\"sub\":").append(json(identity))
            .append(",\"iat\":").append(now)
            .append(",\"exp\":").append(now + ttlSeconds)
            .append(",\"grants\":{\"publish\":true,\"subscribe\":true}");
        if (name != null) p.append(",\"name\":").append(json(name));
        if (room != null) p.append(",\"room\":").append(json(room));
        p.append("}");
        Base64.Encoder enc = Base64.getUrlEncoder().withoutPadding();
        String unsigned = enc.encodeToString("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8))
            + "." + enc.encodeToString(p.toString().getBytes(StandardCharsets.UTF_8));
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(apiSecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return unsigned + "." + enc.encodeToString(mac.doFinal(unsigned.getBytes(StandardCharsets.UTF_8)));
    }

    /** Minimal JSON string escaping (use Jackson/Gson in a real app if you already have one). */
    static String json(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
}
```

**Spring Boot**
```java
@RestController
public class SelfRtcController {
    @Value("${selfrtc.api-key}") String apiKey;        // application.yml / env SELFRTC_API_KEY
    @Value("${selfrtc.api-secret}") String apiSecret;

    @GetMapping("/api/selfrtc-token")
    public Map<String, String> token(@AuthenticationPrincipal MyUser user) throws Exception {
        return Map.of("token", SelfRtcToken.create(apiKey, apiSecret, user.getId(), user.getDisplayName(), null, 6 * 3600));
    }
}
```

Kotlin can call `SelfRtcToken.create(...)` directly.

---

## C# / .NET (ASP.NET Core)

[`examples/backends/csharp/SelfRtcToken.cs`](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/backends/csharp/SelfRtcToken.cs):

```csharp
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
```

**ASP.NET Core minimal API**
```csharp
app.MapGet("/api/selfrtc-token", (ClaimsPrincipal user, IConfiguration cfg) =>
{
    var id = user.FindFirstValue(ClaimTypes.NameIdentifier)!;
    return Results.Json(new { token = SelfRtcToken.Create(cfg["SELFRTC_API_KEY"]!, cfg["SELFRTC_API_SECRET"]!, id, user.Identity?.Name) });
}).RequireAuthorization();
```

---

## Node.js (Express, NestJS, Fastify)

[`examples/backends/node/selfrtc-token.mjs`](https://github.com/sajalchandaiya/SelfRTC/blob/main/examples/backends/node/selfrtc-token.mjs):

```js
// Node.js 18+ — no dependencies.  Usage: node selfrtc-token.mjs <identity> [name] [room]
import { createHmac } from 'node:crypto';

const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

/** Signs an access token. Omit `room` for calling (session) tokens. */
export function selfrtcToken({ apiKey, apiSecret, identity, name, room, ttlSeconds = 6 * 3600 }) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: apiKey, sub: String(identity), iat: now, exp: now + ttlSeconds, grants: { publish: true, subscribe: true } };
  if (name) payload.name = name;
  if (room) payload.room = room;
  const unsigned = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}`;
  return `${unsigned}.${createHmac('sha256', apiSecret).update(unsigned).digest('base64url')}`;
}
```

**Express**
```js
app.get('/api/selfrtc-token', requireLogin, (req, res) => {
  res.json({ token: selfrtcToken({ apiKey: process.env.SELFRTC_API_KEY, apiSecret: process.env.SELFRTC_API_SECRET,
                                   identity: req.user.id, name: req.user.name }) });
});
```

**NestJS**
```ts
@Controller('api')
export class SelfRtcController {
  @UseGuards(AuthGuard)
  @Get('selfrtc-token')
  token(@Req() req) {
    return { token: selfrtcToken({ apiKey: process.env.SELFRTC_API_KEY, apiSecret: process.env.SELFRTC_API_SECRET,
                                   identity: req.user.id, name: req.user.name }) };
  }
}
```

For **Next.js**, see the [web guide](web.md#nextjs-app-router).

---

## Any other language

Any JWT library works: sign with **HS256** using `SELFRTC_API_SECRET`, with the claims from the table at the top. Examples are PyJWT, `jwt` (Ruby), `firebase/php-jwt`, `golang-jwt`, `jjwt` and `System.IdentityModel.Tokens.Jwt`. To check your token:

```bash
curl -i -H "Authorization: Bearer $TOKEN" https://rtc.example.com/v1/calls    # 200 = valid, 401 = wrong secret/expired
```

---

## Calling the SelfRTC REST API from your backend

A backend can act **on behalf of a user** by minting that user's token, for example to show call history in your own admin panel or app:

```python
import os, json, urllib.request
from selfrtc_token import selfrtc_token

tok = selfrtc_token(os.environ["SELFRTC_API_KEY"], os.environ["SELFRTC_API_SECRET"], "user-42")
req = urllib.request.Request("https://rtc.example.com/v1/calls?limit=20", headers={"Authorization": f"Bearer {tok}"})
calls = json.load(urllib.request.urlopen(req))["calls"]   # caller, callees, video, state, createdAt, endReason, …
```


| Endpoint | Purpose |
|---|---|
| `GET /v1/calls?limit=50&before=<ms>` | Call history of the token's user |
| `POST /v1/calls/:id/reject` | Decline a ringing call for the token's user |
| `GET /healthz` | Health check, for uptime monitors and load balancers |

> Not available yet: webhooks such as "call ended", and starting calls server-to-server. Calls are started from the apps through the SDKs. Open an issue if you need these.

---

## Checklist

- [ ] `SELFRTC_API_KEYS=key:secret` on the SelfRTC server, and the **same** key and secret on your backend
- [ ] `GET /api/selfrtc-token` requires login and uses the user ID from **your** session
- [ ] The secret is only in server-side environment variables: not in the frontend bundle, not in git
- [ ] Token lifetime is a few hours. The SDKs fetch a new one automatically through `tokenProvider`.
- [ ] Web app: see the [web guide](web.md). Flutter app: see the [Flutter SDK README](https://github.com/sajalchandaiya/SelfRTC/blob/main/sdks/flutter/README.md).

---

SelfRTC is free and open source. If it helps you, you can [buy me a coffee ☕](https://buymeacoffee.com/sajal0206).
