import { createFileRoute } from "@tanstack/react-router";
import { AnalyticsDashboard } from "@/components/AnalyticsDashboard";

export const Route = createFileRoute("/dashboard/registrar/analytics")({
  component: () => <AnalyticsDashboard allowedRole="registrar" />,
});
