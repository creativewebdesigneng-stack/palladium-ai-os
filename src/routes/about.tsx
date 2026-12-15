import { createFileRoute, Link } from "@tanstack/react-router";

function AboutPage() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#080811] px-6 py-20 text-white">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(124,58,237,.22),transparent_55%)]" />
      <div className="relative mx-auto max-w-4xl">
        <p className="text-xs font-semibold uppercase tracking-[.28em] text-violet-300">Blackstar · Intelligence Hub & Infrastructure</p>
        <h1 className="mt-6 max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl">A connected command layer for intelligent work.</h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-zinc-300">
          Blackstar brings models, agents, tools, workflows and operational controls into one governed workspace. Its Astra-class engine is designed as bounded general intelligence infrastructure: capable, inspectable and subject to human-defined permissions.
        </p>
        <div className="mt-10 flex flex-wrap gap-3">
          <Link to="/features" className="rounded-full bg-violet-500 px-6 py-3 text-sm font-semibold text-white transition hover:bg-violet-400">Explore capabilities</Link>
          <Link to="/pricing" className="rounded-full border border-white/15 px-6 py-3 text-sm font-semibold text-white transition hover:bg-white/5">View plans</Link>
        </div>
        <section className="mt-20 grid gap-5 border-t border-white/10 pt-8 sm:grid-cols-3">
          <div><h2 className="font-semibold">Intelligence</h2><p className="mt-2 text-sm leading-6 text-zinc-400">Model routing, agent execution, memory and knowledge in a shared architecture.</p></div>
          <div><h2 className="font-semibold">Orchestration</h2><p className="mt-2 text-sm leading-6 text-zinc-400">Workforce, missions, tools and approvals designed to keep execution observable.</p></div>
          <div><h2 className="font-semibold">Infrastructure</h2><p className="mt-2 text-sm leading-6 text-zinc-400">Connectors, security boundaries, audit trails and deployment controls.</p></div>
        </section>
        <p className="mt-16 text-xs text-zinc-500">Blackstar is a developing platform. Feature availability depends on release status and workspace access.</p>
      </div>
    </main>
  );
}

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { title: "About Blackstar — Intelligence Hub & Infrastructure" },
      { name: "description", content: "Learn about Blackstar's governed intelligence, agent orchestration and infrastructure platform." },
    ],
  }),
  component: AboutPage,
});
