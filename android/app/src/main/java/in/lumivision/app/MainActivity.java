package in.lumivision.app;

import android.content.ComponentName;
import android.net.Uri;
import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;
import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;
import java.util.Collections;

public class MainActivity extends AppCompatActivity {
    private static final Uri HOME = Uri.parse("https://lumivision.in/");
    private CustomTabsServiceConnection serviceConnection;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String provider = CustomTabsClient.getPackageName(
                this, Collections.singletonList("com.android.chrome"), false);
        if (provider == null) {
            openFallback();
            return;
        }
        serviceConnection = new CustomTabsServiceConnection() {
            @Override
            public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                client.warmup(0L);
                CustomTabsSession session = client.newSession(new CustomTabsCallback());
                if (session == null) {
                    openFallback();
                    return;
                }
                try {
                    new TrustedWebActivityIntentBuilder(HOME)
                            .setToolbarColor(getColor(in.lumivision.app.R.color.lumivision_green))
                            .setNavigationBarColor(getColor(in.lumivision.app.R.color.lumivision_green))
                            .setNavigationBarDividerColor(getColor(in.lumivision.app.R.color.lumivision_gold))
                            .build(session)
                            .launchTrustedWebActivity(MainActivity.this);
                    finish();
                } catch (RuntimeException error) {
                    openFallback();
                }
            }

            @Override
            public void onServiceDisconnected(ComponentName name) {
                // Chrome can reconnect on the next app launch.
            }
        };
        boolean bound = CustomTabsClient.bindCustomTabsService(this, provider, serviceConnection);
        if (!bound) openFallback();
    }

    private void openFallback() {
        CustomTabsIntent tab = new CustomTabsIntent.Builder()
                .setShowTitle(true)
                .setToolbarColor(getColor(in.lumivision.app.R.color.lumivision_green))
                .build();
        tab.launchUrl(this, HOME);
        finish();
    }

    @Override
    protected void onDestroy() {
        if (serviceConnection != null) {
            try { unbindService(serviceConnection); } catch (IllegalArgumentException ignored) { }
        }
        super.onDestroy();
    }
}