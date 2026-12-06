package com.aitask.pathwise;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "OfflineInspiration")
public class OfflineInspirationPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            activity.openOfflineInbox(false);
            call.resolve();
        });
    }
}
