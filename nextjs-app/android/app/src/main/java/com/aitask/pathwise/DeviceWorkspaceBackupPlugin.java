package com.aitask.pathwise;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "DeviceWorkspaceBackup")
public class DeviceWorkspaceBackupPlugin extends Plugin {
    private static final String DRAFT_PREFIX = "workspace-backup-";

    @PluginMethod
    public void save(PluginCall call) {
        if (getBridge().getServerUrl() != null) {
            call.unavailable("仅安装版工作台可保存本机备份");
            return;
        }
        String filename = call.getString("filename");
        String json = call.getString("json");
        if (filename == null || !filename.matches("pathwise-workspace-\\d{8}\\.json") || json == null) {
            call.reject("备份文件参数无效");
            return;
        }

        File draft = null;
        try {
            draft = File.createTempFile(DRAFT_PREFIX, ".json", getContext().getCacheDir());
            try (var output = new FileOutputStream(draft)) {
                output.write(json.getBytes(StandardCharsets.UTF_8));
            }
        } catch (IOException error) {
            if (draft != null) draft.delete();
            call.reject("无法准备本机备份文件");
            return;
        }
        // Capacitor 将文件选择器的调用参数存入 Activity 状态，只保留临时文件名。
        call.getData().remove("json");
        call.getData().put("draft", draft.getName());

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, filename);
        try {
            startActivityForResult(call, intent, "finishSave");
        } catch (ActivityNotFoundException error) {
            draft.delete();
            call.reject("无法打开系统文件保存器");
        }
    }

    @ActivityCallback
    private void finishSave(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String filename = call.getString("draft", "");
        if (!filename.matches(DRAFT_PREFIX + "\\d+\\.json")) {
            call.reject("无法找到待保存的备份文件");
            return;
        }
        File draft = new File(getContext().getCacheDir(), filename);
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            draft.delete();
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        Intent data = result.getData();
        Uri destination = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || destination == null) {
            draft.delete();
            call.reject("无法获取备份文件的保存位置");
            return;
        }
        execute(() -> writeBackup(call, draft, destination));
    }

    private void writeBackup(PluginCall call, File draft, Uri destination) {
        try (var input = new FileInputStream(draft);
             var output = getContext().getContentResolver().openOutputStream(destination)) {
            if (output == null) throw new IOException("无法写入备份文件");
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
        } catch (IOException | SecurityException error) {
            call.reject("无法写入备份文件，请重新选择保存位置");
            return;
        } finally {
            draft.delete();
        }
        call.resolve(new JSObject().put("saved", true));
    }
}
