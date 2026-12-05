package local.marketboard.binance;

import android.content.Context;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class PriceAlertChecks {
    private static final Object RUN_LOCK = new Object();

    record Report(int hits, boolean incomplete) {}

    static Report run(Context context) throws IOException, JSONException {
        synchronized (RUN_LOCK) { return check(context.getApplicationContext()); }
    }

    private static Report check(Context context) throws IOException, JSONException {
        PriceAlertStore store = new PriceAlertStore(context);
        JSONArray original = store.snapshot().getJSONArray("alerts");
        Map<String, PriceAlertRules.Rule> saved = new HashMap<>();
        Map<String, Long> starts = new HashMap<>();
        for (int i = 0; i < original.length(); i++) {
            PriceAlertRules.Rule rule = PriceAlertStore.rule(original.getJSONObject(i));
            if (rule.enabled()) {
                saved.put(rule.id(), rule);
                starts.merge(rule.symbol(), PriceAlertRules.firstOpen(rule), Math::min);
            }
        }
        Calendar clock = Calendar.getInstance();
        long now = clock.getTimeInMillis();
        int minute = clock.get(Calendar.HOUR_OF_DAY) * 60 + clock.get(Calendar.MINUTE);
        Map<String, Double> quotes = new HashMap<>();
        List<String> symbols = new ArrayList<>(starts.keySet());
        for (int i = 0; i < symbols.size(); i += 50) {
            if (Thread.currentThread().isInterrupted()) return new Report(0, true);
            PriceAlertMarket.fetchQuotes(symbols.subList(i, Math.min(i + 50, symbols.size())), quotes);
        }
        Map<String, List<PriceAlertRules.Bar>> bars = new HashMap<>();
        for (String symbol : symbols) {
            if (Thread.currentThread().isInterrupted()) return new Report(0, true);
            bars.put(symbol, PriceAlertMarket.bars(symbol, starts.get(symbol), now));
        }

        Report report = store.update(state -> {
            JSONArray alerts = state.getJSONArray("alerts");
            PriceAlertRules.Meta meta = PriceAlertStore.meta(state.getJSONObject("meta"));
            List<PriceAlertRules.Event> events = new ArrayList<>();
            boolean incomplete = false;
            for (int i = 0; i < alerts.length(); i++) {
                PriceAlertRules.Rule rule = PriceAlertStore.rule(alerts.getJSONObject(i));
                PriceAlertRules.Rule sampled = saved.get(rule.id());
                // Recheck after network I/O so a user's concurrent change is never overwritten.
                if (!rule.enabled() || sampled == null || !Objects.equals(sampled.windowFrom(), rule.windowFrom())) continue;
                double quote = quotes.getOrDefault(rule.symbol(), Double.NaN);
                PriceAlertRules.Outcome outcome = PriceAlertRules.evaluate(rule, bars.get(rule.symbol()), quote, now, meta, minute);
                alerts.put(i, PriceAlertStore.json(outcome.rule()));
                events.addAll(outcome.events());
                incomplete |= outcome.incomplete() || !Double.isFinite(quote);
            }
            state.put("history", PriceAlertStore.mergeHistory(state.getJSONArray("history"), events));
            return new Report(events.size(), incomplete);
        });
        deliverPending(context, store);
        return report;
    }

    private static void deliverPending(Context context, PriceAlertStore store) throws IOException, JSONException {
        PriceAlertNotifications.initialize(context);
        store.update(state -> {
            Set<String> active = new HashSet<>();
            JSONArray alerts = state.getJSONArray("alerts");
            for (int i = 0; i < alerts.length(); i++) {
                JSONObject rule = alerts.getJSONObject(i);
                if (rule.getBoolean("enabled")) active.add(rule.getString("id"));
            }
            PriceAlertRules.Meta meta = PriceAlertStore.meta(state.getJSONObject("meta"));
            Calendar clock = Calendar.getInstance();
            String currentDelivery = PriceAlertRules.delivery(meta, clock.get(Calendar.HOUR_OF_DAY) * 60 + clock.get(Calendar.MINUTE));
            JSONArray history = state.getJSONArray("history");
            for (int i = history.length() - 1; i >= 0; i--) {
                JSONObject event = history.getJSONObject(i);
                if (!"pending".equals(event.getString("delivery"))) continue;
                String status;
                if (!"pending".equals(currentDelivery)) status = currentDelivery;
                else if (!active.contains(event.getString("alertId"))) status = "history";
                else status = PriceAlertNotifications.deliver(context, event);
                event.put("delivery", status);
            }
            return null;
        });
    }
}
