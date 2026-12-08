import {
  LayoutDashboard,
  GraduationCap,
  Users,
  BookOpen,
  ClipboardList,
  ClipboardCheck,
  BarChart3,
  Settings,
  LogOut,
  FileText,
  Calendar,
  History,
  Shield,
  UserCheck,
  Brain,
  Megaphone,
  UserPlus,
  RefreshCw,
  Building2,
  Printer,
  PieChart,
} from "lucide-react";
import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAuth, type UserRole } from "@/lib/auth-context";
import { fetchRegistrarApplicationCounts } from "@/lib/api";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";

interface NavItem {
  title: string;
  url: string;
  icon: React.ComponentType<{ className?: string }>;
}

const roleNavItems: Record<UserRole, NavItem[]> = {
  student: [
    { title: "Dashboard", url: "/dashboard/student", icon: LayoutDashboard },
    { title: "My Profile", url: "/dashboard/student/profile", icon: Settings },
    { title: "Enrollment", url: "/dashboard/student/enrollment", icon: ClipboardList },
    { title: "Certificate of Registration", url: "/dashboard/student/cor", icon: Printer },
    { title: "Request Forms", url: "/dashboard/student/requests", icon: FileText },
    { title: "Grades", url: "/dashboard/student/grades", icon: BookOpen },
    {
      title: "Faculty Evaluation",
      url: "/dashboard/student/faculty-evaluation",
      icon: ClipboardCheck,
    },
    { title: "Schedule", url: "/dashboard/student/schedule", icon: Calendar },
    { title: "Announcements", url: "/dashboard/announcements", icon: Megaphone },
  ],
  faculty: [
    { title: "Dashboard", url: "/dashboard/faculty", icon: LayoutDashboard },
    { title: "My Subjects", url: "/dashboard/faculty/subjects", icon: BookOpen },
    { title: "Teaching History", url: "/dashboard/faculty/teaching-history", icon: History },
    { title: "Class List", url: "/dashboard/faculty/classes", icon: Users },
    { title: "Attendance", url: "/dashboard/faculty/attendance", icon: UserCheck },
    { title: "Gradebook", url: "/dashboard/faculty/grades", icon: ClipboardList },
    { title: "Student Performance", url: "/dashboard/faculty/performance", icon: BarChart3 },
    { title: "My Evaluation Results", url: "/dashboard/faculty/evaluations", icon: ClipboardCheck },
    { title: "Announcements", url: "/dashboard/faculty/announcements", icon: Megaphone },
    { title: "Profile", url: "/dashboard/faculty/profile", icon: Settings },
  ],
  admin: [
    { title: "Dashboard", url: "/dashboard/admin", icon: LayoutDashboard },
    { title: "Users", url: "/dashboard/admin/users", icon: Users },
    { title: "Analytics", url: "/dashboard/admin/analytics", icon: BarChart3 },
    {
      title: "Faculty Evaluation",
      url: "/dashboard/admin/faculty-evaluations",
      icon: ClipboardCheck,
    },
    { title: "Security", url: "/dashboard/admin/security", icon: Shield },
    { title: "Settings", url: "/dashboard/admin/settings", icon: Settings },
    { title: "Announcements", url: "/dashboard/admin/announcements", icon: Megaphone },
  ],
  registrar: [
    { title: "Dashboard", url: "/dashboard/registrar", icon: LayoutDashboard },
    { title: "Student Applications", url: "/dashboard/registrar/registrations", icon: UserPlus },
    { title: "Student Registration", url: "/dashboard/registrar/students", icon: UserCheck },
    { title: "Enrollment", url: "/dashboard/registrar/enrollment", icon: ClipboardList },
    { title: "Student COR", url: "/dashboard/registrar/cor", icon: Printer },
    { title: "Student Requests", url: "/dashboard/registrar/requests", icon: FileText },
    { title: "Re-enrollment", url: "/dashboard/registrar/reenrollment", icon: RefreshCw },
    { title: "Programs & Curriculum", url: "/dashboard/registrar/curriculum", icon: Building2 },
    { title: "Subject Offerings", url: "/dashboard/registrar/subjects", icon: BookOpen },
    { title: "Faculty Assignment", url: "/dashboard/registrar/faculty", icon: Users },
    { title: "Academic Records", url: "/dashboard/registrar/records", icon: FileText },
    { title: "Reports", url: "/dashboard/registrar/reports", icon: PieChart },
    { title: "Analytics", url: "/dashboard/registrar/analytics", icon: BarChart3 },
    {
      title: "Evaluation Monitoring",
      url: "/dashboard/registrar/evaluations",
      icon: ClipboardCheck,
    },
    { title: "Announcements", url: "/dashboard/announcements", icon: Megaphone },
    { title: "Profile", url: "/dashboard/registrar/profile", icon: Settings },
  ],
};

const roleLabels: Record<UserRole, string> = {
  student: "Student Portal",
  faculty: "Faculty Portal",
  admin: "Administration",
  registrar: "Registrar Office",
};

export function AppSidebar() {
  const { user, logout } = useAuth();
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const location = useLocation();
  const [pendingApplications, setPendingApplications] = useState<number | null>(null);
  const [applicationCountError, setApplicationCountError] = useState(false);

  useEffect(() => {
    if (user?.role !== "registrar") {
      setPendingApplications(null);
      setApplicationCountError(false);
      return;
    }

    let active = true;
    const refreshPendingCount = () => {
      fetchRegistrarApplicationCounts()
        .then((counts) => {
          if (!active) return;
          setPendingApplications(counts.pending);
          setApplicationCountError(false);
        })
        .catch((error: unknown) => {
          if (!active) return;
          console.error("Could not refresh the pending application count.", error);
          setPendingApplications(null);
          setApplicationCountError(true);
        });
    };

    refreshPendingCount();
    window.addEventListener("focus", refreshPendingCount);
    window.addEventListener("storage", refreshPendingCount);
    window.addEventListener("bwest:registrations-changed", refreshPendingCount);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshPendingCount);
      window.removeEventListener("storage", refreshPendingCount);
      window.removeEventListener("bwest:registrations-changed", refreshPendingCount);
    };
  }, [user?.role, location.pathname]);

  if (!user) return null;

  const navItems = roleNavItems[user.role];

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="p-4">
        {!collapsed && (
          <div className="flex items-center gap-2">
            <img
              src="/piat-logo.png"
              alt="PIAT logo"
              className="h-8 w-8 rounded-md border border-sidebar-border/60 bg-white object-cover"
            />
            <div className="flex flex-col gap-0.5">
              <span className="font-heading text-sm font-bold tracking-wide text-sidebar-primary-foreground">
                PIAT
              </span>
              <span className="text-xs text-sidebar-foreground/60">{roleLabels[user.role]}</span>
            </div>
          </div>
        )}
        {collapsed && (
          <div className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-md bg-white">
            <img src="/piat-logo.png" alt="PIAT logo" className="h-full w-full object-cover" />
          </div>
        )}
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel className="text-sidebar-foreground/50">Navigation</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => {
                const active = location.pathname === item.url;
                const isApplicationsItem = item.url === "/dashboard/registrar/registrations";
                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      isActive={active}
                      className={
                        active
                          ? "border-l-4 border-white bg-sidebar-accent text-sidebar-primary-foreground"
                          : "border-l-4 border-transparent text-sidebar-foreground/80 hover:text-sidebar-primary-foreground"
                      }
                    >
                      <Link
                        to={item.url}
                        className={
                          isApplicationsItem
                            ? "relative text-sidebar-foreground/80 data-[active=true]:text-sidebar-primary-foreground"
                            : "text-sidebar-foreground/80 data-[active=true]:text-sidebar-primary-foreground"
                        }
                      >
                        <item.icon className="h-4 w-4" />
                        {!collapsed && <span>{item.title}</span>}
                        {isApplicationsItem && applicationCountError && (
                          <span
                            className={`rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-semibold text-destructive-foreground ${collapsed ? "absolute -right-1 -top-1" : "ml-auto"}`}
                            title="Pending application count is unavailable"
                            aria-label="Pending application count is unavailable"
                          >
                            !
                          </span>
                        )}
                        {isApplicationsItem &&
                          !applicationCountError &&
                          pendingApplications !== null &&
                          pendingApplications > 0 && (
                            <span
                              className={`rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-semibold text-destructive-foreground ${collapsed ? "absolute -right-1 -top-1" : "ml-auto"}`}
                              aria-label={`${pendingApplications} pending applications`}
                            >
                              {pendingApplications}
                            </span>
                          )}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="p-4">
        {!collapsed && (
          <div className="mb-3 flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-sidebar-accent text-xs font-bold text-sidebar-accent-foreground">
              {user.name
                .split(" ")
                .map((n) => n[0])
                .join("")}
            </div>
            <div className="flex flex-col">
              <span className="text-xs font-medium text-sidebar-foreground">{user.name}</span>
              <span className="text-[10px] text-sidebar-foreground/50">{user.email}</span>
            </div>
          </div>
        )}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={logout}>
              <LogOut className="h-4 w-4" />
              {!collapsed && <span>Sign Out</span>}
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
