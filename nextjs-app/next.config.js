const path = require('path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  onDemandEntries: {
    // 开发态让已编译的页面 1 小时内常驻内存，避免来回切页时反复驱逐重编导致明显卡顿
    maxInactiveAge: 60 * 60 * 1000,
    pagesBufferLength: 20,
  },
  serverExternalPackages: ['@mariozechner/pi-agent-core', '@mariozechner/pi-ai'],
  outputFileTracingRoot: __dirname,
  eslint: {
    dirs: ['app', 'components', 'context', 'features', 'hooks', 'lib', 'services', 'utils'],
  },
  outputFileTracingExcludes: {
    '*': [
      './android/**',
      './capacitor-web/**',
      './capacitor-local/**',
      './.codex-temp/**',
      'node_modules/@capacitor/**',
      'node_modules/mermaid/**',
      'node_modules/katex/**',
      'node_modules/recharts/**',
      'node_modules/vitest/**',
      'node_modules/jsdom/**',
      'node_modules/@testing-library/**',
    ],
    '/api/pi/**': [
      'node_modules/@mariozechner/**',
      'node_modules/@mistralai/**',
      'node_modules/typebox/**',
      'node_modules/openai/**',
      'node_modules/@anthropic-ai/**',
      'node_modules/google-auth-library/**',
      'node_modules/zod/**',
    ],
  },
  experimental: {
    optimizePackageImports: ['react-icons', 'recharts', 'react-markdown', 'date-fns'],
  },
  async headers() {
    return [{
      source: '/api/pi/:path*',
      headers: [
        { key: 'Access-Control-Allow-Origin', value: 'https://localhost' },
        { key: 'Access-Control-Allow-Headers', value: 'Content-Type, X-Access-Passcode' },
        { key: 'Access-Control-Allow-Methods', value: 'GET, POST, DELETE, OPTIONS' },
        { key: 'Vary', value: 'Origin' },
      ],
    }];
  },
  webpack(config, { dev }) {
    // mermaid 官方 ESM 入口含 3000+ 子模块与数十个动态 chunk，会导致 /create 开发编译与构建极慢；
    // 改走单文件预压缩包 + noParse，仅在实际渲染 ```mermaid 代码块时按需懒加载。
    const mermaidMinPath = path.resolve(__dirname, 'node_modules/mermaid/dist/mermaid.min.js');
    config.resolve = config.resolve || {};
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      mermaid$: mermaidMinPath,
    };
    const existingNoParse = config.module?.noParse;
    const mermaidNoParse = /mermaid\.min\.js$/;
    config.module = config.module || {};
    config.module.noParse = Array.isArray(existingNoParse)
      ? [...existingNoParse, mermaidNoParse]
      : existingNoParse
        ? [existingNoParse, mermaidNoParse]
        : [mermaidNoParse];

    if (dev) {
      config.watchOptions = {
        ...(config.watchOptions || {}),
        ignored: [
          '**/node_modules/**',
          '**/.git/**',
          '**/.next/**',
          '**/android/**',
          '**/capacitor-web/**',
          '**/capacitor-local/**',
          '**/.codex-temp/**',
        ],
      };
    }
    return config;
  },
  async rewrites() {
    return {
      fallback: [
        {
          source: '/api/:path*',
          destination: 'http://localhost:8000/:path*',
        },
      ],
    };
  },
};

module.exports = nextConfig;
