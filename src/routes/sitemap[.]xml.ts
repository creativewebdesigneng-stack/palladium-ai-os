import { createFileRoute } from "@tanstack/react-router";

const PUBLIC_PATHS = [
  "/",
  "/about",
  "/features",
  "/pricing",
  "/developers",
  "/business",
  "/resources",
  "/tools",
  "/help",
  "/ai-agents",
] as const;

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

export function buildPublicSitemap(origin: string) {
  const base = new URL(origin).origin;
  const urls = PUBLIC_PATHS.map((path) => `  <url><loc>${escapeXml(new URL(path, base).toString())}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: ({ request }) => new Response(buildPublicSitemap(new URL(request.url).origin), {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Cache-Control": "public, max-age=3600, s-maxage=86400",
          "X-Content-Type-Options": "nosniff",
        },
      }),
    },
  },
});
