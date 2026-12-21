import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect, useCallback } from "react";
import { Search, Eye, Printer, CheckCircle2 } from "lucide-react";
import { motion } from "framer-motion";
import {
  getRegistrations,
  REGISTRATIONS_EVENT,
  type StudentRegistration,
} from "@/lib/registrations-store";
import {
  fetchGrades,
  fetchEnrollments,
  fetchAttendanceRecords,
  fetchSubjectOfferings,
  finalizeStudentRecords,
  fetchAcademicMetadata,
  type AcademicMetadata,
  type StudentEnrollment,
  type GradeEntry,
  type SubjectOffering,
  type AttendanceRecord,
} from "@/lib/api";
import { useSubjects } from "@/lib/subjects-store";
import { RegistrarBreadcrumb } from "@/components/RegistrarBreadcrumb";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/dashboard/registrar/records")({
  component: RegistrarRecords,
});

function sumDistinctEnrollmentUnits(enrollments: StudentEnrollment[]): number {
  const unitsByOffering = new Map<string, number>();
  for (const enrollment of enrollments) {
    const units = Number(enrollment.units);
    if (
      enrollment.status !== "dropped" &&
      Number.isFinite(units) &&
      units >= 0 &&
      !unitsByOffering.has(enrollment.subjectOfferingId)
    ) {
      unitsByOffering.set(enrollment.subjectOfferingId, units);
    }
  }
  return Array.from(unitsByOffering.values()).reduce((total, units) => total + units, 0);
}

interface AcademicRecordDisplayRow {
  id: string;
  subjectCode: string;
  subjectTitle: string;
  classification: "Major" | "Minor" | null;
  academicPeriod: string;
  grade: GradeEntry | null;
  status: string;
}

function gradeOutcome(row: AcademicRecordDisplayRow): "Passed" | "Failed" | "No grade" | "Invalid" {
  const grade = row.grade?.grade;
  if (grade === null || grade === undefined) return "No grade";
  if (grade < 0 || grade > 100) return "Invalid";
  return grade >= 75 ? "Passed" : "Failed";
}

function buildAcademicRecordRows(
  enrollments: StudentEnrollment[],
  grades: GradeEntry[],
  offerings: SubjectOffering[],
): AcademicRecordDisplayRow[] {
  const enrollmentOfferingIds = new Set(
    enrollments.map((enrollment) => enrollment.subjectOfferingId),
  );
  const enrollmentRows: AcademicRecordDisplayRow[] = [];
  for (const enrollment of enrollments) {
    const offering = offerings.find((item) => item.id === enrollment.subjectOfferingId);
    const matchingGrades = grades.filter(
      (grade) => grade.subjectOfferingId === enrollment.subjectOfferingId,
    );
    const academicPeriod = [
      enrollment.semesterName || enrollment.semester,
      enrollment.academicYearCode || enrollment.academicYear,
    ]
      .filter(Boolean)
      .join(", ");
    const row = {
      subjectCode: enrollment.subjectCode || offering?.subjectCode || "—",
      subjectTitle: enrollment.subjectTitle || offering?.subjectTitle || "Unknown",
      classification: enrollment.classification || null,
      academicPeriod: academicPeriod || "—",
    };

    if (matchingGrades.length === 0) {
      enrollmentRows.push({
        id: enrollment.id,
        ...row,
        grade: null,
        status: enrollment.status,
      });
      continue;
    }

    for (const grade of matchingGrades) {
      enrollmentRows.push({
        id: grade.id,
        ...row,
        grade,
        status: grade.status || enrollment.status,
      });
    }
  }
  const gradeOnlyRows: AcademicRecordDisplayRow[] = grades
    .filter((grade) => !enrollmentOfferingIds.has(grade.subjectOfferingId))
    .map((grade) => {
      const offering = offerings.find((item) => item.id === grade.subjectOfferingId);
      return {
        id: grade.id,
        subjectCode: grade.subjectCode || offering?.subjectCode || "—",
        subjectTitle: grade.subjectTitle || offering?.subjectTitle || "Unknown",
        classification: null,
        academicPeriod: "—",
        grade,
        status: grade.status || "unknown",
      };
    });

  return [...enrollmentRows, ...gradeOnlyRows];
}

function RegistrarRecords() {
  const subjects = useSubjects();
  const [students, setStudents] = useState<StudentRegistration[]>([]);
  const [gradesMap, setGradesMap] = useState<Record<string, GradeEntry[]>>({});
  const [attendanceMap, setAttendanceMap] = useState<Record<string, AttendanceRecord[]>>({});
  const [search, setSearch] = useState("");
  const [selectedStudent, setSelectedStudent] = useState<StudentRegistration | null>(null);
  const [studentAttendance, setStudentAttendance] = useState<AttendanceRecord[]>([]);
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [offerings, setOfferings] = useState<SubjectOffering[]>([]);
  const [enrollments, setEnrollments] = useState<StudentEnrollment[]>([]);
  const [academicMetadata, setAcademicMetadata] = useState<AcademicMetadata | null>(null);
  const [academicYearId, setAcademicYearId] = useState("all");
  const [semesterId, setSemesterId] = useState("all");
  const [recordLoadError, setRecordLoadError] = useState<string | null>(null);
  const [finalizeStudent, setFinalizeStudent] = useState<StudentRegistration | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const loadStudents = useCallback(async () => {
    try {
      const approved = await getRegistrations();
      setStudents(approved.filter((s) => s.status === "approved"));
    } catch (error) {
      console.error("Failed to load academic-record students.", error);
      setRecordLoadError("Unable to load academic records. Please try again later.");
    }
  }, []);

  const loadGrades = useCallback(async () => {
    try {
      const grades = await fetchGrades();
      const approvedStudents = (await getRegistrations()).filter((s) => s.status === "approved");
      const map: Record<string, GradeEntry[]> = {};
      for (const student of approvedStudents) {
        // student.id is the UUID
        const studentGrades = grades.filter((grade) => grade.studentId === student.id);
        map[student.id] = studentGrades;
      }
      setGradesMap(map);
    } catch (error) {
      console.error("Failed to load academic-record grades.", error);
      setRecordLoadError("Unable to load academic records. Please try again later.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchAcademicMetadata(), fetchEnrollments()])
      .then(([metadata, enrollmentRows]) => {
        if (cancelled) return;
        setAcademicMetadata(metadata);
        setEnrollments(enrollmentRows);
        if (metadata.currentContext) {
          setAcademicYearId(metadata.currentContext.academicYearId);
          setSemesterId(metadata.currentContext.semesterId);
        }
      })
      .catch((error: unknown) => {
        console.error("Failed to load academic-record filters or enrollments.", error);
        if (!cancelled) {
          setRecordLoadError("Unable to load academic records. Please try again later.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    loadStudents();
    loadGrades();
    const onChange = () => {
      loadStudents();
      loadGrades();
    };
    window.addEventListener(REGISTRATIONS_EVENT, onChange);
    return () => window.removeEventListener(REGISTRATIONS_EVENT, onChange);
  }, [loadStudents, loadGrades]);

  useEffect(() => {
    const loadOfferings = async () => {
      try {
        const data = await fetchSubjectOfferings();
        setOfferings(data);
      } catch {
        setOfferings([]);
      }
    };
    loadOfferings();
  }, []);

  const filtered = students.filter(
    (r) =>
      `${r.firstName} ${r.lastName}`.toLowerCase().includes(search.toLowerCase()) ||
      r.studentId.includes(search),
  );
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pagedStudents = filtered.slice((page - 1) * pageSize, page * pageSize);
  const availableSemesters =
    academicYearId === "all"
      ? (academicMetadata?.semesters ?? [])
      : (academicMetadata?.semesters.filter(
          (semester) => semester.academicYearId === academicYearId,
        ) ?? []);

  useEffect(() => {
    setPage(1);
  }, [search, pageSize]);

  const handleView = async (student: StudentRegistration) => {
    setSelectedStudent(student);
    setLoadingAttendance(true);
    try {
      // Fetch attendance for the student (using student UUID)
      const att = await fetchAttendanceRecords({ studentId: student.id });
      setStudentAttendance(att);
    } catch {
      setStudentAttendance([]);
    } finally {
      setLoadingAttendance(false);
    }
  };

  const getAttendanceSummary = () => {
    const present = studentAttendance.filter((a) => a.status === "present").length;
    const absent = studentAttendance.filter((a) => a.status === "absent").length;
    const late = studentAttendance.filter((a) => a.status === "late").length;
    return { total: studentAttendance.length, present, absent, late };
  };

  const handlePrint = () => {
    window.print();
  };

  const handleFinalizeRecords = async (student: StudentRegistration) => {
    if (finalizing) return;
    setFinalizing(true);
    try {
      const result = await finalizeStudentRecords(student.studentId, {});
      setFinalizeStudent(null);
      import("sonner").then(({ toast }) => {
        toast.success(`Academic records finalized. ${result.finalizedCount} records updated.`);
      });
      loadGrades();
    } catch (err: unknown) {
      import("sonner").then(({ toast }) => {
        toast.error(err instanceof Error ? err.message : "Failed to finalize grades.");
      });
    } finally {
      setFinalizing(false);
    }
  };

  const selectedStudentEnrollments = selectedStudent
    ? enrollments.filter((enrollment) => enrollment.studentId === selectedStudent.id)
    : [];
  const academicRecordRows = selectedStudent
    ? buildAcademicRecordRows(
        selectedStudentEnrollments,
        gradesMap[selectedStudent.id] || [],
        offerings,
      )
    : [];

  return (
    <div className="space-y-6">
      <RegistrarBreadcrumb current="Academic Records" />
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Academic Records</h1>
        <p className="text-sm text-muted-foreground">View and manage student academic records</p>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name or student ID..."
          className="w-full rounded-lg border bg-card py-2 pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-xs text-muted-foreground hover:text-foreground"
            aria-label="Clear search"
          >
            Clear
          </button>
        )}
      </div>

      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Academic year
          <select
            aria-label="Academic records academic year"
            value={academicYearId}
            onChange={(event) => {
              const nextYearId = event.target.value;
              setAcademicYearId(nextYearId);
              if (
                nextYearId !== "all" &&
                !academicMetadata?.semesters.some(
                  (semester) =>
                    semester.id === semesterId && semester.academicYearId === nextYearId,
                )
              ) {
                setSemesterId("all");
              }
            }}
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
            aria-label="Academic records semester"
            value={semesterId}
            onChange={(event) => setSemesterId(event.target.value)}
            className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">All semesters</option>
            {availableSemesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                {semester.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {recordLoadError && (
        <p className="text-sm text-destructive" role="alert">
          {recordLoadError}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
        <table className="w-full min-w-[1100px] text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Student ID</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Program</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Year Level</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">GPA</th>
              <th
                className="px-4 py-3 text-left font-medium text-muted-foreground"
                title="Units from distinct non-dropped enrollment records in the selected academic year and semester."
              >
                Term Units
              </th>
              <th
                className="px-4 py-3 text-left font-medium text-muted-foreground"
                title="Distinct non-dropped enrollment units across all academic terms."
              >
                Cumulative Units
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Registration
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Actions</th>
            </tr>
          </thead>
          <tbody>
            {pagedStudents.map((r, i) => {
              const grades = gradesMap[r.id] || [];
              const studentEnrollments = enrollments.filter(
                (enrollment) => enrollment.studentId === r.id,
              );
              const termUnits = sumDistinctEnrollmentUnits(
                studentEnrollments.filter(
                  (enrollment) =>
                    (academicYearId === "all" || enrollment.academicYearId === academicYearId) &&
                    (semesterId === "all" || enrollment.semesterId === semesterId),
                ),
              );
              const cumulativeUnits = sumDistinctEnrollmentUnits(studentEnrollments);
              const hasFinalizedGrades = grades.some((grade) => grade.status === "finalized");
              return (
                <motion.tr
                  key={r.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: i * 0.04 }}
                  className="border-b last:border-0 hover:bg-muted/30 transition-colors"
                >
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {r.studentId}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground">
                    {r.firstName} {r.lastName}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{r.program}</td>
                  <td className="px-4 py-3 text-muted-foreground">{r.yearLevel}</td>
                  <td className="px-4 py-3 font-medium text-foreground">
                    <span
                      title={
                        hasFinalizedGrades
                          ? "A PIAT grade-point conversion policy is not configured."
                          : "Grades are pending."
                      }
                    >
                      {hasFinalizedGrades ? "N/A" : "Pending"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{termUnits}</td>
                  <td className="px-4 py-3 text-muted-foreground">{cumulativeUnits}</td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        r.status === "approved"
                          ? "rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800"
                          : "rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"
                      }
                    >
                      {r.status === "approved"
                        ? "Approved"
                        : r.status === "rejected"
                          ? "Rejected"
                          : "Pending"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleView(r)}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                      >
                        <Eye className="h-3.5 w-3.5" /> View
                      </button>
                      <button
                        onClick={() => setFinalizeStudent(r)}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                        title="Finalize submitted grades. Finalized grades cannot be changed through the normal grade-entry workflow."
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Finalize Grades
                      </button>
                      <button
                        onClick={handlePrint}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                      >
                        <Printer className="h-3.5 w-3.5" /> Print
                      </button>
                    </div>
                  </td>
                </motion.tr>
              );
            })}
            {pagedStudents.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                  {students.length === 0
                    ? "No approved academic records are available."
                    : "No records match your search."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Page {page} of {totalPages} · {filtered.length} records
          </p>
          <div className="flex items-center gap-2">
            <select
              aria-label="Records per page"
              value={pageSize}
              onChange={(event) => setPageSize(Number(event.target.value))}
              className="h-9 rounded-md border bg-background px-2 text-xs"
            >
              <option value={10}>10 / page</option>
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
            </select>
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      <AlertDialog
        open={Boolean(finalizeStudent)}
        onOpenChange={(open) => !open && !finalizing && setFinalizeStudent(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Finalize grades?</AlertDialogTitle>
            <AlertDialogDescription>
              {finalizeStudent
                ? `Finalize submitted grades for ${finalizeStudent.firstName} ${finalizeStudent.lastName} (${finalizeStudent.studentId}). Finalized grades cannot be changed through the normal grade-entry workflow.`
                : "Finalized grades cannot be changed through the normal grade-entry workflow."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={finalizing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={finalizing}
              onClick={(event) => {
                event.preventDefault();
                if (finalizeStudent) void handleFinalizeRecords(finalizeStudent);
              }}
            >
              {finalizing ? "Finalizing..." : "Finalize Grades"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {selectedStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
          onClick={() => setSelectedStudent(null)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-3xl rounded-xl bg-card p-6 shadow-lg max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-lg font-bold text-foreground">Academic Record</h2>
              <button
                onClick={() => setSelectedStudent(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              {selectedStudent.firstName} {selectedStudent.lastName} | {selectedStudent.studentId} |{" "}
              {selectedStudent.program}
            </p>

            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Grade Status</p>
                <p className="font-heading text-base font-bold text-foreground">
                  {gradesMap[selectedStudent.id]?.some((grade) => grade.status === "finalized")
                    ? "Grades finalized"
                    : "Grades pending"}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Attendance Summary</p>
                {loadingAttendance ? (
                  <p className="text-sm text-muted-foreground">Loading...</p>
                ) : (
                  <>
                    <p className="font-heading text-base font-bold text-foreground">
                      {getAttendanceSummary().total} total
                    </p>
                    <p className="text-xs text-muted-foreground">
                      P: {getAttendanceSummary().present} | A: {getAttendanceSummary().absent} | L:{" "}
                      {getAttendanceSummary().late}
                    </p>
                  </>
                )}
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p
                  className="text-xs text-muted-foreground"
                  title="A PIAT grade-point conversion policy is not configured."
                >
                  GPA
                </p>
                <p className="font-heading text-base font-bold text-foreground">
                  {gradesMap[selectedStudent.id]?.some((grade) => grade.status === "finalized")
                    ? "N/A"
                    : "Pending"}
                </p>
              </div>
            </div>

            <div className="mt-4">
              <h3 className="font-heading text-sm font-semibold text-foreground mb-2">
                Enrolled Offerings & Grades
              </h3>
              <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="px-4 py-2 text-left font-medium text-muted-foreground">
                        Code
                      </th>
                      <th className="px-4 py-2 text-left font-medium text-muted-foreground">
                        Title
                      </th>
                      <th className="px-4 py-2 text-left font-medium text-muted-foreground">
                        Classification
                      </th>
                      <th className="px-4 py-2 text-left font-medium text-muted-foreground">
                        Academic Period
                      </th>
                      <th className="px-4 py-2 text-left font-medium text-muted-foreground">
                        Grade
                      </th>
                      <th className="px-4 py-2 text-left font-medium text-muted-foreground">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {academicRecordRows.map((row, idx) => (
                      <tr key={row.id} className={idx > 0 ? "border-t" : ""}>
                        <td className="px-4 py-2 font-mono text-xs text-foreground">
                          {row.subjectCode}
                        </td>
                        <td className="px-4 py-2 text-foreground">{row.subjectTitle}</td>
                        <td className="px-4 py-2 text-foreground">
                          {row.classification || "Unclassified"}
                        </td>
                        <td className="px-4 py-2 text-foreground">{row.academicPeriod}</td>
                        <td className="px-4 py-2 font-medium text-foreground">
                          {row.grade?.grade ?? "—"}
                        </td>
                        <td className="px-4 py-2">
                          {(() => {
                            const outcome = gradeOutcome(row);
                            return (
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                  outcome === "Passed"
                                    ? "bg-success/10 text-success"
                                    : outcome === "Failed"
                                      ? "bg-destructive/10 text-destructive"
                                      : "bg-warning/10 text-warning"
                                }`}
                              >
                                {outcome}
                              </span>
                            );
                          })()}
                        </td>
                      </tr>
                    ))}
                    {academicRecordRows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                          No enrollment or grade records yet
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                onClick={handlePrint}
                className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                <Printer className="h-4 w-4" /> Print Record
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
