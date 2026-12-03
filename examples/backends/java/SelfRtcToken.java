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

    public static void main(String[] args) throws Exception {
        String identity = args.length > 0 ? args[0] : "alice";
        String name = args.length > 1 ? args[1] : null;
        String room = args.length > 2 ? args[2] : null;
        System.out.println(create(System.getenv("SELFRTC_API_KEY"), System.getenv("SELFRTC_API_SECRET"), identity, name, room, 6 * 3600));
    }
}
