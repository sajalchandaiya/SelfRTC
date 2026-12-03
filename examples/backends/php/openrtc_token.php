<?php
// PHP 7.4+ — no dependencies.  Usage: php openrtc_token.php <identity> [name] [room]

function openrtc_b64url(string $s): string {
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

/** Signs an access token. Omit $room for calling (session) tokens. */
function openrtc_token(string $apiKey, string $apiSecret, string $identity, ?string $name = null, ?string $room = null, int $ttlSeconds = 21600): string {
    $now = time();
    $payload = ['iss' => $apiKey, 'sub' => $identity, 'iat' => $now, 'exp' => $now + $ttlSeconds,
                'grants' => ['publish' => true, 'subscribe' => true]];
    if ($name) $payload['name'] = $name;
    if ($room) $payload['room'] = $room;
    $unsigned = openrtc_b64url(json_encode(['alg' => 'HS256', 'typ' => 'JWT'])) . '.' . openrtc_b64url(json_encode($payload));
    return $unsigned . '.' . openrtc_b64url(hash_hmac('sha256', $unsigned, $apiSecret, true));
}

if (PHP_SAPI === 'cli' && realpath($argv[0]) === __FILE__) {
    echo openrtc_token(getenv('OPENRTC_API_KEY'), getenv('OPENRTC_API_SECRET'), $argv[1] ?? 'alice', $argv[2] ?? null, $argv[3] ?? null), "\n";
}
