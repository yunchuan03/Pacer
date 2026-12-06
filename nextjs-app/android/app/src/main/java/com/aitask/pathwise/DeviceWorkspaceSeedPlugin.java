package com.aitask.pathwise;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "DeviceWorkspaceSeed")
public class DeviceWorkspaceSeedPlugin extends Plugin {
    private static final int MAX_BYTES = 20 * 1024 * 1024;

    private File seed() {
        return new File(getContext().getFilesDir(), "initial-workspace.json");
    }

    @PluginMethod
    public void read(PluginCall call) {
        if (getBridge().getServerUrl() != null) {
            call.unavailable("Available only to the installed workspace");
            return;
        }
        File file = seed();
        if (!file.exists()) {
            call.resolve(new JSObject());
            return;
        }
        try (var source = new FileInputStream(file); var copy = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = source.read(buffer)) != -1) {
                if (copy.size() + count > MAX_BYTES) throw new IOException("Workspace file is too large");
                copy.write(buffer, 0, count);
            }
            var result = new JSObject();
            result.put("snapshot", new String(copy.toByteArray(), StandardCharsets.UTF_8));
            call.resolve(result);
        } catch (IOException error) {
            call.reject("无法读取初始工作区文件");
        }
    }

    @PluginMethod
    public void acknowledge(PluginCall call) {
        if (getBridge().getServerUrl() != null) {
            call.unavailable("Available only to the installed workspace");
            return;
        }
        File file = seed();
        if (file.exists() && !file.delete()) {
            call.reject("无法清理已导入的工作区文件");
            return;
        }
        call.resolve();
    }
}
