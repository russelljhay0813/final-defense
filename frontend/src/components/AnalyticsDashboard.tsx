import { useEffect, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BookOpen, ClipboardList, GraduationCap, Users, type LucideIcon } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { fetchAnalytics, type AnalyticsDashboardData, type AnalyticsFilter } from "@/lib/api";

const COLORS = [
  "#7f1d35",
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#7c3aed",
  "#0891b2",
  "#64748b",
  "#db2777",
  "#65a30d",
  "#ea580c",
];
const STATUS_COLORS: Record<string, string> = {
  present: "#15803d",
  late: "#d97706",
  absent: "#dc2626",
  excused: "#2563eb",
  pending: "#d97706",
  approved: "#15803d",
  rejected: "#dc2626",
  archived: "#64748b",
  other: "#7c3aed",
};
const CHART_HEIGHT = 260;
type ChartValue = {
  label: string;
  count?: number;
  average?: number | null;
  gradedRecords?: number;
  color?: string;
};
const ANALYTICS_TABS = [
  "overview",
  "students",
  "enrollment",
  "academics",
  "attendance",
  "faculty",
  "applications",
] as const;
type AnalyticsTab = (typeof ANALYTICS_TABS)[number];
const TAB_LABELS: Record<AnalyticsTab, string> = {
  overview: "Overview",
  students: "Students",
  enrollment: "Enrollment",
  academics: "Academics",
  attendance: "Attendance",
  faculty: "Faculty",
  applications: "Applications",
};

function shortLabel(label: string, limit = 22): string {
  return label.length > limit ? `${label.slice(0, limit - 1)}…` : label;
}

function displayNumber(value: number | null | undefined, digits = 0): string {
  return value == null || !Number.isFinite(value) ? "N/A" : value.toFixed(digits);
}

function displayChange(value: number | null, percent: number | null): string {
  if (value === null) return "—";
  const signedValue = value > 0 ? `+${value}` : String(value);
  return `${signedValue} (${percent === null ? "N/A" : `${percent > 0 ? "+" : ""}${percent.toFixed(1)}%`})`;
}

function EmptyChart({ message = "No records for the selected filters." }: { message?: string }) {
  return (
    <div className="flex h-[260px] items-center justify-center rounded-lg bg-muted/40 px-4 text-center text-sm text-muted-foreground">
      {message}
    </div>
  );
}

function ChartPanel({
  title,
  data,
  valueKey = "count",
  kind = "bar",
  color = COLORS[0],
  emptyMessage,
}: {
  title: string;
  data: ChartValue[];
  valueKey?: "count" | "average";
  kind?: "bar" | "line" | "pie";
  color?: string;
  emptyMessage?: string;
}) {
  const [rank, setRank] = useState<"top" | "bottom">("top");
  const availableData = data.filter((item) => item[valueKey] != null);
  const orderedData =
    kind === "line"
      ? [...availableData].sort((left, right) =>
          left.label.localeCompare(right.label, undefined, { numeric: true }),
        )
      : [...availableData].sort((left, right) => {
          const difference = Number(left[valueKey]) - Number(right[valueKey]);
          return (
            (rank === "top" ? -difference : difference) || left.label.localeCompare(right.label)
          );
        });
  const chartData = kind === "line" ? orderedData : orderedData.slice(0, 10);
  const omittedCount = Math.max(0, orderedData.length - chartData.length);
  const hasPositivePieData = kind !== "pie" || chartData.some((item) => Number(item[valueKey]) > 0);
  const chartHeight = Math.max(CHART_HEIGHT, chartData.length * 30 + 72);
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-card-foreground">{title}</h3>
        {kind !== "line" && orderedData.length > 10 && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Categories
            <select
              aria-label={`${title} category ranking`}
              className="h-8 rounded-md border border-input bg-background px-2 text-foreground"
              onChange={(event) => setRank(event.target.value === "bottom" ? "bottom" : "top")}
              value={rank}
            >
              <option value="top">Top 10</option>
              <option value="bottom">Bottom 10</option>
            </select>
          </label>
        )}
      </div>
      {kind !== "line" && orderedData.length > 10 && (
        <p className="mb-2 text-xs text-muted-foreground" aria-live="polite">
          Showing {rank} 10 of {orderedData.length} categories; {omittedCount} omitted from this
          chart.
        </p>
      )}
      {chartData.length === 0 || !hasPositivePieData ? (
        <EmptyChart message={emptyMessage ?? "No records for the selected filters."} />
      ) : kind === "line" && chartData.length === 1 ? (
        <div className="flex h-[260px] flex-col items-center justify-center rounded-lg bg-muted/40 px-4 text-center">
          <p className="text-sm font-medium">{chartData[0].label}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {displayNumber(Number(chartData[0][valueKey]), valueKey === "average" ? 2 : 0)}
          </p>
          <p className="mt-3 text-xs text-muted-foreground">
            One observation is not enough to show a trend.
          </p>
        </div>
      ) : kind === "pie" ? (
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <PieChart>
            <Pie
              data={chartData}
              dataKey={valueKey}
              nameKey="label"
              innerRadius={55}
              outerRadius={90}
            >
              {chartData.map((entry, index) => (
                <Cell
                  key={`${entry.label}-${index}`}
                  fill={
                    entry.color ??
                    STATUS_COLORS[entry.label.toLowerCase()] ??
                    COLORS[index % COLORS.length]
                  }
                />
              ))}
            </Pie>
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Tooltip formatter={(value, name) => [value, name]} />
          </PieChart>
        </ResponsiveContainer>
      ) : kind === "line" ? (
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis
              dataKey="label"
              interval="preserveStartEnd"
              minTickGap={24}
              tick={{ fontSize: 12 }}
            />
            <YAxis
              allowDecimals={valueKey === "average"}
              domain={[0, valueKey === "average" ? 100 : "auto"]}
            />
            <Tooltip
              labelFormatter={(label) => String(label)}
              formatter={(value) => [
                displayNumber(Number(value), valueKey === "average" ? 2 : 0),
                title,
              ]}
            />
            <Line
              dataKey={valueKey}
              name={title}
              stroke={color}
              strokeWidth={2}
              dot
              activeDot={{ r: 5 }}
            />
          </LineChart>
        </ResponsiveContainer>
      ) : (
        <ResponsiveContainer width="100%" height={chartHeight}>
          <BarChart
            data={chartData}
            layout="vertical"
            margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
            barCategoryGap="22%"
          >
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis
              type="number"
              domain={[0, valueKey === "average" ? 100 : "auto"]}
              allowDecimals={valueKey === "average"}
            />
            <YAxis
              type="category"
              dataKey="label"
              width={140}
              interval={0}
              tick={{ fontSize: 12 }}
              tickFormatter={(label: string) => shortLabel(label)}
            />
            <Tooltip
              labelFormatter={(label) => String(label)}
              formatter={(value) => [
                displayNumber(Number(value), valueKey === "average" ? 2 : 0),
                title,
              ]}
            />
            <Bar dataKey={valueKey} name={title} fill={color} radius={[0, 4, 4, 0]}>
              {chartData.map((entry, index) => (
                <Cell key={`${entry.label}-${index}`} fill={entry.color ?? color} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
      {omittedCount > 0 && (
        <details className="mt-3 border-t pt-3">
          <summary className="cursor-pointer text-xs font-medium text-[#7f1d35]">
            View all {orderedData.length} categories
          </summary>
          <div className="mt-2 max-h-64 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th scope="col" className="py-2 pr-3">
                    Category
                  </th>
                  <th scope="col" className="py-2 text-right">
                    {valueKey === "average" ? "Average" : "Records"}
                  </th>
                </tr>
              </thead>
              <tbody>
                {orderedData.map((item) => (
                  <tr className="border-b last:border-0" key={item.label}>
                    <td className="py-2 pr-3">{item.label}</td>
                    <td className="py-2 text-right">
                      {displayNumber(Number(item[valueKey]), valueKey === "average" ? 2 : 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

function Kpi({
  title,
  value,
  icon: Icon,
  suffix = "",
  context,
}: {
  title: string;
  value: string | number;
  icon: LucideIcon;
  suffix?: string;
  context?: string;
}) {
  return (
    <div className="flex min-h-[92px] items-center gap-3 rounded-xl border bg-card p-4 shadow-sm">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#7f1d35]/10 text-[#7f1d35]">
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{title}</p>
        <p className="text-xl font-bold text-card-foreground">
          {value}
          {suffix}
        </p>
        {context && <p className="mt-1 text-xs text-muted-foreground">{context}</p>}
      </div>
    </div>
  );
}

function MetricSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-background p-4 sm:p-5">
      <h2 className="mb-1 font-heading text-base font-semibold text-[#7f1d35]">{title}</h2>
      {description && <p className="mb-4 text-xs text-muted-foreground">{description}</p>}
      {children}
    </section>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="block min-w-0 text-xs font-medium text-muted-foreground">
      {label}
      <select
        className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AnalyticsDashboard({ allowedRole }: { allowedRole: "admin" | "registrar" }) {
  const { user, isHydrated } = useAuth();
  const [filters, setFilters] = useState<AnalyticsFilter>({});
  const [data, setData] = useState<AnalyticsDashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AnalyticsTab>("overview");
  const allowed = user?.role === "admin" || user?.role === "registrar";

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchAnalytics(filters)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Unable to load analytics.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [allowed, filters]);

  useEffect(() => {
    const syncTabFromHash = () => {
      const selected = ANALYTICS_TABS.find((tab) => window.location.hash === `#analytics-${tab}`);
      if (selected) setActiveTab(selected);
    };
    syncTabFromHash();
    window.addEventListener("hashchange", syncTabFromHash);
    window.addEventListener("popstate", syncTabFromHash);
    return () => {
      window.removeEventListener("hashchange", syncTabFromHash);
      window.removeEventListener("popstate", syncTabFromHash);
    };
  }, []);

  if (!isHydrated)
    return <p className="text-sm text-muted-foreground">Loading analytics access…</p>;
  if (!allowed || (allowedRole === "admin" && user?.role !== "admin")) {
    return (
      <p className="text-sm text-muted-foreground" role="alert">
        You are not authorized to view these analytics.
      </p>
    );
  }

  const current = data?.filters;
  const years = data?.filterOptions.academicYears ?? [];
  const semesters = data?.filterOptions.semesters ?? [];
  const programs = data?.filterOptions.programs ?? [];
  const sections = data?.filterOptions.sections ?? [];
  const reportingPeriod = current
    ? `${current.academicYear} · ${current.semester}`
    : "Loading selected academic period";
  const setFilter = (key: keyof AnalyticsFilter, value: string) =>
    setFilters((previous) => {
      const next = { ...previous };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
  const clearFilters = () => setFilters({});
  const selectTab = (tab: AnalyticsTab) => {
    setActiveTab(tab);
    if (window.location.hash !== `#analytics-${tab}`) {
      window.history.pushState(null, "", `#analytics-${tab}`);
    }
  };
  const selectTabByKeyboard = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentTab: AnalyticsTab,
  ) => {
    const currentIndex = ANALYTICS_TABS.indexOf(currentTab);
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % ANALYTICS_TABS.length;
    else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + ANALYTICS_TABS.length) % ANALYTICS_TABS.length;
    } else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = ANALYTICS_TABS.length - 1;
    else return;
    event.preventDefault();
    const nextTab = ANALYTICS_TABS[nextIndex];
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-analytics-tab="${nextTab}"]`)
      ?.focus();
    selectTab(nextTab);
  };
  const filterControls = (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
      <FilterSelect
        label="Academic year"
        value={filters.academicYearId ?? current?.academicYearId ?? "all"}
        onChange={(value) =>
          setFilters((previous) => ({
            ...previous,
            academicYearId: value,
            semesterId: "all",
            sectionId: "all",
          }))
        }
        options={[
          { value: "all", label: "All academic years" },
          ...years.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
      <FilterSelect
        label="Semester"
        value={filters.semesterId ?? current?.semesterId ?? "all"}
        onChange={(value) => setFilter("semesterId", value)}
        options={[
          { value: "all", label: "All semesters" },
          ...semesters.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
      <FilterSelect
        label="Program"
        value={filters.programId ?? current?.programId ?? "all"}
        onChange={(value) =>
          setFilters((previous) => ({ ...previous, programId: value, sectionId: "all" }))
        }
        options={[
          { value: "all", label: "All programs" },
          ...programs.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
      <FilterSelect
        label="Year level"
        value={filters.yearLevel ?? current?.yearLevel ?? "all"}
        onChange={(value) =>
          setFilters((previous) => ({ ...previous, yearLevel: value, sectionId: "all" }))
        }
        options={[
          { value: "all", label: "All year levels" },
          ...(data?.filterOptions.yearLevels ?? []).map((value) => ({ value, label: value })),
        ]}
      />
      <FilterSelect
        label="Section"
        value={filters.sectionId ?? current?.sectionId ?? "all"}
        onChange={(value) => setFilter("sectionId", value)}
        options={[
          { value: "all", label: "All sections" },
          ...sections.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
      <label className="text-xs font-medium text-muted-foreground">
        From
        <input
          aria-label="Date range start"
          className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
          type="date"
          value={filters.startDate ?? current?.startDate ?? ""}
          onChange={(event) => setFilter("startDate", event.target.value)}
        />
      </label>
      <label className="text-xs font-medium text-muted-foreground">
        To
        <input
          aria-label="Date range end"
          className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
          type="date"
          value={filters.endDate ?? current?.endDate ?? ""}
          onChange={(event) => setFilter("endDate", event.target.value)}
        />
      </label>
    </div>
  );

  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-heading text-xl font-bold text-foreground">Analytics</h1>
        <p className="text-sm text-muted-foreground">Reporting period: {reportingPeriod}</p>
      </header>

      <section className="sticky top-0 z-30 rounded-xl border bg-background/95 p-3 shadow-sm backdrop-blur">
        <div className="hidden lg:block">{filterControls}</div>
        <details className="lg:hidden">
          <summary className="cursor-pointer list-none text-sm font-semibold text-[#7f1d35] [&::-webkit-details-marker]:hidden">
            Filters · {reportingPeriod}
          </summary>
          <div className="pt-3">{filterControls}</div>
        </details>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Clear filters restores the configured current academic period.
          </p>
          <button
            className="rounded-md border px-3 py-1.5 text-sm font-medium text-[#7f1d35] hover:bg-[#7f1d35]/5"
            onClick={clearFilters}
            type="button"
          >
            Clear filters
          </button>
        </div>
      </section>

      {error && (
        <p
          className="rounded-md border border-destructive/40 p-3 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}
      {loading && !data && (
        <p className="text-sm text-muted-foreground">Loading data-backed analytics…</p>
      )}
      {loading && data && (
        <p className="text-xs text-muted-foreground" role="status">
          Updating analytics for the selected filters…
        </p>
      )}
      {data && (
        <>
          <nav
            aria-label="Analytics sections"
            className="flex gap-1 overflow-x-auto rounded-xl border bg-card p-1 shadow-sm"
            role="tablist"
          >
            {ANALYTICS_TABS.map((tab) => (
              <button
                aria-controls={`analytics-panel-${tab}`}
                aria-selected={activeTab === tab}
                className={`shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f1d35] ${
                  activeTab === tab
                    ? "bg-[#7f1d35] text-white"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
                data-analytics-tab={tab}
                id={`analytics-tab-${tab}`}
                key={tab}
                onClick={() => selectTab(tab)}
                onKeyDown={(event) => selectTabByKeyboard(event, tab)}
                role="tab"
                tabIndex={activeTab === tab ? 0 : -1}
                type="button"
              >
                {TAB_LABELS[tab]}
              </button>
            ))}
          </nav>

          <div
            aria-labelledby={`analytics-tab-${activeTab}`}
            className="space-y-4"
            id={`analytics-panel-${activeTab}`}
            role="tabpanel"
            tabIndex={0}
          >
            {activeTab === "overview" && (
              <>
                <MetricSection
                  title="Student population"
                  description="Current account status; other counts reflect the selected academic period."
                >
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Kpi
                      title="Registered students"
                      value={data.overview.totalStudents}
                      icon={Users}
                    />
                    <Kpi
                      title="Active students"
                      value={data.overview.activeStudents}
                      icon={Users}
                    />
                    <Kpi
                      title="Pending students"
                      value={data.overview.pendingStudents}
                      icon={Users}
                    />
                    <Kpi
                      title="Inactive students"
                      value={data.overview.inactiveStudents}
                      icon={Users}
                    />
                  </div>
                </MetricSection>
                <MetricSection
                  title="Enrollment"
                  description="Distinct people are separate from subject-enrollment records."
                >
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Kpi
                      title="Distinct enrolled students"
                      value={data.enrollment.distinctStudents}
                      icon={GraduationCap}
                    />
                    <Kpi
                      title="Subject-enrollment records"
                      value={data.enrollment.subjectEnrollmentRecords}
                      icon={ClipboardList}
                    />
                    <Kpi
                      title="Available subject offerings"
                      value={data.enrollment.offerings.total}
                      icon={BookOpen}
                    />
                    <Kpi
                      title="Known available seats"
                      value={data.enrollment.offerings.availableSeats}
                      icon={Users}
                    />
                  </div>
                </MetricSection>
                <MetricSection
                  title="Academic performance"
                  description={`Finalized grades only; passing threshold ${data.performance.passingThreshold}.`}
                >
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Kpi
                      title="Valid finalized graded records"
                      value={data.performance.gradedRecords}
                      icon={ClipboardList}
                    />
                    {data.performance.classAverage !== null && (
                      <Kpi
                        title="Overall class average"
                        value={displayNumber(data.performance.classAverage, 2)}
                        icon={GraduationCap}
                      />
                    )}
                    {data.performance.passingRate !== null && (
                      <Kpi
                        title="Passing Rate Among Graded Records"
                        value={displayNumber(data.performance.passingRate, 1)}
                        icon={GraduationCap}
                        suffix="%"
                        context={`${data.performance.passingRecords} of ${data.performance.gradedRecords} graded records`}
                      />
                    )}
                  </div>
                </MetricSection>
                <MetricSection
                  title="Attendance"
                  description={data.attendance.denominatorDefinition}
                >
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {data.attendance.rate !== null && (
                      <Kpi
                        title="Attendance rate"
                        value={displayNumber(data.attendance.rate, 1)}
                        icon={Users}
                        suffix="%"
                        context={`${data.attendance.denominator} countable records`}
                      />
                    )}
                    <Kpi title="Present" value={data.attendance.present} icon={Users} />
                    <Kpi title="Late" value={data.attendance.late} icon={Users} />
                    <Kpi title="Absent" value={data.attendance.absent} icon={Users} />
                  </div>
                  {data.attendance.rate === null && (
                    <p className="mt-2 text-sm text-muted-foreground">
                      Not enough countable attendance records to calculate a rate.
                    </p>
                  )}
                </MetricSection>
                <MetricSection title="Institutional activity">
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Kpi
                      title="Active faculty"
                      value={data.overview.activeFaculty}
                      icon={BookOpen}
                    />
                    <Kpi
                      title="Student applications"
                      value={data.applications.total}
                      icon={ClipboardList}
                    />
                  </div>
                </MetricSection>
                <MetricSection
                  title="Three-year enrollment comparison"
                  description={data.annualComparison.scope}
                >
                  {data.annualComparison.byAcademicYear.length > 1 ? (
                    <div className="grid gap-4 xl:grid-cols-2">
                      <ChartPanel
                        title="Distinct enrolled students by full academic year"
                        data={data.annualComparison.byAcademicYear.map((item) => ({
                          label: item.label,
                          count: item.distinctStudents,
                        }))}
                        kind="line"
                      />
                      <div className="min-w-0 overflow-x-auto rounded-xl border bg-card p-4 shadow-sm">
                        <table className="w-full min-w-[560px] text-left text-sm">
                          <caption className="mb-3 text-left text-sm font-semibold">
                            Annual enrollment and year-over-year change
                          </caption>
                          <thead>
                            <tr className="border-b text-xs text-muted-foreground">
                              <th className="py-2 pr-3" scope="col">
                                Academic year
                              </th>
                              <th className="py-2 pr-3 text-right" scope="col">
                                Distinct students
                              </th>
                              <th className="py-2 text-right" scope="col">
                                Change from prior year
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {data.annualComparison.byAcademicYear.map((item) => (
                              <tr className="border-b last:border-0" key={item.label}>
                                <th className="py-2 pr-3 font-medium" scope="row">
                                  {item.label}
                                </th>
                                <td className="py-2 pr-3 text-right">{item.distinctStudents}</td>
                                <td className="py-2 text-right">
                                  {displayChange(item.studentChange, item.studentChangePercent)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                      Not enough academic years with enrollment data to compare yet.
                    </p>
                  )}
                </MetricSection>
              </>
            )}

            {activeTab === "students" && (
              <MetricSection
                title="Student analytics"
                description="Program, year-level, and section distributions are based on selected-period active enrollments."
              >
                <div className="grid gap-4 xl:grid-cols-2">
                  <ChartPanel title="Enrolled students by program" data={data.students.byProgram} />
                  <ChartPanel
                    title="Enrolled students by year level"
                    data={data.students.byYearLevel}
                  />
                  <ChartPanel
                    title="Current student population distribution"
                    data={data.students.populationDistribution.map((item) => ({
                      ...item,
                      color: STATUS_COLORS[item.label.toLowerCase()],
                    }))}
                    kind="pie"
                  />
                  <ChartPanel title="Enrolled students by section" data={data.students.bySection} />
                  {data.students.newVsReturning ? (
                    <ChartPanel
                      title="New versus returning enrollment"
                      data={[
                        {
                          label: "New students",
                          count: data.students.newVsReturning.newStudents,
                          color: "#2563eb",
                        },
                        {
                          label: "Returning students",
                          count: data.students.newVsReturning.returningStudents,
                          color: "#7c3aed",
                        },
                      ]}
                      kind="pie"
                    />
                  ) : (
                    <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                      New-versus-returning counts require one academic year and semester.
                    </p>
                  )}
                </div>
              </MetricSection>
            )}

            {activeTab === "enrollment" && (
              <MetricSection title="3. Enrollment Analytics">
                <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Kpi
                    title="Distinct enrolled students"
                    value={data.enrollment.distinctStudents}
                    icon={GraduationCap}
                  />
                  <Kpi
                    title="Subject-enrollment records"
                    value={data.enrollment.subjectEnrollmentRecords}
                    icon={ClipboardList}
                  />
                  <Kpi
                    title="Active offerings"
                    value={data.enrollment.offerings.total}
                    icon={BookOpen}
                  />
                  <Kpi
                    title="Known available seats"
                    value={data.enrollment.offerings.availableSeats}
                    icon={Users}
                  />
                </div>
                <div className="grid gap-4 xl:grid-cols-2">
                  <ChartPanel title="Enrollment by program" data={data.enrollment.byProgram} />
                  <ChartPanel title="Enrollment by year level" data={data.enrollment.byYearLevel} />
                  <ChartPanel title="Enrollment by section" data={data.enrollment.bySection} />
                  <ChartPanel
                    title="Subject-enrollment records by full academic year"
                    data={data.annualComparison.byAcademicYear.map((item) => ({
                      label: item.label,
                      count: item.subjectEnrollmentRecords,
                    }))}
                    kind="line"
                  />
                  <ChartPanel
                    title="Enrollment by academic year"
                    data={data.enrollment.byAcademicYear}
                    kind="line"
                  />
                  <ChartPanel
                    title="Enrollment by academic period"
                    data={data.enrollment.byAcademicPeriod}
                  />
                  <ChartPanel
                    title="Offering capacity status"
                    data={[
                      {
                        label: "Full offerings",
                        count: data.enrollment.offerings.full,
                        color: "#dc2626",
                      },
                      {
                        label: "Capacity remaining",
                        count: data.enrollment.offerings.hasCapacity,
                        color: "#16a34a",
                      },
                      {
                        label: "Capacity unknown",
                        count: data.enrollment.offerings.unknownCapacity,
                        color: "#64748b",
                      },
                    ]}
                    kind="pie"
                  />
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  Offerings: {data.enrollment.offerings.full} full ·{" "}
                  {data.enrollment.offerings.hasCapacity} with capacity remaining ·{" "}
                  {data.enrollment.offerings.unknownCapacity} without capacity data. New/returning
                  counts reflect first recorded enrollment term.
                </p>
              </MetricSection>
            )}

            {activeTab === "academics" && (
              <MetricSection
                title="4. Academic Performance"
                description={`Only valid finalized grades from enrolled or completed offering records are included. Passing threshold: ${data.performance.passingThreshold}. Class averages, grade distributions, and passing rates use the same graded student/offering population.`}
              >
                <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Kpi
                    title="Valid finalized graded records"
                    value={data.performance.gradedRecords}
                    icon={ClipboardList}
                  />
                  <Kpi
                    title="Students with finalized grades"
                    value={data.performance.finalizedStudents}
                    icon={GraduationCap}
                  />
                  {data.performance.classAverage !== null && (
                    <Kpi
                      title="Overall class average"
                      value={displayNumber(data.performance.classAverage, 2)}
                      icon={GraduationCap}
                    />
                  )}
                  {data.performance.passingRate !== null && (
                    <Kpi
                      title="Passing Rate Among Graded Records"
                      value={displayNumber(data.performance.passingRate, 1)}
                      icon={GraduationCap}
                      suffix="%"
                      context={`${data.performance.passingRecords} of ${data.performance.gradedRecords} graded records`}
                    />
                  )}
                  {data.performance.failingRate !== null && (
                    <Kpi
                      title="Failing rate among graded records"
                      value={displayNumber(data.performance.failingRate, 1)}
                      icon={GraduationCap}
                      suffix="%"
                      context={`${data.performance.failingRecords} of ${data.performance.gradedRecords} graded records`}
                    />
                  )}
                  <Kpi
                    title="Passing students (by average)"
                    value={data.performance.passingStudents}
                    icon={GraduationCap}
                  />
                  <Kpi
                    title="Failing students (by average)"
                    value={data.performance.failingStudents}
                    icon={GraduationCap}
                  />
                  <Kpi
                    title="Enrollments without finalized valid grades"
                    value={data.performance.ungradedEnrollmentCount}
                    icon={ClipboardList}
                  />
                  {data.performance.prelimAverage !== null && (
                    <Kpi
                      title="Prelim average"
                      value={displayNumber(data.performance.prelimAverage, 2)}
                      icon={BookOpen}
                    />
                  )}
                  {data.performance.midtermAverage !== null && (
                    <Kpi
                      title="Midterm average"
                      value={displayNumber(data.performance.midtermAverage, 2)}
                      icon={BookOpen}
                    />
                  )}
                  {data.performance.finalAverage !== null && (
                    <Kpi
                      title="Final average"
                      value={displayNumber(data.performance.finalAverage, 2)}
                      icon={BookOpen}
                    />
                  )}
                </div>
                {data.performance.gradedRecords === 0 && (
                  <p className="mb-4 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                    Not enough finalized grade data yet. Missing grades are not counted as zero.
                  </p>
                )}
                <div className="grid gap-4 xl:grid-cols-2">
                  <ChartPanel
                    title="Grade distribution"
                    data={data.performance.gradeDistribution}
                    kind="pie"
                  />
                  <ChartPanel
                    title="Average grade by program"
                    data={data.performance.byProgram}
                    valueKey="average"
                    color={COLORS[1]}
                  />
                </div>
                <div className="mt-4 grid gap-4 xl:grid-cols-2">
                  <div className="rounded-xl border p-4">
                    <h3 className="mb-2 text-sm font-semibold">Top-performing students</h3>
                    {data.performance.topStudents.length ? (
                      <ol className="space-y-2 text-sm">
                        {data.performance.topStudents.map((student, index) => (
                          <li
                            className="flex justify-between gap-3"
                            key={`${student.name}-${index}`}
                          >
                            <span>
                              {index + 1}. {student.name}
                            </span>
                            <strong>{student.average.toFixed(2)}</strong>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Not enough finalized grade data yet.
                      </p>
                    )}
                  </div>
                  <div className="rounded-xl border p-4 text-sm">
                    <h3 className="mb-2 font-semibold">Academic risk indicator</h3>
                    <p className="text-muted-foreground">
                      Not enough data yet: the system has no institution-configured at-risk
                      criteria.
                    </p>
                    {data.performance.incompleteStudentCount === null && (
                      <p className="mt-2 text-muted-foreground">
                        Incomplete-grade status is unavailable because no authoritative completion
                        rule is configured.
                      </p>
                    )}
                  </div>
                </div>
              </MetricSection>
            )}

            {activeTab === "attendance" && (
              <MetricSection
                title="Attendance Analytics"
                description={`Rate = (Present + Late) / (Present + Late + Absent) × 100. ${data.attendance.denominatorDefinition}`}
              >
                <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  {data.attendance.rate !== null && (
                    <Kpi
                      title="Overall attendance rate"
                      value={displayNumber(data.attendance.rate, 1)}
                      icon={Users}
                      suffix="%"
                      context={`${data.attendance.denominator} countable records`}
                    />
                  )}
                  <Kpi title="Present" value={data.attendance.present} icon={Users} />
                  <Kpi title="Late" value={data.attendance.late} icon={Users} />
                  <Kpi title="Absent" value={data.attendance.absent} icon={Users} />
                  <Kpi
                    title="Excused (excluded from rate)"
                    value={data.attendance.excused}
                    icon={Users}
                  />
                </div>
                {data.attendance.denominator === 0 && (
                  <p className="mb-4 text-sm text-muted-foreground">
                    No countable attendance records; the rate is unavailable.
                  </p>
                )}
                <div className="grid gap-4 xl:grid-cols-2">
                  <ChartPanel
                    title="Attendance status counts"
                    data={[
                      {
                        label: "Present",
                        count: data.attendance.present,
                        color: STATUS_COLORS.present,
                      },
                      { label: "Late", count: data.attendance.late, color: STATUS_COLORS.late },
                      {
                        label: "Absent",
                        count: data.attendance.absent,
                        color: STATUS_COLORS.absent,
                      },
                      {
                        label: "Excused",
                        count: data.attendance.excused,
                        color: STATUS_COLORS.excused,
                      },
                    ]}
                    kind="pie"
                  />
                  <ChartPanel
                    title="Weekly attendance records"
                    data={data.attendance.weeklyTrend}
                    kind="line"
                  />
                  <ChartPanel
                    title="Monthly attendance records"
                    data={data.attendance.monthlyTrend}
                    kind="line"
                  />
                  <ChartPanel
                    title="Attendance records by program"
                    data={data.attendance.byProgram.map((item) => ({
                      label: item.label,
                      count: item.present + item.late + item.absent + item.excused,
                    }))}
                  />
                  <ChartPanel
                    title="Attendance records by year level"
                    data={data.attendance.byYearLevel.map((item) => ({
                      label: item.label,
                      count: item.present + item.late + item.absent + item.excused,
                    }))}
                  />
                  <ChartPanel
                    title="Attendance records by subject"
                    data={data.attendance.bySubject.map((item) => ({
                      label: item.label,
                      count: item.present + item.late + item.absent + item.excused,
                    }))}
                  />
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  Excused records are included in counts but excluded from the rate denominator.
                  Frequent-absence flags require a configured threshold.
                </p>
              </MetricSection>
            )}

            {activeTab === "faculty" && (
              <MetricSection
                title="Faculty Analytics"
                description="Workload includes distinct active subject offerings assigned to active faculty in the selected academic period."
              >
                <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Kpi title="Active faculty" value={data.faculty.activeFaculty} icon={Users} />
                  <Kpi
                    title="Assigned subject offerings"
                    value={data.faculty.assignedOfferings}
                    icon={BookOpen}
                  />
                  {data.faculty.averageWorkloadUnits !== null && (
                    <Kpi
                      title="Average teaching units per active faculty"
                      value={displayNumber(data.faculty.averageWorkloadUnits, 1)}
                      icon={BookOpen}
                    />
                  )}
                  <Kpi
                    title="Unassigned offerings"
                    value={data.faculty.unassignedOfferings}
                    icon={ClipboardList}
                  />
                  {data.faculty.evaluationAverage !== null && (
                    <Kpi
                      title="Faculty evaluation average (1–5)"
                      value={displayNumber(data.faculty.evaluationAverage, 2)}
                      icon={GraduationCap}
                    />
                  )}
                </div>
                <div className="grid gap-4 xl:grid-cols-2">
                  <ChartPanel title="Faculty by department" data={data.faculty.byDepartment} />
                  <ChartPanel
                    title="Teaching units by faculty"
                    data={data.faculty.workload.map((item) => ({
                      label: item.name,
                      count: item.units,
                      color: item.units > 60 ? "#dc2626" : COLORS[0],
                    }))}
                  />
                  <ChartPanel
                    title="Assigned offerings by faculty"
                    data={data.faculty.workload.map((item) => ({
                      label: item.name,
                      count: item.offerings,
                    }))}
                  />
                  <div className="rounded-xl border p-4 text-sm">
                    <h3 className="font-semibold">Workload definition and review</h3>
                    <p className="mt-2 text-muted-foreground">
                      Teaching units sum each distinct active assigned offering&apos;s subject
                      units. Offering counts are reported separately.
                    </p>
                    <p className="mt-2 text-muted-foreground">
                      Values above 60 units are flagged for investigation only; 60 is not an
                      institutional maximum.
                    </p>
                    {data.faculty.workload.some((item) => item.units > 60) ? (
                      <ul className="mt-2 list-inside list-disc">
                        {data.faculty.workload
                          .filter((item) => item.units > 60)
                          .map((item) => (
                            <li key={item.name}>
                              {item.name}: {item.units} units — review
                            </li>
                          ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-muted-foreground">
                        No workload values above 60 units in this period.
                      </p>
                    )}
                    <a
                      className="mt-3 inline-block font-medium text-[#7f1d35] underline underline-offset-2"
                      href="/dashboard/registrar/reports"
                    >
                      Open Faculty Load Report
                    </a>
                  </div>
                </div>
              </MetricSection>
            )}

            {activeTab === "applications" && (
              <MetricSection title="Registration and applications">
                <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <Kpi
                    title="Total applications"
                    value={data.applications.total}
                    icon={ClipboardList}
                  />
                  <Kpi
                    title="Pending"
                    value={data.applications.byStatus.pending}
                    icon={ClipboardList}
                  />
                  <Kpi
                    title="Approved"
                    value={data.applications.byStatus.approved}
                    icon={ClipboardList}
                  />
                  <Kpi
                    title="Rejected"
                    value={data.applications.byStatus.rejected}
                    icon={ClipboardList}
                  />
                  {data.applications.archivedStatusAvailable && (
                    <Kpi
                      title="Archived"
                      value={data.applications.byStatus.archived}
                      icon={ClipboardList}
                    />
                  )}
                </div>
                {data.applications.total === 0 ? (
                  <EmptyChart message="No applications found for the selected period." />
                ) : (
                  <>
                    <div className="grid gap-4 xl:grid-cols-2">
                      <ChartPanel
                        title="Application status distribution"
                        data={data.applications.statusDistribution}
                        kind="pie"
                      />
                      <ChartPanel
                        title="Applications by month"
                        data={data.applications.monthlySubmissions}
                        kind="line"
                      />
                      <ChartPanel
                        title="Application decisions by month"
                        data={data.applications.monthlyDecisions}
                        kind="line"
                      />
                      <ChartPanel
                        title="Application approvals by month"
                        data={data.applications.monthlyApprovals}
                        kind="line"
                        color={COLORS[1]}
                      />
                      {data.applications.averageProcessingDays !== null && (
                        <div className="rounded-xl border p-4">
                          <h3 className="text-sm font-semibold">Average processing time</h3>
                          <p className="mt-2 text-3xl font-bold text-[#7f1d35]">
                            {data.applications.averageProcessingDays.toFixed(1)} days
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Uses records with valid submission and decision timestamps.
                          </p>
                        </div>
                      )}
                    </div>
                    {data.applications.averageProcessingDays === null && (
                      <p className="mt-3 text-sm text-muted-foreground">
                        Not enough reliable submission and decision timestamps to calculate
                        processing time.
                      </p>
                    )}
                  </>
                )}
              </MetricSection>
            )}
          </div>
        </>
      )}
    </div>
  );
}
