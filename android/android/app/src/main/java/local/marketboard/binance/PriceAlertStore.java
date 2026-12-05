package local.marketboard.binance;

import android.content.Context;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class PriceAlertStore {
    private static final Object LOCK = new Object();
    private final AtomicFile file;

    PriceAlertStore(Context context) {
        file = new AtomicFile(new File(context.getFilesDir(), "price-alerts.json"));
    }

    interface Update<T> { T change(JSONObject state) throws JSONException; }

    JSONObject snapshot() throws IOException, JSONException {
        synchronized (LOCK) { return read(); }
    }

    <T> T update(Update<T> change) throws IOException, JSONException {
        synchronized (LOCK) {
            JSONObject next = read();
            T result = change.change(next);
            FileOutputStream stream = file.startWrite();
            try {
                stream.write(next.toString().getBytes(StandardCharsets.UTF_8));
                file.finishWrite(stream);
            } catch (IOException | RuntimeException failure) {
                file.failWrite(stream);
                throw failure;
            }
            return result;
        }
    }

    private JSONObject read() throws IOException, JSONException {
        try { return new JSONObject(new String(file.readFully(), StandardCharsets.UTF_8)); }
        catch (FileNotFoundException missing) {
            return new JSONObject()
                .put("alerts", new JSONArray())
                .put("history", new JSONArray())
                .put("meta", new JSONObject().put("paused", false).put("dndEnabled", true)
                    .put("dndStart", "23:00").put("dndEnd", "08:00"));
        }
    }

    static PriceAlertRules.Rule rule(JSONObject value) throws JSONException {
        return new PriceAlertRules.Rule(value.getString("id"), value.getString("symbol"), value.getString("condition"),
            value.getDouble("target"), value.getDouble("proximity"), value.getBoolean("enabled"), value.getDouble("cooldownHours"),
            value.getLong("createdAt"), number(value, "windowFrom"), number(value, "lastFiredAt"), number(value, "lastProxiedAt"),
            number(value, "lastCheckAt"), value.isNull("lastCheckPrice") ? null : value.getDouble("lastCheckPrice"));
    }

    private static Long number(JSONObject value, String key) throws JSONException {
        return value.isNull(key) ? null : value.getLong(key);
    }

    static JSONObject json(PriceAlertRules.Rule rule) throws JSONException {
        return new JSONObject().put("id", rule.id()).put("symbol", rule.symbol()).put("condition", rule.condition())
            .put("target", rule.target()).put("proximity", rule.proximity()).put("enabled", rule.enabled())
            .put("cooldownHours", rule.cooldownHours()).put("createdAt", rule.createdAt()).put("windowFrom", rule.windowFrom())
            .put("lastFiredAt", rule.lastFiredAt()).put("lastProxiedAt", rule.lastProxiedAt())
            .put("lastCheckAt", rule.lastCheckAt()).put("lastCheckPrice", rule.lastCheckPrice());
    }

    static JSONObject json(PriceAlertRules.Event event) throws JSONException {
        return new JSONObject().put("id", event.id()).put("alertId", event.alertId()).put("symbol", event.symbol())
            .put("kind", event.kind()).put("target", event.target()).put("observedPrice", event.observedPrice())
            .put("barCloseAt", event.barCloseAt()).put("at", event.at()).put("delivery", event.delivery());
    }

    static PriceAlertRules.Meta meta(JSONObject value) throws JSONException {
        return new PriceAlertRules.Meta(value.getBoolean("paused"), value.getBoolean("dndEnabled"),
            value.getString("dndStart"), value.getString("dndEnd"));
    }

    static JSONArray mergeHistory(JSONArray existing, List<PriceAlertRules.Event> events) throws JSONException {
        List<JSONObject> entries = new ArrayList<>();
        for (PriceAlertRules.Event event : events) entries.add(json(event));
        for (int i = 0; i < existing.length(); i++) entries.add(existing.getJSONObject(i));
        entries.sort(Comparator.comparingLong((JSONObject entry) -> entry.optLong("at")).reversed()
            .thenComparing(Comparator.comparingLong((JSONObject entry) -> entry.optLong("barCloseAt", entry.optLong("at"))).reversed()));
        JSONArray merged = new JSONArray();
        Set<String> seen = new HashSet<>();
        for (JSONObject entry : entries) {
            if (merged.length() == 100) break;
            if (seen.add(entry.getString("id"))) merged.put(entry);
        }
        return merged;
    }
}
