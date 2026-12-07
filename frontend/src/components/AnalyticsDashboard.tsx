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

const COLORS = ["#7f1d35", "#a83b53", "#c56b7b", "#d9a1aa", "#6b7280"];
const CHART_HEIGHT = 260;
type ChartValue = {
  label: string;
  count?: number;
  average?: number | null;
  gradedRecords?: number;
};

function displayNumber(value: number | null | undefined, digits = 0): string {
  return value == null || !Number.isFinite(value) ? "N/A" : value.toFixed(digits);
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
  const chartData = data.filter((item) => item[valueKey] != null);
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4 shadow-sm">
      <h3 className="mb-3 text-sm font-semibold text-card-foreground">{title}</h3>
      {chartData.length === 0 ? (
        <EmptyChart message={emptyMessage} />
      ) : kind === "pie" ? (
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <PieChart>
            <Pie
              data={chartData}
              dataKey={valueKey}
              nameKey="label"
              innerRadius={55}
              outerRadius={90}
              label
            >
              {chartData.map((entry, index) => (
                <Cell key={`${entry.label}-${index}`} fill={COLORS[index % COLORS.length]} />
              ))}
            </Pie>
            <Legend />
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      ) : kind === "line" ? (
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 36 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis
              dataKey="label"
              angle={-30}
              textAnchor="end"
              interval="preserveStartEnd"
              height={55}
            />
            <YAxis allowDecimals={valueKey === "average"} />
            <Tooltip />
            <Line dataKey={valueKey} name={title} stroke={color} strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      ) : (
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 36 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="label" angle={-30} textAnchor="end" interval={0} height={65} />
            <YAxis allowDecimals={valueKey === "average"} />
            <Tooltip />
            <Bar dataKey={valueKey} name={title} fill={color} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </section>
  );
}

function Kpi({
  title,
  value,
  icon: Icon,
  suffix = "",
}: {
  title: string;
  value: string | number;
  icon: LucideIcon;
  suffix?: string;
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
    <details open className="group rounded-xl border bg-background p-4 sm:p-5">
      <summary className="mb-4 cursor-pointer list-none font-heading text-base font-semibold text-[#7f1d35] [&::-webkit-details-marker]:hidden">
        {title}
        {description && (
          <span className="mt-1 block text-xs font-normal text-muted-foreground">
            {description}
          </span>
        )}
      </summary>
      {children}
    </details>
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
  const setFilter = (key: keyof AnalyticsFilter, value: string) =>
    setFilters((previous) => {
      const next = { ...previous };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
  const clearFilters = () => setFilters({});

  return (
    <div className="space-y-5">
      <header>
        <h1 className="font-heading text-xl font-bold text-foreground">Analytics</h1>
        <p className="text-sm text-muted-foreground">
          {current
            ? `Reporting period: ${current.academicYear} · ${current.semester}`
            : "Institutional performance and trends"}
        </p>
      </header>

      <section className="rounded-xl border bg-card p-4 shadow-sm">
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
        <button
          className="mt-3 rounded-md border px-3 py-1.5 text-sm font-medium text-[#7f1d35] hover:bg-[#7f1d35]/5"
          onClick={clearFilters}
          type="button"
        >
          Clear filters
        </button>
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
      {data && (
        <>
          <MetricSection
            title="1. Institutional Overview"
            description="Current student status and selected-period enrollment totals."
          >
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi title="Registered students" value={data.overview.totalStudents} icon={Users} />
              <Kpi title="Active students" value={data.overview.activeStudents} icon={Users} />
              <Kpi title="Pending students" value={data.overview.pendingStudents} icon={Users} />
              <Kpi title="Inactive students" value={data.overview.inactiveStudents} icon={Users} />
              <Kpi
                title="Other student statuses"
                value={data.overview.otherStudentStatuses}
                icon={Users}
              />
              <Kpi
                title="Enrolled students (distinct)"
                value={data.overview.totalEnrolledStudents}
                icon={GraduationCap}
              />
              <Kpi
                title="Subject-enrollment records"
                value={data.overview.subjectEnrollmentRecords}
                icon={ClipboardList}
              />
              <Kpi title="Active faculty" value={data.overview.activeFaculty} icon={BookOpen} />
            </div>
          </MetricSection>

          <MetricSection title="2. Student Analytics">
            <div className="grid gap-4 xl:grid-cols-2">
              <ChartPanel title="Students by program" data={data.students.byProgram} />
              <ChartPanel title="Students by year level" data={data.students.byYearLevel} />
              <ChartPanel
                title="Student population distribution"
                data={data.students.populationDistribution}
                kind="pie"
              />
              <ChartPanel title="Students by section" data={data.students.bySection} />
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              {data.students.newVsReturning
                ? `New enrollment: ${data.students.newVsReturning.newStudents} · Returning enrollment: ${data.students.newVsReturning.returningStudents}`
                : "New vs. returning enrollment is available when one academic year and semester are selected."}
            </p>
          </MetricSection>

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
                title="Enrollment by academic year"
                data={data.enrollment.byAcademicYear}
                kind="line"
              />
              <ChartPanel
                title="Enrollment by academic period"
                data={data.enrollment.byAcademicPeriod}
              />
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              Offerings: {data.enrollment.offerings.full} full ·{" "}
              {data.enrollment.offerings.hasCapacity} with capacity remaining ·{" "}
              {data.enrollment.offerings.unknownCapacity} without capacity data. New/returning
              counts reflect first recorded enrollment term.
            </p>
          </MetricSection>

          <MetricSection
            title="4. Academic Performance"
            description={`Only submitted/finalized grades from valid enrollment records are included. Incomplete-grade status is N/A without an authoritative completion rule. Passing threshold: ${data.performance.passingThreshold}.`}
          >
            <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi
                title="Overall class average"
                value={displayNumber(data.performance.classAverage, 2)}
                icon={GraduationCap}
              />
              <Kpi
                title="Passing rate"
                value={displayNumber(data.performance.passingRate, 1)}
                icon={GraduationCap}
                suffix={data.performance.passingRate == null ? "" : "%"}
              />
              <Kpi
                title="Failing rate"
                value={displayNumber(data.performance.failingRate, 1)}
                icon={GraduationCap}
                suffix={data.performance.failingRate == null ? "" : "%"}
              />
              <Kpi
                title="Students with incomplete grades"
                value={displayNumber(data.performance.incompleteStudentCount)}
                icon={ClipboardList}
              />
              <Kpi
                title="Enrollments without valid grades"
                value={data.performance.ungradedEnrollmentCount}
                icon={ClipboardList}
              />
              <Kpi
                title="Prelim average"
                value={displayNumber(data.performance.prelimAverage, 2)}
                icon={BookOpen}
              />
              <Kpi
                title="Midterm average"
                value={displayNumber(data.performance.midtermAverage, 2)}
                icon={BookOpen}
              />
              <Kpi
                title="Final average"
                value={displayNumber(data.performance.finalAverage, 2)}
                icon={BookOpen}
              />
              <Kpi
                title="Valid graded records"
                value={data.performance.gradedRecords}
                icon={ClipboardList}
              />
            </div>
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
                      <li className="flex justify-between gap-3" key={`${student.name}-${index}`}>
                        <span>
                          {index + 1}. {student.name}
                        </span>
                        <strong>{student.average.toFixed(2)}</strong>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <EmptyChart message="No valid finalized or submitted grades are available." />
                )}
              </div>
              <div className="rounded-xl border p-4 text-sm">
                <h3 className="mb-2 font-semibold">Academic risk indicator</h3>
                <p className="text-muted-foreground">
                  Unavailable: no institution-configured at-risk criteria are stored in the current
                  data model.
                </p>
              </div>
            </div>
          </MetricSection>

          <MetricSection
            title="5. Attendance Analytics"
            description={`Attendance rate denominator: ${data.attendance.denominatorDefinition}`}
          >
            <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <Kpi
                title="Attendance rate"
                value={displayNumber(data.attendance.rate, 1)}
                icon={Users}
                suffix={data.attendance.rate == null ? "" : "%"}
              />
              <Kpi title="Present" value={data.attendance.present} icon={Users} />
              <Kpi title="Late" value={data.attendance.late} icon={Users} />
              <Kpi title="Absent" value={data.attendance.absent} icon={Users} />
              <Kpi title="Excused (excluded)" value={data.attendance.excused} icon={Users} />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <ChartPanel
                title="Attendance status counts"
                data={[
                  { label: "Present", count: data.attendance.present },
                  { label: "Late", count: data.attendance.late },
                  { label: "Absent", count: data.attendance.absent },
                  { label: "Excused", count: data.attendance.excused },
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
                title="Attendance by program"
                data={data.attendance.byProgram.map((item) => ({
                  label: item.label,
                  count: item.present + item.late + item.absent + item.excused,
                }))}
              />
              <ChartPanel
                title="Attendance by year level"
                data={data.attendance.byYearLevel.map((item) => ({
                  label: item.label,
                  count: item.present + item.late + item.absent + item.excused,
                }))}
              />
              <ChartPanel
                title="Attendance by subject"
                data={data.attendance.bySubject.map((item) => ({
                  label: item.label,
                  count: item.present + item.late + item.absent + item.excused,
                }))}
              />
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              Frequent-absence flags are unavailable because no configured threshold exists.
              Attendance counts are joined to valid enrolled/completed offering records.
            </p>
          </MetricSection>

          <MetricSection title="6. Faculty Analytics">
            <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi title="Active faculty" value={data.faculty.activeFaculty} icon={Users} />
              <Kpi
                title="Assigned subject offerings"
                value={data.faculty.assignedOfferings}
                icon={BookOpen}
              />
              <Kpi
                title="Average workload (units)"
                value={displayNumber(data.faculty.averageWorkloadUnits, 1)}
                icon={BookOpen}
              />
              <Kpi
                title="Unassigned offerings"
                value={data.faculty.unassignedOfferings}
                icon={ClipboardList}
              />
              <Kpi
                title="Evaluation average (1–5)"
                value={displayNumber(data.faculty.evaluationAverage, 2)}
                icon={GraduationCap}
              />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <ChartPanel title="Faculty by department" data={data.faculty.byDepartment} />
              <ChartPanel
                title="Teaching units by faculty"
                data={data.faculty.workload.map((item) => ({
                  label: item.name,
                  count: item.units,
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
                <h3 className="mb-2 font-semibold">Workload details</h3>
                {data.faculty.workload.length ? (
                  <div className="max-h-[260px] overflow-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b text-muted-foreground">
                          <th className="py-2">Faculty</th>
                          <th>Offerings</th>
                          <th>Units</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.faculty.workload.map((item) => (
                          <tr className="border-b last:border-0" key={item.name}>
                            <td className="py-2">{item.name}</td>
                            <td>{item.offerings}</td>
                            <td>{item.units}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyChart />
                )}
              </div>
            </div>
          </MetricSection>

          <MetricSection title="7. Registration and Applications">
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
              <Kpi
                title="Archived"
                value={
                  data.applications.archivedStatusAvailable
                    ? data.applications.byStatus.archived
                    : "N/A"
                }
                icon={ClipboardList}
              />
            </div>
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
              <div className="flex min-h-[260px] flex-col justify-center rounded-xl border p-4">
                <h3 className="text-sm font-semibold">Average processing time</h3>
                <p className="mt-2 text-3xl font-bold text-[#7f1d35]">
                  {data.applications.averageProcessingDays == null
                    ? "N/A"
                    : `${data.applications.averageProcessingDays.toFixed(1)} days`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Calculated only from records with valid submission and decision timestamps.
                </p>
              </div>
            </div>
          </MetricSection>
        </>
      )}
    </div>
  );
}
