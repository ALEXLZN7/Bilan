package local.marketboard.binance;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONException;
import org.json.JSONObject;

final class PriceAlertNotifications {
    static final String OPEN_ALERT = "local.marketboard.binance.OPEN_PRICE_ALERT";
    static final String SYMBOL = "priceAlertSymbol";
    private static final String CHANNEL = "alerts";

    static void initialize(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "价格提醒", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("到价及接近目标价的提醒");
            context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    static String status(Context context) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) return "permission-denied";
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return "notifications-disabled";
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
            if (channel != null) {
                if (channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return "channel-disabled";
                if (channel.getImportance() < NotificationManager.IMPORTANCE_HIGH) return "channel-silent";
            }
        }
        return "enabled";
    }

    static String deliver(Context context, JSONObject event) throws JSONException {
        String status = status(context);
        if (!"enabled".equals(status) && !"channel-silent".equals(status)) return status;
        String symbol = event.getString("symbol");
        String id = event.getString("id");
        String message = "fire".equals(event.getString("kind")) ? "已触及目标价 " : "正在接近目标价 ";
        Intent open = new Intent(context, MainActivity.class).setAction(OPEN_ALERT).putExtra(SYMBOL, symbol)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent destination = PendingIntent.getActivity(context, id.hashCode(), open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_price_alert)
            .setContentTitle(context.getString(R.string.app_name) + " · " + symbol).setContentText(message + event.getString("target") + " USDT")
            .setPriority(NotificationCompat.PRIORITY_HIGH).setDefaults(NotificationCompat.DEFAULT_ALL)
            .setContentIntent(destination).setAutoCancel(true).setOnlyAlertOnce(true);
        try {
            NotificationManagerCompat.from(context).notify(id, 0, notification.build());
            return "enabled".equals(status) ? "sent" : status;
        } catch (SecurityException permissionChanged) { return "permission-denied"; }
    }
}
