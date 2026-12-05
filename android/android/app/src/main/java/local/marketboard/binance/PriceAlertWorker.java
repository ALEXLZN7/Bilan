package local.marketboard.binance;

import android.content.Context;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;

public final class PriceAlertWorker extends Worker {
    private static final String WORK_NAME = "local.marketboard.binance.price-alerts";

    public PriceAlertWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    static void schedule(Context context, boolean enabled) {
        WorkManager work = WorkManager.getInstance(context);
        if (!enabled) {
            work.cancelUniqueWork(WORK_NAME);
            return;
        }
        Constraints constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(PriceAlertWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(constraints).build();
        work.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request);
    }

    @NonNull @Override public Result doWork() {
        try {
            PriceAlertChecks.Report report = PriceAlertChecks.run(getApplicationContext());
            Log.i("PriceAlertWorker", "Completed check, hits=" + report.hits() + ", incomplete=" + report.incomplete());
            return report.incomplete() ? Result.retry() : Result.success();
        } catch (IOException | JSONException error) {
            Log.w("PriceAlertWorker", "Price alert check will be retried", error);
            return Result.retry();
        }
    }
}
