package local.marketboard.binance;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

final class PriceAlertRules {
    static final long MINUTE = 60000;

    record Rule(String id, String symbol, String condition, double target, double proximity, boolean enabled,
                double cooldownHours, long createdAt, Long windowFrom, Long lastFiredAt, Long lastProxiedAt,
                Long lastCheckAt, Double lastCheckPrice) {
        Rule withEnabled(boolean next, long now) {
            if (enabled == next) return this;
            return new Rule(id, symbol, condition, target, proximity, next, cooldownHours,
                createdAt, now, lastFiredAt, lastProxiedAt, null, null);
        }
    }

    record Meta(boolean paused, boolean dndEnabled, String dndStart, String dndEnd) {}
    record Bar(long openTime, double high, double low, double close) {}
    record Event(String id, String alertId, String symbol, String kind, double target, double observedPrice,
                 Long barCloseAt, long at, String delivery) {}
    record Outcome(Rule rule, List<Event> events, boolean incomplete) {}

    static long firstOpen(Rule rule) {
        if (rule.lastCheckAt() != null) return rule.lastCheckAt() + 1;
        long from = rule.windowFrom() == null ? rule.createdAt() : rule.windowFrom();
        return from / MINUTE * MINUTE;
    }

    private static int minuteOfDay(String value) {
        return Integer.parseInt(value.substring(0, 2)) * 60 + Integer.parseInt(value.substring(3));
    }

    static String delivery(Meta meta, int minute) {
        if (meta.paused()) return "paused";
        if (!meta.dndEnabled()) return "pending";
        int start = minuteOfDay(meta.dndStart());
        int end = minuteOfDay(meta.dndEnd());
        boolean quiet = start < end ? minute >= start && minute < end : minute >= start || minute < end;
        return quiet ? "quiet" : "pending";
    }

    static Outcome evaluate(Rule rule, List<Bar> input, double quote, long now, Meta meta, int minute) {
        List<Bar> bars = new ArrayList<>(input);
        bars.sort(Comparator.comparingLong(Bar::openTime));
        List<Event> events = new ArrayList<>();
        long open = firstOpen(rule);
        Long checked = rule.lastCheckAt();
        Double previous = rule.lastCheckPrice();
        Long fired = rule.lastFiredAt();
        Long proxied = rule.lastProxiedAt();
        long cutoff = now / MINUTE * MINUTE;
        double cool = rule.cooldownHours() * 3600000;
        boolean above = "above".equals(rule.condition());
        boolean crossed = false;
        String status = delivery(meta, minute);

        for (Bar bar : bars) {
            if (bar.openTime() < open) continue;
            if (open >= cutoff || bar.openTime() != open ||
                !Double.isFinite(bar.high()) || !Double.isFinite(bar.low()) || !Double.isFinite(bar.close())) break;
            boolean hit = previous != null && (above ? previous < rule.target() && bar.high() >= rule.target()
                : previous > rule.target() && bar.low() <= rule.target());
            checked = open + MINUTE - 1;
            previous = bar.close();
            open += MINUTE;
            if (hit) {
                crossed = true;
                if (fired == null || now - fired >= cool) {
                    fired = now;
                    events.add(event(rule, "fire", bar.close(), checked, now, status));
                }
            }
        }

        boolean incomplete = open < cutoff;
        boolean approaching = Double.isFinite(quote) && (above ? quote < rule.target() : quote > rule.target());
        boolean near = approaching && Math.abs(quote - rule.target()) / rule.target() <= rule.proximity() + 1e-12;
        if (!incomplete && !crossed && near && (proxied == null || now - proxied >= cool)) {
            proxied = now;
            events.add(event(rule, "proxy", quote, null, now, status));
        }
        Rule next = new Rule(rule.id(), rule.symbol(), rule.condition(), rule.target(), rule.proximity(), rule.enabled(),
            rule.cooldownHours(), rule.createdAt(), rule.windowFrom(), fired, proxied, checked, previous);
        return new Outcome(next, events, incomplete);
    }

    private static Event event(Rule rule, String kind, double price, Long barCloseAt, long now, String status) {
        long eventTime = barCloseAt == null ? now : barCloseAt;
        return new Event(rule.id() + ":" + kind + ":" + eventTime, rule.id(), rule.symbol(), kind,
            rule.target(), price, barCloseAt, now, status);
    }
}
