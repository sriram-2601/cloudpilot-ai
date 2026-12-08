import type { Metadata, Viewport } from 'next';
import './globals.css';
import { CloudPilotProvider } from '@/components/CloudPilotProvider';

export const metadata: Metadata = {
  title: 'CloudPilot AI — Remote AI Agent Control & Mobile Approval',
  description:
    'Control AI coding agents like Google Antigravity remotely, receive real-time permission requests on mobile, and monitor cloud/desktop execution.',
  manifest: '/manifest.json',
  icons: {
    icon: '/icon-192.png',
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'CloudPilot AI',
  },
};

export const viewport: Viewport = {
  themeColor: '#070b14',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#070b14] text-slate-100 antialiased">
        <CloudPilotProvider>{children}</CloudPilotProvider>
      </body>
    </html>
  );
}
