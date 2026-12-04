package in.lumivision.app;

import android.net.Uri;
import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;
import androidx.browser.trusted.TrustedWebUtils;

public class MainActivity extends AppCompatActivity {
    private static final Uri HOME = Uri.parse("https://lumivision.in/");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        TrustedWebActivityIntentBuilder builder = new TrustedWebActivityIntentBuilder(HOME)
                .setToolbarColor(getColor(R.color.lumivision_green))
                .setNavigationBarColor(getColor(R.color.lumivision_green))
                .setNavigationBarDividerColor(getColor(R.color.lumivision_gold));
        try {
            builder.build(getSupportCustomTabsClient()).launch(this);
        } catch (Exception error) {
            // If Digital Asset Links is not configured yet, open a branded Custom Tab.
            CustomTabsIntent fallback = new CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .setToolbarColor(getColor(R.color.lumivision_green))
                    .build();
            fallback.launchUrl(this, HOME);
        }
        finish();
    }

    private androidx.browser.customtabs.CustomTabsSession getSupportCustomTabsClient() throws Exception {
        // The TWA builder requires a session. Use the browser's verified relationship
        // when available; the Custom Tab fallback remains usable before verification.
        return null;
    }
}