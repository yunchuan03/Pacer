package com.aitask.pathwise;

import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

public class OfflineInspirationActivity extends AppCompatActivity {
    static final String WORKSPACE_URL = "workspaceUrl";
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final int PAPER = Color.rgb(252, 251, 248);
    private static final int INK = Color.rgb(35, 33, 30);
    private static final long RETRY_MS = 15000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable scheduledSync = this::sync;
    private EditText input;
    private EditText passcode;
    private TextView status;
    private ArrayAdapter<String> records;
    private OfflineInspirationStore store;
    private String endpoint;
    private boolean active;
    private boolean syncing;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        store = new OfflineInspirationStore(getApplicationContext());
        String workspace = getIntent().getStringExtra(WORKSPACE_URL);
        if (workspace != null) {
            endpoint = Uri.parse(workspace).buildUpon().path("/api/inspirations/offline")
                .clearQuery().fragment(null).build().toString();
        }

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(PAPER);
        ViewCompat.setOnApplyWindowInsetsListener(page, (view, insets) -> {
            var bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
            view.setPadding(bars.left + dp(20), bars.top + dp(16), bars.right + dp(20), bars.bottom + dp(12));
            return insets;
        });
        setContentView(page);
        page.setFocusableInTouchMode(true);
        page.requestFocus();

        TextView title = text("离线灵感碎片", 26);
        ViewCompat.setAccessibilityHeading(title, true);
        page.addView(title);
        input = new EditText(this);
        input.setHint("记下一条灵感");
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        input.setMinLines(3);
        input.setMaxLines(6);
        input.setFilters(new InputFilter[] { new InputFilter.LengthFilter(4000) });
        page.addView(input);
        page.addView(button("保存到手机", this::save));

        status = text("", 14);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        page.addView(status);
        passcode = new EditText(this);
        passcode.setHint("访问口令");
        passcode.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        passcode.setVisibility(View.GONE);
        page.addView(passcode);

        LinearLayout actions = new LinearLayout(this);
        actions.addView(button("同步", this::sync), new LinearLayout.LayoutParams(0, -2, 1));
        actions.addView(button("返回工作台", this::returnToWorkspace), new LinearLayout.LayoutParams(0, -2, 1));
        page.addView(actions);

        ListView list = new ListView(this);
        records = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1);
        list.setAdapter(records);
        page.addView(list, new LinearLayout.LayoutParams(-1, 0, 1));
        refreshRecords();
    }

    @Override
    protected void onStart() {
        super.onStart();
        active = true;
        sync();
    }

    @Override
    protected void onStop() {
        active = false;
        handler.removeCallbacks(scheduledSync);
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        IO.execute(store::close);
        super.onDestroy();
    }

    private void save() {
        String content = input.getText().toString().trim();
        if (content.isEmpty()) {
            input.setError("请输入灵感内容");
            return;
        }
        try {
            store.save(content);
            input.setText("");
            refreshRecords();
            status.setText("已保存到手机");
            sync();
        } catch (android.database.sqlite.SQLiteException error) {
            status.setText("设备存储不可用，请稍后重试");
        }
    }

    private void refreshRecords() {
        List<String> rows = new ArrayList<>();
        for (var fragment : store.read(false)) {
            rows.add(fragment.content() + "\n" + (fragment.synced() ? "已同步" : "待同步"));
        }
        records.clear();
        records.addAll(rows);
    }

    private void sync() {
        if (!active || syncing) return;
        handler.removeCallbacks(scheduledSync);
        List<OfflineInspirationStore.Fragment> pending = store.read(true);
        if (pending.isEmpty() || endpoint == null) {
            status.setText(pending.isEmpty() ? "没有待同步的灵感" : "已保存到手机，等待配置工作台");
            return;
        }
        syncing = true;
        String suppliedPasscode = passcode.getText().toString().trim();
        status.setText("正在同步…");
        IO.execute(() -> {
            int result = 0;
            try {
                for (var fragment : pending) {
                    result = upload(fragment, suppliedPasscode);
                    if (result != 201) break;
                    store.markSynced(fragment.id());
                }
            } catch (IOException | JSONException | android.database.sqlite.SQLiteException error) {
                result = 0;
            }
            int code = result;
            runOnUiThread(() -> completeSync(code));
        });
    }

    private void completeSync(int code) {
        syncing = false;
        if (isDestroyed()) return;
        refreshRecords();
        boolean needsPasscode = code == 401 || code == 403;
        passcode.setVisibility(needsPasscode ? View.VISIBLE : View.GONE);
        if (needsPasscode) {
            status.setText("请填写访问口令，再点同步");
        } else if (code == 201 && store.read(true).isEmpty()) {
            status.setText("已同步到工作台");
        } else {
            status.setText("已保存在手机，稍后会重试同步");
        }
        if (active && !needsPasscode && !store.read(true).isEmpty()) {
            handler.postDelayed(scheduledSync, code == 201 ? 0 : RETRY_MS);
        }
    }

    private int upload(OfflineInspirationStore.Fragment fragment, String suppliedPasscode)
        throws IOException, JSONException {
        HttpURLConnection connection = (HttpURLConnection) new URL(endpoint).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(7000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("Idempotency-Key", fragment.id());
            if (!suppliedPasscode.isEmpty()) {
                connection.setRequestProperty("X-Access-Passcode", suppliedPasscode);
            }
            connection.setDoOutput(true);
            byte[] payload = new JSONObject().put("content", fragment.content()).toString()
                .getBytes(StandardCharsets.UTF_8);
            try (var output = connection.getOutputStream()) {
                output.write(payload);
            }
            int response = connection.getResponseCode();
            if (response == 201) {
                try (InputStream body = connection.getInputStream()) {
                    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                    byte[] chunk = new byte[1024];
                    int length;
                    while ((length = body.read(chunk)) != -1 && buffer.size() < 32768) {
                        buffer.write(chunk, 0, length);
                    }
                    if (new JSONObject(new String(buffer.toByteArray(), StandardCharsets.UTF_8)).getInt("id") < 1) {
                        throw new JSONException("Missing server fragment id");
                    }
                }
            }
            return response;
        } finally {
            connection.disconnect();
        }
    }

    private void returnToWorkspace() {
        setResult(RESULT_OK);
        finish();
    }

    private TextView text(String label, int size) {
        TextView view = new TextView(this);
        view.setText(label);
        view.setTextSize(size);
        view.setTextColor(INK);
        view.setPadding(0, dp(8), 0, dp(8));
        return view;
    }

    private Button button(String label, Runnable action) {
        Button view = new Button(this);
        view.setText(label);
        view.setOnClickListener(ignored -> action.run());
        return view;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
