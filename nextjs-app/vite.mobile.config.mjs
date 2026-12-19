import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, transformWithEsbuild } from 'vite';

const app = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.join(app, 'mobile-app');
const defaultReleaseManifest = 'https://raw.githubusercontent.com/yunchuan03/Pacer/main/android-update.json';
const sync = loadEnv('production', mobile, 'PACER_SUPABASE_');
const projectUrl = sync.PACER_SUPABASE_URL?.trim() || '';
const publicKey = sync.PACER_SUPABASE_PUBLISHABLE_KEY?.trim() || '';
if ((projectUrl || publicKey) && (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(projectUrl) ||
    !/^sb_publishable_[\w-]+$/.test(publicKey))) {
  throw new Error('手机预填配置仅接受 Supabase 项目 HTTPS 地址和 sb_publishable_ 公开密钥。');
}

export default defineConfig({
  root: mobile,
  base: './',
  plugins: [
    {
      name: 'workspace-jsx',
      enforce: 'pre',
      transform(code, id) {
        if (id.startsWith(app.replaceAll('\\', '/')) && id.endsWith('.js') && !id.includes('/node_modules/')) {
          return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
        }
      },
    },
    react(),
  ],
  resolve: {
    alias: {
      '@': app,
      'next/link': path.join(mobile, 'navigation.jsx'),
      'next/navigation': path.join(mobile, 'navigation.jsx'),
      'next/dynamic': path.join(mobile, 'dynamic.jsx'),
      mermaid: path.join(app, 'node_modules/mermaid/dist/mermaid.min.js'),
    },
  },
  define: {
    'import.meta.env.PACER_SUPABASE_URL': JSON.stringify(projectUrl),
    'import.meta.env.PACER_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(publicKey),
    'process.env.NEXT_PUBLIC_API_URL': '""',
    'process.env.NEXT_PUBLIC_APP_VERSION': JSON.stringify(process.env.NEXT_PUBLIC_APP_VERSION || ''),
    'process.env.NEXT_PUBLIC_APP_VERSION_CODE': JSON.stringify(process.env.NEXT_PUBLIC_APP_VERSION_CODE || ''),
    'process.env.NEXT_PUBLIC_APP_RELEASE_MANIFEST_URL': JSON.stringify(process.env.NEXT_PUBLIC_APP_RELEASE_MANIFEST_URL || defaultReleaseManifest),
  },
  css: { postcss: app },
  build: { outDir: path.join(app, 'capacitor-local'), emptyOutDir: true },
});
