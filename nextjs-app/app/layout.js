import './globals.css';

export const metadata = {
  title: 'PathWise · 个人规划与执行',
  description: '以安静的纸面节律，组织长周期目标规划与每日专注执行',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'PathWise',
  },
  icons: {
    icon: '/icons/icon-192.svg',
    apple: '/icons/icon-192.svg',
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#FCFBF8',
};

export default function RootLayout({ children }) {
  return (
    <html lang="zh-CN">
      <body className="bg-paper font-sans text-ink-body antialiased">
        {children}
      </body>
    </html>
  );
}
