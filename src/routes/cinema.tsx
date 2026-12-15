import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/cinema")({
  beforeLoad: () => {
    throw redirect({ to: "/cinema-studio", replace: true });
  },
});
