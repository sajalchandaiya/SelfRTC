// Go 1.18+ — standard library only.  Usage: go run selfrtc_token.go <identity> [name] [room]
package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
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

func main() {
	args := append(os.Args[1:], "", "", "")
	identity := args[0]
	if identity == "" {
		identity = "alice"
	}
	t, err := SelfRTCToken(os.Getenv("SELFRTC_API_KEY"), os.Getenv("SELFRTC_API_SECRET"), identity, args[1], args[2], 6*time.Hour)
	if err != nil {
		panic(err)
	}
	fmt.Println(t)
}
