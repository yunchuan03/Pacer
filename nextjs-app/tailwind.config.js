/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './features/**/*.{js,ts,jsx,tsx,mdx}',
    './mobile-app/**/*.{js,jsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Source Han Serif SC"', '"Noto Serif SC"', '"STSong"', '"Songti SC"', 'Georgia', 'serif'],
        'serif-display': ['"Source Han Serif SC"', '"Noto Serif SC"', '"STSong"', '"Songti SC"', 'Georgia', 'serif'],
        sans: ['"PingFang SC"', '"Hiragino Sans GB"', '"Segoe UI"', '"Microsoft YaHei UI"', '"Microsoft YaHei"', '-apple-system', 'BlinkMacSystemFont', 'system-ui', 'sans-serif'],
        'sans-body': ['"PingFang SC"', '"Hiragino Sans GB"', '"Segoe UI"', '"Microsoft YaHei UI"', '"Microsoft YaHei"', '-apple-system', 'BlinkMacSystemFont', 'system-ui', 'sans-serif'],
        serif: ['"Source Han Serif SC"', '"Noto Serif SC"', '"STSong"', '"Songti SC"', 'Georgia', 'serif'],
        mono: ['"Cascadia Mono"', '"JetBrains Mono"', '"SFMono-Regular"', 'Consolas', '"PingFang SC"', '"Microsoft YaHei UI"', '"Microsoft YaHei"', 'monospace'],
      },
      colors: {
        // Paper & Cadence 核心纸面墨色
        paper: '#FCFBF8',
        'paper-muted': '#F5F3EE',
        ink: '#23211E',
        'ink-body': '#4B4843',
        'ink-muted': '#858078',
        rule: '#E3DFD7',

        // 克制语义色
        seal: '#B83B2B',
        'seal-soft': '#F9ECEA',
        moss: '#4E6E52',
        'moss-soft': '#EEF3EE',
        ochre: '#9A6B2F',
        'ochre-soft': '#FAF3E8',
        'slate-ink': '#3D5A6C',
        'slate-ink-soft': '#EDF2F5',

        // 左滑操作区使用较柔和的墨色和朱红，保留纸白色文字。
        'swipe-ink': '#56524D',
        'swipe-seal': '#B7554B',

        // 旧色名别名，确保未迁移模块平滑过渡
        header: '#23211E',
        body: '#4B4843',
        light: '#858078',
        border: '#E3DFD7',
        accent: '#B83B2B',
        'accent-medium': '#9A6B2F',
      },
      maxHeight: {
        '0': '0',
        '500': '500px',
      },
      transitionProperty: {
        all: 'all',
      },
      fontSize: {
        xxs: '0.65rem',
      },
    },
  },
  plugins: [],
};
