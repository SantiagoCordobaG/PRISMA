import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PRISMA · Imagina. Crea. Anima.",
  description: "PRISMA: imagina, crea y anima. Vídeo e imagen con una sola idea, sin elegir modelo.",
  icons: { icon: "/assets/favicon.svg" }
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
