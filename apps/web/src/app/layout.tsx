import type { Metadata, Viewport } from 'next';
import { I18nProvider } from '@/components/shell/i18n';
import './globals.css';

export const metadata: Metadata = { title: { default: 'School ERP', template: '%s · School ERP' }, description: 'Multi-school management platform' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased"><I18nProvider>{children}</I18nProvider></body>
    </html>
  );
}
