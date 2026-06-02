import type { Metadata } from "next"
import "./globals.css"
import "katex/dist/katex.min.css"

export const metadata: Metadata = {
  title: "Multimodal GraphRAG Chatbot",
  description: "A state-of-the-art hybrid vector and Knowledge Graph RAG chatbot platform powered by Neo4j and RAG-Anything.",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
