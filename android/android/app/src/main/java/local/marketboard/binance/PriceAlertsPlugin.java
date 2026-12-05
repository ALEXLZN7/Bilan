package local.marketboard.binance;

import android.Manifest;
import android.content.pm.ApplicationInfo;
import android.os.Build;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "PriceAlerts", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class PriceAlertsPlugin extends Plugin {
    private static final String TAG = "PriceAlerts";
    private static final Executor MANUAL_CHECKS = Executors.newSingleThreadExecutor();

    @Override public void load() {
        PriceAlertNotifications.initialize(getContext());
        try { schedule(store().snapshot()); }
        catch (IOException | JSONException error) { Log.w(TAG, "Unable to read saved reminders", error); }
    }

    private PriceAlertStore store() { return new PriceAlertStore(getContext()); }

    private boolean debug() {
        return (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    private void schedule(JSONObject state) throws JSONException {
        JSONArray alerts = state.getJSONArray("alerts");
        boolean enabled = false;
        for (int i = 0; i < alerts.length(); i++) {
            if (alerts.getJSONObject(i).getBoolean("enabled")) { enabled = true; break; }
        }
        PriceAlertWorker.schedule(getContext(), enabled);
    }

    private void resolveState(PluginCall call, JSONObject state) throws JSONException {
        JSObject result = JSObject.fromJSONObject(state);
        result.put("manualCheck", debug());
        call.resolve(result);
    }

    private void update(PluginCall call, PriceAlertStore.Update<Void> mutation, boolean reschedule) {
        try {
            JSONObject next = store().update(state -> { mutation.change(state); return state; });
            if (reschedule) schedule(next);
            resolveState(call, next);
        } catch (IOException | JSONException error) { call.reject("无法保存价格提醒", error); }
    }

    @PluginMethod public void getState(PluginCall call) {
        try { resolveState(call, store().snapshot()); }
        catch (IOException | JSONException error) { call.reject("无法读取价格提醒", error); }
    }

    @PluginMethod public void add(PluginCall call) {
        String symbol = call.getString("symbol", "");
        String condition = call.getString("condition", "");
        double target = call.getDouble("target", Double.NaN);
        double cool = call.getDouble("cooldownHours", Double.NaN);
        if (!symbol.matches("[A-Z0-9]{1,20}USDT") || !("above".equals(condition) || "below".equals(condition)) ||
            !Double.isFinite(target) || target <= 0 || !Double.isFinite(cool) || cool < 0 || cool > 168) {
            call.reject("请填写有效的目标价和冷却时间");
            return;
        }
        PriceAlertRules.Rule rule = new PriceAlertRules.Rule(UUID.randomUUID().toString(), symbol, condition, target,
            0.005, true, cool, System.currentTimeMillis(), null, null, null, null, null);
        update(call, state -> {
            JSONArray old = state.getJSONArray("alerts");
            JSONArray next = new JSONArray().put(PriceAlertStore.json(rule));
            for (int i = 0; i < old.length(); i++) next.put(old.getJSONObject(i));
            state.put("alerts", next);
            return null;
        }, true);
    }

    @PluginMethod public void toggle(PluginCall call) {
        String id = call.getString("id", "");
        boolean enabled = call.getBoolean("enabled", false);
        update(call, state -> {
            JSONArray alerts = state.getJSONArray("alerts");
            for (int i = 0; i < alerts.length(); i++) {
                PriceAlertRules.Rule rule = PriceAlertStore.rule(alerts.getJSONObject(i));
                if (rule.id().equals(id)) {
                    alerts.put(i, PriceAlertStore.json(rule.withEnabled(enabled, System.currentTimeMillis())));
                    break;
                }
            }
            return null;
        }, true);
    }

    @PluginMethod public void remove(PluginCall call) {
        String id = call.getString("id", "");
        update(call, state -> {
            JSONArray alerts = state.getJSONArray("alerts");
            for (int i = 0; i < alerts.length(); i++) {
                if (alerts.getJSONObject(i).getString("id").equals(id)) { alerts.remove(i); break; }
            }
            return null;
        }, true);
    }

    @PluginMethod public void updateMeta(PluginCall call) {
        Boolean paused = call.getBoolean("paused");
        Boolean dndEnabled = call.getBoolean("dndEnabled");
        String start = call.getString("dndStart");
        String end = call.getString("dndEnd");
        if (!validTime(start) || !validTime(end)) { call.reject("请输入 00:00–23:59 之间的时间"); return; }
        update(call, state -> {
            JSONObject meta = state.getJSONObject("meta");
            if (paused != null) meta.put("paused", paused);
            if (dndEnabled != null) meta.put("dndEnabled", dndEnabled);
            if (start != null) meta.put("dndStart", start);
            if (end != null) meta.put("dndEnd", end);
            return null;
        }, false);
    }

    private static boolean validTime(String value) {
        return value == null || value.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]");
    }

    @PluginMethod public void checkNow(PluginCall call) {
        if (!debug()) { call.reject("立即检查仅用于调试版"); return; }
        MANUAL_CHECKS.execute(() -> {
            try {
                PriceAlertChecks.Report report = PriceAlertChecks.run(getContext());
                call.resolve(new JSObject().put("hits", report.hits()).put("incomplete", report.incomplete()));
            } catch (IOException | JSONException error) { call.reject("检查提醒失败，请重试", error); }
        });
    }

    private boolean canRequest() {
        if (Build.VERSION.SDK_INT < 33) return false;
        PermissionState permission = getPermissionState("notifications");
        return permission == PermissionState.PROMPT || permission == PermissionState.PROMPT_WITH_RATIONALE;
    }

    @PluginMethod public void notificationState(PluginCall call) {
        String status = PriceAlertNotifications.status(getContext());
        if ("permission-denied".equals(status) && canRequest()) status = "prompt";
        call.resolve(new JSObject().put("status", status));
    }

    @PluginMethod public void requestNotifications(PluginCall call) {
        if (canRequest()) requestPermissionForAlias("notifications", call, "notificationPermissionResult");
        else notificationState(call);
    }

    @PermissionCallback private void notificationPermissionResult(PluginCall call) { notificationState(call); }

    @PluginMethod public void consumeLaunchSymbol(PluginCall call) {
        String symbol = ((MainActivity) getActivity()).consumeAlertSymbol();
        call.resolve(new JSObject().put("symbol", symbol));
    }
}
