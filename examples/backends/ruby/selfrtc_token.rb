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

if $PROGRAM_NAME == __FILE__
  identity, name, room = ARGV
  puts SelfRTC.token(api_key: ENV.fetch('SELFRTC_API_KEY'), api_secret: ENV.fetch('SELFRTC_API_SECRET'),
                     identity: identity || 'alice', name: name, room: room)
end
