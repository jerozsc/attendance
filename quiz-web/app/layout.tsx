import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: '答题现场 · 实时互动问答',
    template: '%s · 答题现场',
  },
  description: '主持人发布题目，答题者实时抢答。倒计时、公布答案、复活卡，一个网页完成整场互动问答。',
  applicationName: '答题现场',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f4f0e6',
  colorScheme: 'light',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
