import { createFileRoute } from "@tanstack/react-router";
import { AnalyticsDashboard } from "@/components/AnalyticsDashboard";

export const Route = createFileRoute("/dashboard/admin/analytics")({
  component: () => <AnalyticsDashboard allowedRole="admin" />,
});
