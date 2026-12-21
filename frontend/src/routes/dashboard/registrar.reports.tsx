import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { FileText, Users, BookOpen, GraduationCap, Download, Loader2 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { RegistrarBreadcrumb } from "@/components/RegistrarBreadcrumb";
import { useAuth } from "@/lib/auth-context";
import { useNavigate } from "@tanstack/react-router";
import {
  fetchAcademicMetadata,
  fetchReportEnrollment,
  fetchReportFacultyLoad,
  fetchReportStudents,
  fetchReportCurriculum,
  type AcademicMetadata,
  type EnrollmentReport,
  type EnrollmentReportFilters,
  type EnrollmentReportStatus,
  type FacultyLoadReportEntry,
  type StudentReportEntry,
  type CurriculumReportEntry,
} from "@/lib/api";

type ReportType = "enrollment" | "faculty" | "students" | "curriculum";

function enrollmentStudentLabel(status: EnrollmentReportStatus | undefined): string {
  if (status === "dropped") return "Students with Dropped Enrollments";
  if (status === "completed") return "Students with Completed Enrollments";
  if (status === "all") return "Students with Valid Enrollments";
  return "Enrolled Students";
}

export const Route = createFileRoute("/dashboard/registrar/reports")({
  component: RegistrarReports,
});

function RegistrarReports() {
  const { user, isHydrated } = useAuth();
  const navigate = useNavigate();
  const [reportType, setReportType] = useState<ReportType>("enrollment");
  const [enrollmentData, setEnrollmentData] = useState<EnrollmentReport | null>(null);
  const [academicMetadata, setAcademicMetadata] = useState<AcademicMetadata | null>(null);
  const [enrollmentFilters, setEnrollmentFilters] = useState<EnrollmentReportFilters>({
    status: "enrolled",
  });
  const [metadataReady, setMetadataReady] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [facultyFilters, setFacultyFilters] = useState<{
    academicYearId?: string;
    semesterId?: string;
  }>({});
  const [facultyData, setFacultyData] = useState<FacultyLoadReportEntry[]>([]);
  const [studentsData, setStudentsData] = useState<StudentReportEntry[]>([]);
  const [curriculumData, setCurriculumData] = useState<CurriculumReportEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [metadataRetryKey, setMetadataRetryKey] = useState(0);
  const [reportRetryKey, setReportRetryKey] = useState(0);

  const canViewReports = user?.role === "admin" || user?.role === "registrar";

  useEffect(() => {
    if (isHydrated && !canViewReports) {
      const destination =
        user?.role === "admin"
          ? "/dashboard/admin"
          : user?.role === "faculty"
            ? "/dashboard/faculty"
            : user?.role === "registrar"
              ? "/dashboard/registrar"
              : "/dashboard/student";
      navigate({ to: destination });
    }
  }, [canViewReports, isHydrated, navigate, user?.role]);

  useEffect(() => {
    if (!canViewReports) return;
    let cancelled = false;
    setMetadataReady(false);
    setMetadataError(null);
    fetchAcademicMetadata()
      .then((metadata) => {
        if (cancelled) return;
        setAcademicMetadata(metadata);
        const currentContext = metadata.currentContext;
        if (currentContext) {
          setEnrollmentFilters((current) => ({
            ...current,
            academicYearId: currentContext.academicYearId,
            semesterId: currentContext.semesterId,
          }));
        }
        setFacultyFilters((current) => ({
          academicYearId: current.academicYearId ?? currentContext?.academicYearId ?? "all",
          semesterId: current.semesterId ?? currentContext?.semesterId ?? "all",
        }));
      })
      .catch((error: unknown) => {
        console.error("Failed to load report filters.", error);
        if (!cancelled) {
          setMetadataError("Failed to load report filters. Please try again later.");
        }
      })
      .finally(() => {
        if (!cancelled) setMetadataReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [canViewReports, metadataRetryKey]);

  useEffect(() => {
    if (!canViewReports || !metadataReady || reportType !== "enrollment") return;
    let cancelled = false;
    setLoading(true);
    setReportError(null);
    fetchReportEnrollment(enrollmentFilters)
      .then((data) => {
        if (!cancelled) setEnrollmentData(data);
      })
      .catch((error: unknown) => {
        console.error("Failed to load enrollment report.", error);
        if (!cancelled) {
          setReportError("Failed to load report. Please try again later.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canViewReports, metadataReady, reportType, enrollmentFilters, reportRetryKey]);

  useEffect(() => {
    if (!canViewReports || !metadataReady || reportType === "enrollment") return;
    let cancelled = false;
    setLoading(true);
    setReportError(null);
    const loadReport = async () => {
      if (reportType === "faculty") {
        const data = await fetchReportFacultyLoad(facultyFilters);
        if (!cancelled) setFacultyData(data);
      } else if (reportType === "students") {
        const data = await fetchReportStudents();
        if (!cancelled) setStudentsData(data);
      } else if (reportType === "curriculum") {
        const data = await fetchReportCurriculum();
        if (!cancelled) setCurriculumData(data);
      }
    };
    loadReport()
      .catch((error: unknown) => {
        console.error(`Failed to load ${reportType} report.`, error);
        if (!cancelled) {
          setReportError("Failed to load report. Please try again later.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canViewReports, metadataReady, reportType, facultyFilters, reportRetryKey]);

  if (!isHydrated || !canViewReports) return null;

  const filteredSemesters =
    enrollmentFilters.academicYearId && enrollmentFilters.academicYearId !== "all"
      ? (academicMetadata?.semesters.filter(
          (semester) => semester.academicYearId === enrollmentFilters.academicYearId,
        ) ?? [])
      : (academicMetadata?.semesters ?? []);

  const handleAcademicYearChange = (academicYearId: string) => {
    setEnrollmentFilters((current) => {
      if (!academicYearId) {
        return {
          ...current,
          academicYearId: academicMetadata?.currentContext?.academicYearId ?? "",
          semesterId: academicMetadata?.currentContext?.semesterId ?? "",
        };
      }
      let semesterId = current.semesterId;
      if (academicYearId === "all") {
        semesterId = "all";
      } else if (semesterId && semesterId !== "all") {
        const selectedSemester = academicMetadata?.semesters.find(
          (semester) => semester.id === semesterId,
        );
        if (selectedSemester && selectedSemester.academicYearId !== academicYearId) {
          semesterId = "all";
        }
      }
      return { ...current, academicYearId, semesterId };
    });
  };

  const handleFacultyAcademicYearChange = (academicYearId: string) => {
    setFacultyFilters((current) => {
      if (academicYearId === "all") {
        return { academicYearId, semesterId: current.semesterId };
      }
      const selectedSemester = academicMetadata?.semesters.find(
        (semester) => semester.id === current.semesterId,
      );
      return {
        academicYearId,
        semesterId:
          selectedSemester && selectedSemester.academicYearId !== academicYearId
            ? "all"
            : current.semesterId,
      };
    });
  };

  const handleRetry = () => {
    setReportError(null);
    setReportRetryKey((current) => current + 1);
  };

  const handleExport = () => {
    const csvEscape = (value: unknown): string => {
      const text = value == null ? "" : String(value);
      if (text.includes(",") || text.includes('"') || text.includes("\n") || text.includes("\r")) {
        return `"${text.replace(/"/g, '""')}"`;
      }
      return text;
    };

    let csv = "";
    if (reportType === "enrollment" && enrollmentData) {
      csv = "Program,Count\n";
      Object.entries(enrollmentData.byProgram || {}).forEach(
        ([k, v]) => (csv += `${csvEscape(k)},${csvEscape(v)}\n`),
      );
      csv += "\nYear Level,Count\n";
      Object.entries(enrollmentData.byYear || {}).forEach(
        ([k, v]) => (csv += `${csvEscape(k)},${csvEscape(v)}\n`),
      );
      csv += "\nSemester,Count\n";
      Object.entries(enrollmentData.bySemester || {}).forEach(
        ([k, v]) => (csv += `${csvEscape(k)},${csvEscape(v)}\n`),
      );
      csv += `\n${csvEscape(enrollmentStudentLabel(enrollmentData.filters.status))},${csvEscape(enrollmentData.totalEnrolled)}\n`;
      csv += `Subject Enrollments,${csvEscape(enrollmentData.subjectEnrollments)}\n`;
    } else if (reportType === "faculty") {
      csv = "Faculty ID,Name,Subjects,Units\n";
      facultyData.forEach(
        (f) =>
          (csv += `${csvEscape(f.facultyId)},${csvEscape(f.name)},${csvEscape(f.subjectCount)},${csvEscape(f.totalUnits)}\n`),
      );
    } else if (reportType === "students") {
      csv = "Student ID,Name,Program,Year Level,Semester\n";
      studentsData.forEach(
        (s) =>
          (csv += `${csvEscape(s.studentId)},${csvEscape(`${s.firstName} ${s.lastName}`)},${csvEscape(s.program)},${csvEscape(s.yearLevel)},${csvEscape(s.semester)}\n`),
      );
    } else if (reportType === "curriculum") {
      csv = "Program,Year,Semester,Subject Code,Title,Units,Classification\n";
      curriculumData.forEach(
        (s) =>
          (csv += `${csvEscape(s.programName)},${csvEscape(s.yearLevel)},${csvEscape(s.semester)},${csvEscape(s.subjectCode)},${csvEscape(s.subjectTitle)},${csvEscape(s.units)},${csvEscape(s.classification || "Unclassified")}\n`),
      );
    }
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${reportType}-report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const enrollmentFilterControls = (
    <div className="rounded-xl border bg-card p-5 shadow-sm">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Academic year
          <select
            aria-label="Academic year"
            value={enrollmentFilters.academicYearId ?? ""}
            onChange={(event) => handleAcademicYearChange(event.target.value)}
            className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="">Use current academic context</option>
            <option value="all">All academic years</option>
            {academicMetadata?.years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.code}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Semester
          <select
            aria-label="Semester"
            value={enrollmentFilters.semesterId ?? ""}
            onChange={(event) =>
              setEnrollmentFilters((current) => ({
                ...current,
                semesterId: event.target.value,
              }))
            }
            className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="">
              {enrollmentFilters.academicYearId && enrollmentFilters.academicYearId !== "all"
                ? "All semesters in academic year"
                : "Use current academic context"}
            </option>
            <option value="all">All semesters</option>
            {filteredSemesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                {enrollmentFilters.academicYearId === "all"
                  ? `${academicMetadata?.years.find((year) => year.id === semester.academicYearId)?.code ?? "Academic year"} - ${semester.name}`
                  : semester.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Program
          <select
            aria-label="Program"
            value={enrollmentFilters.programId ?? ""}
            onChange={(event) =>
              setEnrollmentFilters((current) => ({
                ...current,
                programId: event.target.value,
              }))
            }
            className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="">All programs</option>
            {academicMetadata?.programs.map((program) => (
              <option key={program.id} value={program.id}>
                {program.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Enrollment status
          <select
            aria-label="Enrollment status"
            value={enrollmentFilters.status ?? "enrolled"}
            onChange={(event) => {
              const status = event.target.value;
              if (
                status === "enrolled" ||
                status === "dropped" ||
                status === "completed" ||
                status === "all"
              ) {
                setEnrollmentFilters((current) => ({ ...current, status }));
              }
            }}
            className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="enrolled">Enrolled</option>
            <option value="dropped">Dropped</option>
            <option value="completed">Completed</option>
            <option value="all">All valid statuses</option>
          </select>
        </label>
      </div>
    </div>
  );

  const reports = [
    {
      id: "enrollment" as ReportType,
      label: "Enrollment Report",
      icon: Users,
      desc: "Student enrollment by program, year, and semester",
    },
    {
      id: "faculty" as ReportType,
      label: "Faculty Load Report",
      icon: Users,
      desc: "Subject assignments and teaching load per faculty",
    },
    {
      id: "students" as ReportType,
      label: "Student List",
      icon: GraduationCap,
      desc: "Complete list of approved students",
    },
    {
      id: "curriculum" as ReportType,
      label: "Curriculum Report",
      icon: BookOpen,
      desc: "All curriculum subjects across programs",
    },
  ];
  const programDistribution = Object.entries(enrollmentData?.byProgram ?? {}).map(
    ([name, value]) => ({ name, students: Number(value) }),
  );
  const facultyUnitDistribution = facultyData.map((facultyMember) => ({
    name: facultyMember.name,
    units: facultyMember.totalUnits,
  }));
  const facultySemesters =
    facultyFilters.academicYearId && facultyFilters.academicYearId !== "all"
      ? (academicMetadata?.semesters.filter(
          (semester) => semester.academicYearId === facultyFilters.academicYearId,
        ) ?? [])
      : (academicMetadata?.semesters ?? []);

  return (
    <div className="space-y-6">
      <RegistrarBreadcrumb current="Reports" />
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Reports</h1>
        <p className="text-sm text-muted-foreground">Generate reports from real database records</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {reports.map((r) => (
          <button
            key={r.id}
            onClick={() => setReportType(r.id)}
            className={`rounded-xl border bg-card p-4 shadow-sm text-left transition-colors ${reportType === r.id ? "border-accent bg-accent/5" : "hover:border-accent/50"}`}
          >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent/10 text-accent">
                <r.icon className="h-5 w-5" />
              </div>
              <div>
                <p className="font-heading text-sm font-bold text-foreground">{r.label}</p>
                <p className="text-xs text-muted-foreground">{r.desc}</p>
              </div>
            </div>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <h2 className="font-heading text-base font-semibold text-foreground">
          {reports.find((r) => r.id === reportType)?.label}
        </h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted"
          >
            Print Report
          </button>
          <button
            onClick={handleExport}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            <Download className="h-4 w-4" /> Export CSV
          </button>
        </div>
      </div>

      {metadataError && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-destructive" role="alert">
          <span>{metadataError}</span>
          <button
            type="button"
            onClick={() => setMetadataRetryKey((current) => current + 1)}
            className="rounded-md border px-3 py-1.5 font-medium text-foreground hover:bg-muted"
          >
            Retry
          </button>
        </div>
      )}

      {reportType === "enrollment" && enrollmentFilterControls}
      {reportType === "faculty" && (
        <div className="grid gap-3 rounded-xl border bg-card p-5 shadow-sm sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Academic year
            <select
              aria-label="Faculty report academic year"
              value={facultyFilters.academicYearId ?? "all"}
              onChange={(event) => handleFacultyAcademicYearChange(event.target.value)}
              className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
            >
              <option value="all">All academic years</option>
              {academicMetadata?.years.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.code}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Semester
            <select
              aria-label="Faculty report semester"
              value={facultyFilters.semesterId ?? "all"}
              onChange={(event) =>
                setFacultyFilters((current) => ({
                  ...current,
                  semesterId: event.target.value,
                }))
              }
              className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
            >
              <option value="all">All semesters</option>
              {facultySemesters.map((semester) => (
                <option key={semester.id} value={semester.id}>
                  {semester.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" /> Generating report...
        </p>
      ) : reportError ? (
        <div className="rounded-xl border border-dashed bg-card p-10 text-center" role="alert">
          <p className="text-sm text-destructive">{reportError}</p>
          <button
            type="button"
            onClick={handleRetry}
            className="mt-4 rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted"
          >
            Retry
          </button>
        </div>
      ) : reportType === "enrollment" &&
        enrollmentData &&
        (enrollmentData.totalEnrolled > 0 || enrollmentData.subjectEnrollments > 0) ? (
        <div className="rounded-xl border bg-card p-5 shadow-sm">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <h3 className="font-heading text-sm font-semibold text-foreground mb-2">
                By Program
              </h3>
              {programDistribution.map(({ name, students }) => (
                <div key={name} className="flex justify-between py-1 border-b last:border-0">
                  <span className="text-xs text-muted-foreground">{name}</span>
                  <span className="text-xs font-medium text-foreground">{students}</span>
                </div>
              ))}
            </div>
            <div>
              <h3 className="font-heading text-sm font-semibold text-foreground mb-2">
                By Year Level
              </h3>
              {Object.entries(enrollmentData.byYear || {}).map(([k, v]) => (
                <div key={k} className="flex justify-between py-1 border-b last:border-0">
                  <span className="text-xs text-muted-foreground">{k}</span>
                  <span className="text-xs font-medium text-foreground">{v as number}</span>
                </div>
              ))}
            </div>
            <div>
              <h3 className="font-heading text-sm font-semibold text-foreground mb-2">
                By Semester
              </h3>
              {Object.entries(enrollmentData.bySemester || {}).map(([k, v]) => (
                <div key={k} className="flex justify-between py-1 border-b last:border-0">
                  <span className="text-xs text-muted-foreground">{k}</span>
                  <span className="text-xs font-medium text-foreground">{v as number}</span>
                </div>
              ))}
            </div>
          </div>
          {programDistribution.length > 0 && (
            <div className="mt-5 grid gap-4 border-t pt-5 lg:grid-cols-2">
              <div className="min-h-72">
                <h3 className="mb-2 text-sm font-semibold text-foreground">
                  Enrollment distribution by program
                </h3>
                <ResponsiveContainer
                  width="100%"
                  height={Math.max(260, programDistribution.length * 34)}
                >
                  <BarChart
                    data={programDistribution}
                    layout="vertical"
                    margin={{ left: 8, right: 28 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis type="number" allowDecimals={false} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={150}
                      interval={0}
                      tick={{ fontSize: 10 }}
                    />
                    <Tooltip />
                    <Bar dataKey="students" fill="#7f1d1d">
                      <LabelList dataKey="students" position="right" />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="h-72">
                <h3 className="mb-2 text-sm font-semibold text-foreground">
                  Student distribution by year level
                </h3>
                <ResponsiveContainer width="100%" height="90%">
                  <BarChart
                    data={Object.entries(enrollmentData.byYear).map(([name, value]) => ({
                      name,
                      students: Number(value),
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="students" fill="#7f1d1d" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
          <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-2">
            <p className="text-xs text-muted-foreground">
              {enrollmentStudentLabel(enrollmentData.filters.status)}:{" "}
              <span className="font-bold text-foreground">{enrollmentData.totalEnrolled}</span>
              <span className="block">Distinct students matching the applied filters.</span>
            </p>
            <p className="text-xs text-muted-foreground">
              Subject Enrollments:{" "}
              <span className="font-bold text-foreground">{enrollmentData.subjectEnrollments}</span>
              <span className="block">
                Enrollment records across subjects; not distinct students.
              </span>
            </p>
          </div>
        </div>
      ) : reportType === "enrollment" ? (
        <div className="rounded-xl border border-dashed bg-card p-10 text-center">
          <FileText className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-2 text-sm text-muted-foreground">
            No enrollment records match the selected filters.
          </p>
        </div>
      ) : reportType === "faculty" && facultyData.length > 0 ? (
        <div className="space-y-4">
          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <h3 className="mb-2 text-sm font-semibold text-foreground">
              Faculty teaching units for the selected term
            </h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={facultyUnitDistribution} margin={{ left: 4, right: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="units" name="Teaching units" fill="#7f1d1d" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                    Faculty ID
                  </th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                    Assigned Subjects
                  </th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                    Total Units
                  </th>
                </tr>
              </thead>
              <tbody>
                {facultyData.map((f, i) => (
                  <motion.tr
                    key={f.facultyId}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: i * 0.04 }}
                    className="border-b last:border-0 hover:bg-muted/30"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                      {f.facultyId}
                    </td>
                    <td className="px-4 py-3 font-medium text-foreground">{f.name}</td>
                    <td className="px-4 py-3 text-muted-foreground">{f.subjectCount}</td>
                    <td className="px-4 py-3 text-muted-foreground">{f.totalUnits}</td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : reportType === "students" && studentsData.length > 0 ? (
        <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Student ID
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Program</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Year Level
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Semester</th>
              </tr>
            </thead>
            <tbody>
              {studentsData.map((s, i) => (
                <motion.tr
                  key={s.studentId}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: i * 0.04 }}
                  className="border-b last:border-0 hover:bg-muted/30"
                >
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {s.studentId}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground">{`${s.firstName} ${s.lastName}`}</td>
                  <td className="px-4 py-3 text-muted-foreground">{s.program}</td>
                  <td className="px-4 py-3 text-muted-foreground">{s.yearLevel}</td>
                  <td className="px-4 py-3 text-muted-foreground">{s.semester}</td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : reportType === "curriculum" && curriculumData.length > 0 ? (
        <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Program</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Year Level
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Semester</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Subject Code
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Title</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Units</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Classification
                </th>
              </tr>
            </thead>
            <tbody>
              {curriculumData.map((s, i) => (
                <motion.tr
                  key={s.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: i * 0.04 }}
                  className="border-b last:border-0 hover:bg-muted/30"
                >
                  <td className="px-4 py-3 text-foreground">{s.programName}</td>
                  <td className="px-4 py-3 text-muted-foreground">{s.yearLevel}</td>
                  <td className="px-4 py-3 text-muted-foreground">{s.semester}</td>
                  <td className="px-4 py-3 font-mono text-xs text-foreground">{s.subjectCode}</td>
                  <td className="px-4 py-3 text-foreground">{s.subjectTitle}</td>
                  <td className="px-4 py-3 text-muted-foreground">{s.units}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {s.classification || "Unclassified"}
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed bg-card p-10 text-center">
          <FileText className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-2 text-sm text-muted-foreground">
            {reportType === "faculty"
              ? "No faculty load records match the selected term."
              : reportType === "students"
                ? "No student records are available for this report."
                : "No curriculum records are available for this report."}
          </p>
        </div>
      )}
    </div>
  );
}
