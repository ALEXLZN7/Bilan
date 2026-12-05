package local.marketboard.binance;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class PriceAlertRulesTest {
    private static final long START = 1767225600000L;
    private static final long MINUTE = 60000L;

    @Test
    public void sharedWebRuleVectors() throws Exception {
        try (InputStream stream = getClass().getResourceAsStream("/alerts-rules.json")) {
            assertNotNull("Sync the shared web fixtures before running the Android tests", stream);
            JSONArray vectors = new JSONArray(new String(stream.readAllBytes(), StandardCharsets.UTF_8));
            for (int index = 0; index < vectors.length(); index++) check(vectors.getJSONObject(index));
        }
    }

    private void check(JSONObject vector) throws Exception {
        String name = vector.getString("name");
        boolean hasBaseline = vector.has("previous");
        PriceAlertRules.Rule rule = new PriceAlertRules.Rule(
            "a", "BTCUSDT", vector.getString("direction"), vector.getDouble("target"), 0.005,
            true, 4, START + 15000, at(vector, "windowFrom"), at(vector, "lastFire"), at(vector, "lastProxy"),
            hasBaseline ? START + MINUTE - 1 : null, hasBaseline ? vector.getDouble("previous") : null
        );
        List<PriceAlertRules.Bar> bars = new ArrayList<>();
        JSONArray input = vector.getJSONArray("bars");
        for (int i = 0; i < input.length(); i++) {
            JSONArray bar = input.getJSONArray(i);
            bars.add(new PriceAlertRules.Bar(START + bar.getLong(0) * MINUTE, bar.getDouble(1), bar.getDouble(2), bar.getDouble(3)));
        }
        PriceAlertRules.Meta meta = new PriceAlertRules.Meta(vector.optBoolean("paused"), true, "23:00", "08:00");
        PriceAlertRules.Outcome outcome = PriceAlertRules.evaluate(rule, bars, vector.getDouble("quote"),
            START + vector.optLong("now", 120000), meta, vector.optInt("minute", 720));
        JSONArray hits = vector.getJSONArray("hits");
        assertEquals(name, hits.length(), outcome.events().size());
        assertEquals(name, START + (vector.getLong("cursor") + 1) * MINUTE - 1, outcome.rule().lastCheckAt().longValue());
        assertEquals(name, vector.optBoolean("incomplete"), outcome.incomplete());
        for (int i = 0; i < hits.length(); i++) {
            assertEquals(name, hits.getString(i), outcome.events().get(i).kind());
            assertEquals(name, vector.optString("silent", "pending"), outcome.events().get(i).delivery());
        }
    }

    private static Long at(JSONObject vector, String key) throws Exception {
        return vector.has(key) ? START + vector.getLong(key) : null;
    }
}
