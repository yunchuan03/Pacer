package com.aitask.pathwise;

import android.content.Intent;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    private static final int OFFLINE_INBOX = 7301;
    private boolean showingOfflineInbox;
    private boolean reloadOnReturn;

    @Override
    protected void load() {
        registerPlugin(OfflineInspirationPlugin.class);
        registerPlugin(DeviceWorkspaceSeedPlugin.class);
        registerPlugin(DeviceWorkspaceBackupPlugin.class);
        registerPlugin(DeviceModelPlugin.class);
        super.load();
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame()) openOfflineInbox(true);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                super.onReceivedHttpError(view, request, response);
                if (request.isForMainFrame() && response.getStatusCode() >= 500) openOfflineInbox(true);
            }
        });
    }

    void openOfflineInbox(boolean fromLoadFailure) {
        if (showingOfflineInbox || isFinishing()) return;
        showingOfflineInbox = true;
        reloadOnReturn = fromLoadFailure;
        Intent intent = new Intent(this, OfflineInspirationActivity.class);
        intent.putExtra(OfflineInspirationActivity.WORKSPACE_URL, bridge.getServerUrl());
        startActivityForResult(intent, OFFLINE_INBOX);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == OFFLINE_INBOX) {
            showingOfflineInbox = false;
            if (resultCode == RESULT_OK && reloadOnReturn) {
                bridge.getWebView().loadUrl(bridge.getAppUrl());
            }
        }
    }
}
