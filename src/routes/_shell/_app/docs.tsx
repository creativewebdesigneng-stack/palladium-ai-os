import { createFileRoute } from "@tanstack/react-router";
import DocsPanel from "@/components/dev-portal/DocsPanel";

function DocumentationPage() {
  return (
    <main className="blackstar-core-page blackstar-audit-page">
      <div className="mx-auto w-full max-w-6xl">
        <header className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[.22em] text-violet-400">Blackstar developer resources</p>
          <h1 className="mt-2 text-3xl font-semibold text-white">Documentation</h1>
          <p className="mt-2 max-w-2xl text-sm text-zinc-400">API references, integration guidance and examples for building with Blackstar.</p>
        </header>
        <DocsPanel />
      </div>
    </main>
  );
}

export const Route = createFileRoute("/_shell/_app/docs")({
  head: () => ({
    meta: [
      { title: "Documentation — Blackstar" },
      { name: "description", content: "API references, guides and examples for building on Blackstar." },
      { property: "og:title", content: "Documentation — Blackstar" },
      { property: "og:description", content: "API references, guides and examples for building on Blackstar." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: DocumentationPage,
});
