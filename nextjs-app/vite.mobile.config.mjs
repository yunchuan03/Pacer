import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, transformWithEsbuild } from 'vite';

const app = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.join(app, 'mobile-app');
const defaultReleaseManifest = 'https://raw.githubusercontent.com/yunchuan03/Pacer/main/android-update.json';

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
    'process.env.NEXT_PUBLIC_API_URL': '""',
    'process.env.NEXT_PUBLIC_APP_VERSION': JSON.stringify(process.env.NEXT_PUBLIC_APP_VERSION || ''),
    'process.env.NEXT_PUBLIC_APP_VERSION_CODE': JSON.stringify(process.env.NEXT_PUBLIC_APP_VERSION_CODE || ''),
    'process.env.NEXT_PUBLIC_APP_RELEASE_MANIFEST_URL': JSON.stringify(process.env.NEXT_PUBLIC_APP_RELEASE_MANIFEST_URL || defaultReleaseManifest),
  },
  css: { postcss: app },
  build: { outDir: path.join(app, 'capacitor-local'), emptyOutDir: true },
});
