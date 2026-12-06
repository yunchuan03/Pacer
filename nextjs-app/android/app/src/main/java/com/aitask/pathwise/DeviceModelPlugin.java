package com.aitask.pathwise;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;

@CapacitorPlugin(name = "DeviceModel")
public class DeviceModelPlugin extends Plugin {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "pathwise-device-model";
    private static final String COMPLETIONS_PATH = "/chat/completions";
    private static final int MAX_RESPONSE_BYTES = 512 * 1024;
    private final ExecutorService requests = Executors.newSingleThreadExecutor();

    private boolean isLocalWorkspace(PluginCall call) {
        if (getBridge().getServerUrl() == null) return true;
        call.unavailable("Available only to the installed workspace");
        return false;
    }

    private SharedPreferences settings() {
        return getContext().getSharedPreferences(KEY_ALIAS, Context.MODE_PRIVATE);
    }

    private JSObject modelInfo() {
        var settings = settings();
        var result = new JSObject();
        result.put("baseUrl", settings.getString("baseUrl", ""));
        result.put("model", settings.getString("model", ""));
        result.put("hasKey", settings.contains("encryptedKey") && settings.contains("iv"));
        return result;
    }

    @PluginMethod
    public void read(PluginCall call) {
        if (isLocalWorkspace(call)) call.resolve(modelInfo());
    }

    @PluginMethod
    public void save(PluginCall call) {
        if (!isLocalWorkspace(call)) return;
        String baseUrl = call.getString("baseUrl", "").trim().replaceAll("/+$", "");
        String model = call.getString("model", "").trim();
        String apiKey = call.getString("apiKey", "").trim();
        try {
            modelEndpoint(baseUrl);
        } catch (IllegalArgumentException error) {
            call.reject("请输入有效的 HTTPS 模型接口地址，地址中不能包含参数或密码");
            return;
        }
        if (model.isEmpty() || model.length() > 200) {
            call.reject("请输入有效的模型 ID");
            return;
        }
        var settings = settings();
        if (apiKey.isEmpty()) {
            if (!settings.contains("encryptedKey") || !settings.contains("iv") ||
                !baseUrl.equals(settings.getString("baseUrl", ""))) {
                call.reject("首次配置或更改接口地址时，请填写 API Key");
                return;
            }
        } else if (!apiKey.matches("[!-~]{1,2048}")) {
            call.reject("API Key 格式不正确");
            return;
        }
        var update = settings.edit().putString("baseUrl", baseUrl).putString("model", model);
        try {
            if (!apiKey.isEmpty()) {
                var cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, encryptionKey(true));
                update.putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
                byte[] encrypted = cipher.doFinal(apiKey.getBytes(StandardCharsets.UTF_8));
                update.putString("encryptedKey", Base64.encodeToString(encrypted, Base64.NO_WRAP));
            }
            if (!update.commit()) {
                call.reject("手机未能保存模型配置，请重试");
                return;
            }
            call.resolve(modelInfo());
        } catch (GeneralSecurityException | IOException error) {
            call.reject("手机未能加密保存 API Key，请重试");
        }
    }

    @PluginMethod
    public void complete(PluginCall call) {
        if (!isLocalWorkspace(call)) return;
        var messages = call.getArray("messages");
        var tools = call.getArray("tools");
        if (messages == null || messages.length() == 0 || tools == null) {
            call.reject("无法读取本次 AI 请求");
            return;
        }
        var settings = settings();
        String baseUrl = settings.getString("baseUrl", "");
        String model = settings.getString("model", "");
        String encryptedKey = settings.getString("encryptedKey", "");
        String iv = settings.getString("iv", "");
        if (baseUrl.isEmpty() || model.isEmpty() || encryptedKey.isEmpty() || iv.isEmpty()) {
            call.reject("请先在「设置 → 模型配置」填写 API Key");
            return;
        }
        requests.execute(() -> {
            try {
                String apiKey = decryptKey(encryptedKey, iv);
                var payload = new JSObject();
                payload.put("model", model);
                payload.put("messages", messages);
                if (tools.length() > 0) payload.put("tools", tools);
                call.resolve(requestCompletion(baseUrl, apiKey, payload));
            } catch (GeneralSecurityException | IllegalArgumentException error) {
                call.reject("手机无法读取模型配置，请重新填写 API Key 并保存");
            } catch (SocketTimeoutException error) {
                call.reject("模型服务响应超时，请稍后重试");
            } catch (JSONException error) {
                call.reject("模型返回了无法识别的结果，请检查接口地址和模型 ID");
            } catch (ModelResponseException error) {
                call.reject(error.getMessage());
            } catch (IOException error) {
                call.reject("手机无法连接模型服务，请检查网络和接口地址");
            }
        });
    }

    private static URI modelEndpoint(String baseUrl) {
        URI uri = URI.create(baseUrl);
        if (baseUrl.length() > 1000 || !"https".equalsIgnoreCase(uri.getScheme()) ||
            uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null ||
            uri.getFragment() != null || uri.getPort() == 0 || uri.getPort() > 65535) {
            throw new IllegalArgumentException("Invalid model URL");
        }
        return uri.getPath().endsWith(COMPLETIONS_PATH) ? uri : URI.create(baseUrl + COMPLETIONS_PATH);
    }

    private SecretKey encryptionKey(boolean create) throws GeneralSecurityException, IOException {
        var keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        var key = (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        if (key != null) return key;
        if (!create) throw new GeneralSecurityException("Device key unavailable");
        var generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    private String decryptKey(String encryptedKey, String iv) throws GeneralSecurityException, IOException {
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, encryptionKey(false),
            new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(encryptedKey, Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    private JSObject requestCompletion(String baseUrl, String apiKey, JSObject payload)
        throws IOException, JSONException {
        var connection = (HttpsURLConnection) modelEndpoint(baseUrl).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(60000);
            connection.setRequestProperty("Authorization", "Bearer " + apiKey);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("Accept", "application/json");
            connection.setDoOutput(true);
            byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(body.length);
            try (var output = connection.getOutputStream()) {
                output.write(body);
            }
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new ModelResponseException(statusMessage(status));
            try (var input = connection.getInputStream()) {
                return new JSObject(readResponse(input));
            }
        } finally {
            connection.disconnect();
        }
    }

    private static String readResponse(InputStream input) throws IOException {
        var buffer = new byte[8192];
        var response = new ByteArrayOutputStream();
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (response.size() + count > MAX_RESPONSE_BYTES) {
                throw new ModelResponseException("模型回复过长，请缩小本次整理范围");
            }
            response.write(buffer, 0, count);
        }
        return new String(response.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String statusMessage(int status) {
        if (status == 401 || status == 403) return "模型服务拒绝访问，请检查 API Key 和模型权限";
        if (status == 429) return "模型服务请求过多或额度不足，请稍后重试";
        if (status >= 300 && status < 400) return "模型接口地址发生跳转，请填写最终的 HTTPS 地址";
        if (status < 500) return "模型服务未接受请求，请检查接口地址和模型 ID（" + status + "）";
        return "模型服务暂时不可用，请稍后重试（" + status + "）";
    }

    private static class ModelResponseException extends IOException {
        ModelResponseException(String message) {
            super(message);
        }
    }

    @Override
    protected void handleOnDestroy() {
        requests.shutdownNow();
        super.handleOnDestroy();
    }
}
