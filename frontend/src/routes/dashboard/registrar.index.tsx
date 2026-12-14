import { createFileRoute } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { StatCard } from "@/components/StatCard";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  Users,
  UserCheck,
  ClipboardList,
  BookOpen,
  Building2,
  GraduationCap,
  RefreshCw,
} from "lucide-react";
import { fetchRegistrarDashboardStats, type RegistrarDashboardStats } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

export const Route = createFileRoute("/dashboard/registrar/")({
  component: RegistrarDashboard,
});

const initialStats: RegistrarDashboardStats = {
  pendingApplications: 0,
  approvedStudents: 0,
  pendingEnrollments: 0,
  activeStudents: 0,
  totalSubjects: 0,
  assignedFaculty: 0,
  programsOffered: 0,
  eligibleReenrollment: 0,
  failingStudents: 0,
  failingSubjectRecords: 0,
  incompleteStudents: 0,
  pendingStudents: 0,
  noGradeStudents: 0,
  recentActivities: [],
};

function RegistrarDashboard() {
  const { user } = useAuth();
  const [stats, setStats] = useState<RegistrarDashboardStats>(initialStats);
  const [recentActivities, setRecentActivities] = useState<
    RegistrarDashboardStats["recentActivities"]
  >([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadStats = async () => {
    try {
      const data = await fetchRegistrarDashboardStats();
      setStats(data);
      setRecentActivities(data.recentActivities ?? []);
      setLoadError(null);
    } catch (error) {
      console.error("Failed to load registrar dashboard data.", error);
      setLoadError("Unable to refresh dashboard data. Please try again later.");
    }
  };

  useEffect(() => {
    loadStats();
    const interval = setInterval(loadStats, 30000);
    window.addEventListener("bwest:registrations-changed", loadStats);
    return () => {
      clearInterval(interval);
      window.removeEventListener("bwest:registrations-changed", loadStats);
    };
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Registrar Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Staff ID: <span className="font-mono text-foreground">{user?.userId || "—"}</span>
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            title: "Pending Applications",
            value: stats.pendingApplications,
            icon: Users,
            subtitle: "Awaiting review",
            to: "/dashboard/registrar/registrations",
          },
          {
            title: "Approved Students",
            value: stats.approvedStudents,
            icon: UserCheck,
            trend: { value: "Active", positive: true },
            to: "/dashboard/registrar/students",
          },
          {
            title: "Pending Enrollments",
            value: stats.pendingEnrollments,
            icon: ClipboardList,
            trend: { value: "Current term", positive: true },
            to: "/dashboard/registrar/enrollment",
          },
          {
            title: "Active Students",
            value: stats.activeStudents,
            icon: GraduationCap,
            to: "/dashboard/registrar/students",
          },
        ].map((stat, i) => (
          <motion.div
            key={stat.title}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1 }}
          >
            <Link
              to={stat.to}
              aria-label={`View ${stat.title}`}
              className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <StatCard {...stat} />
            </Link>
          </motion.div>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            title: "Total Subject Offerings",
            value: stats.totalSubjects,
            icon: BookOpen,
            to: "/dashboard/registrar/subjects",
          },
          {
            title: "Assigned Faculty",
            value: stats.assignedFaculty,
            icon: Users,
            to: "/dashboard/registrar/faculty",
          },
          {
            title: "Programs Offered",
            value: stats.programsOffered,
            icon: Building2,
            to: "/dashboard/registrar/curriculum",
          },
          {
            title: "Eligible for Re-enrollment",
            value: stats.eligibleReenrollment,
            icon: RefreshCw,
            to: "/dashboard/registrar/reenrollment",
          },
        ].map((stat, i) => (
          <motion.div
            key={stat.title}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1 + 0.4 }}
          >
            <Link
              to={stat.to}
              aria-label={`View ${stat.title}`}
              className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <StatCard {...stat} />
            </Link>
          </motion.div>
        ))}
      </div>

      <div className="rounded-xl border bg-card p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-heading text-sm font-semibold text-card-foreground">
              Academic Performance
            </h2>
            <p className="text-xs text-muted-foreground">Finalized and outstanding grade records</p>
          </div>
          <Link
            to="/dashboard/registrar/students"
            className="text-xs font-medium text-accent hover:underline"
          >
            View student performance
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            ["Students with failing grades", stats.failingStudents],
            ["Failed subject records", stats.failingSubjectRecords],
            ["Incomplete grades", stats.incompleteStudents],
            ["Pending grades", stats.pendingStudents],
            ["No grade recorded", stats.noGradeStudents],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg border bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="mt-1 text-2xl font-bold text-foreground">{value}</p>
            </div>
          ))}
        </div>
      </div>

      {loadError && (
        <p className="text-sm text-destructive" role="alert">
          {loadError}
        </p>
      )}

      <div className="rounded-xl border bg-card p-5 shadow-sm">
        <h2 className="font-heading text-sm font-semibold text-card-foreground">
          Recent Activities
        </h2>
        <div className="mt-4 space-y-3">
          {recentActivities.length === 0 ? (
            <p className="text-sm text-muted-foreground">No recent activities</p>
          ) : (
            recentActivities.map((a, i) => (
              <div
                key={i}
                className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3"
              >
                <span className="text-sm font-medium text-foreground">{a.message}</span>
                <span className="text-right text-xs text-muted-foreground">
                  {a.actor && <span className="block">By {a.actor}</span>}
                  {a.date && Number.isFinite(new Date(a.date).getTime())
                    ? new Date(a.date).toLocaleString()
                    : "Time unavailable"}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
