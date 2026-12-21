import type { Metadata } from 'next'
import './globals.css'

// Fonts loaded locally to avoid Google Fonts network issues
// (Google Fonts CDN was timing out in this environment)

export const metadata: Metadata = {
  title: 'KisanVaani - AI-Powered Voice Advisory for Indian Farmers',
  description: 'Call 896 from any basic phone and get instant AI-powered crop advisory in your language.',
  keywords: ['agriculture', 'AI', 'farmers', 'India', 'voice assistant', 'crop advisory'],
  authors: [{ name: 'KisanVaani Team' }],
  openGraph: {
    title: 'KisanVaani - Your Farm\'s AI Advisor',
    description: 'AI-powered voice advisory available on any phone. No smartphone needed.',
    type: 'website',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'KisanVaani - AI for Every Farm',
    description: 'Call 896 and get expert crop advice in seconds',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body className="font-sans antialiased bg-cream text-charcoal">
        {children}
      </body>
    </html>
  )
}
