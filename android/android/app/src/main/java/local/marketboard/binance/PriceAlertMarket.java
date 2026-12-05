package local.marketboard.binance;

import android.net.Uri;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class PriceAlertMarket {
    private static final String REST = "https://data-api.binance.vision/api/v3";

    static List<PriceAlertRules.Bar> bars(String symbol, long start, long now) {
        List<PriceAlertRules.Bar> bars = new ArrayList<>();
        long end = now / PriceAlertRules.MINUTE * PriceAlertRules.MINUTE - 1;
        long cursor = start;
        for (int page = 0; cursor <= end && page < 4; page++) {
            long next = cursor;
            try {
                JSONArray rows = request("/klines?interval=1m&limit=1000&symbol=" + Uri.encode(symbol) +
                    "&startTime=" + cursor + "&endTime=" + end);
                for (int index = 0; index < rows.length(); index++) {
                    JSONArray row = rows.getJSONArray(index);
                    long open = row.getLong(0);
                    if (open < cursor || row.getLong(6) > end) continue;
                    bars.add(new PriceAlertRules.Bar(open, row.getDouble(2), row.getDouble(3), row.getDouble(4)));
                    next = Math.max(next, open + PriceAlertRules.MINUTE);
                }
            } catch (IOException | JSONException error) { break; }
            if (next == cursor) break;
            cursor = next;
        }
        return bars;
    }

    static void fetchQuotes(List<String> symbols, Map<String, Double> prices) {
        try {
            String batch = Uri.encode(new JSONArray(symbols).toString());
            JSONArray rows = request("/ticker/price?symbols=" + batch);
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                prices.put(row.getString("symbol"), row.getDouble("price"));
            }
        } catch (IOException | JSONException unavailable) {
            // The closed-candle checks can still complete when only the quote endpoint fails.
        }
    }

    private static JSONArray request(String path) throws IOException, JSONException {
        HttpURLConnection connection = (HttpURLConnection) new URL(REST + path).openConnection();
        connection.setConnectTimeout(8000);
        connection.setReadTimeout(10000);
        try {
            int code = connection.getResponseCode();
            if (code != 200) throw new IOException("Binance HTTP " + code);
            StringBuilder body = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                char[] chunk = new char[4096];
                int size;
                while ((size = reader.read(chunk)) != -1) body.append(chunk, 0, size);
            }
            return new JSONArray(body.toString());
        } finally { connection.disconnect(); }
    }
}
