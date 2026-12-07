import { SidebarTrigger } from "@/components/ui/sidebar";
import { useAuth } from "@/lib/auth-context";
import { NotificationsPopover } from "@/components/NotificationsPopover";

export function DashboardHeader() {
  const { user } = useAuth();
  const displayName = user?.name?.trim() || "Faculty Member";
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "F";

  return (
    <header className="flex min-h-14 items-center justify-between border-b bg-card px-3 sm:px-4">
      <div className="flex items-center gap-3">
        <SidebarTrigger />
        <div className="hidden sm:block">
          <span className="text-xs text-muted-foreground">Welcome back</span>
          <p className="text-sm font-medium leading-tight text-foreground">{displayName}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 sm:gap-3">
        <div className="hidden items-center gap-2 md:flex">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
            {initials}
          </div>
          <span className="max-w-40 truncate text-sm font-medium text-foreground">
            {displayName}
          </span>
        </div>
        <NotificationsPopover userId={user?.id} />
      </div>
    </header>
  );
}
