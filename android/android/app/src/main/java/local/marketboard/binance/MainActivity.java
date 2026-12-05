package local.marketboard.binance;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private String pendingAlertSymbol;

    @Override protected void onCreate(Bundle state) {
        registerPlugin(PriceAlertsPlugin.class);
        super.onCreate(state);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null || !PriceAlertNotifications.OPEN_ALERT.equals(intent.getAction())) return;
        String symbol = intent.getStringExtra(PriceAlertNotifications.SYMBOL);
        intent.removeExtra(PriceAlertNotifications.SYMBOL);
        setIntent(intent);
        if (symbol == null || !symbol.matches("[A-Z0-9]{1,20}USDT")) return;
        synchronized (this) { pendingAlertSymbol = symbol; }
        if (getBridge() != null) getBridge().triggerWindowJSEvent("marketboard-alert-open");
    }

    synchronized String consumeAlertSymbol() {
        String symbol = pendingAlertSymbol;
        pendingAlertSymbol = null;
        return symbol;
    }
}
