import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ViralLens Docs — Grounded Document Intelligence',
  description:
    'Private, version-aware, citation-grounded RAG workspace for contracts, policies, reports, and table-heavy PDFs.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
