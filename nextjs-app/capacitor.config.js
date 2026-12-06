/**
 * Capacitor 配置（Android 原生套壳，默认指向独立移动端 `/m` 入口）。
 *
 * 打包方式：
 * 1. 云端正式包（推荐）：设置环境变量 CAPACITOR_SERVER_URL=https://your-app.vercel.app/m 后执行 `npm run cap:sync`
 * 2. 局域网联调包：设置 CAPACITOR_SERVER_URL=http://192.168.x.x:3000/m 后执行 `npm run cap:sync`（自动允许 cleartext）
 * 3. 未设置 CAPACITOR_SERVER_URL 时，App 从 APK 打开内置工作台。
 */

const serverUrl = (process.env.CAPACITOR_SERVER_URL || '').trim();
const isHttpCleartext = serverUrl.startsWith('http://');

/** @type {import('@capacitor/cli').CapacitorConfig} */
const config = {
  appId: 'com.aitask.pathwise',
  appName: 'Pacer',
  webDir: serverUrl ? 'capacitor-web' : 'capacitor-local',
  backgroundColor: '#FCFBF8',
  ...(serverUrl
    ? {
        server: {
          url: serverUrl,
          cleartext: isHttpCleartext,
          androidScheme: isHttpCleartext ? 'http' : 'https',
        },
      }
    : {
        // The bridge includes plugin arguments in debug logs by default.
        loggingBehavior: 'none',
        server: {
          androidScheme: 'https',
        },
      }),
  android: {
    backgroundColor: '#FCFBF8',
    allowMixedContent: isHttpCleartext,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#FCFBF8',
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_icon_config_sample',
      iconColor: '#B83B2B',
    },
  },
};

module.exports = config;
