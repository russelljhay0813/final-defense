import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Search, Eye, Pencil, Archive, Download } from "lucide-react";
import {
  getRegistrations,
  REGISTRATIONS_EVENT,
  type StudentRegistration,
} from "@/lib/registrations-store";
import {
  updateStudent,
  fetchEnrollments,
  fetchRegistrarAcademicPerformance,
  fetchAcademicMetadata,
  fetchEligibleReenrollments,
  type AcademicMetadata,
  type StudentEnrollment,
  type RegistrarAcademicPerformanceRecord,
  type EligibleReenrollment,
} from "@/lib/api";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import {
  buildFailingGradeExportRows,
  createFailingGradePdf,
  createFailingGradeWorkbook,
} from "@/lib/failing-grade-exports";

export const Route = createFileRoute("/dashboard/registrar/students")({
  component: RegistrarStudents,
});

function RegistrarStudents() {
  const [students, setStudents] = useState<StudentRegistration[]>([]);
  const [enrollments, setEnrollments] = useState<StudentEnrollment[]>([]);
  const [search, setSearch] = useState("");
  const [selectedStudent, setSelectedStudent] = useState<StudentRegistration | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState<{
    program?: string;
    yearLevel?: string;
    semester?: string;
    contactNumber?: string | null;
    address?: string | null;
  }>({});
  const [performanceSummary, setPerformanceSummary] = useState({
    failingStudents: 0,
    failingSubjectRecords: 0,
    incompleteStudents: 0,
    pendingStudents: 0,
    noGradeStudents: 0,
  });
  const [performanceRecords, setPerformanceRecords] = useState<
    RegistrarAcademicPerformanceRecord[]
  >([]);
  const [academicMetadata, setAcademicMetadata] = useState<AcademicMetadata | null>(null);
  const [academicYearId, setAcademicYearId] = useState("all");
  const [semesterId, setSemesterId] = useState("all");
  const [programId, setProgramId] = useState("all");
  const [performanceSearch, setPerformanceSearch] = useState("");
  const [eligibleReenrollments, setEligibleReenrollments] = useState<EligibleReenrollment[]>([]);

  const loadStudents = async () => {
    try {
      const data = await getRegistrations();
      setStudents(data.filter((s) => s.status === "approved"));
    } catch {
      setStudents([]);
    }
  };

  const loadEnrollments = async () => {
    try {
      const data = await fetchEnrollments();
      setEnrollments(data);
    } catch {
      setEnrollments([]);
    }
  };

  const loadPerformance = useCallback(async () => {
    try {
      const data = await fetchRegistrarAcademicPerformance({
        academicYearId,
        semesterId,
        programId: programId === "all" ? undefined : programId,
        search: performanceSearch || undefined,
      });
      setPerformanceSummary(data.summary);
      setPerformanceRecords(data.records);
    } catch {
      // Keep the page usable if the performance endpoint is temporarily unavailable.
    }
  }, [academicYearId, semesterId, programId, performanceSearch]);

  useEffect(() => {
    loadStudents();
    loadEnrollments();
    loadPerformance();
    const onChange = () => loadStudents();
    window.addEventListener(REGISTRATIONS_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(REGISTRATIONS_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [loadPerformance]);

  useEffect(() => {
    fetchAcademicMetadata()
      .then((metadata) => {
        setAcademicMetadata(metadata);
        if (metadata.currentContext) {
          setAcademicYearId(metadata.currentContext.academicYearId);
          setSemesterId(metadata.currentContext.semesterId);
        }
      })
      .catch(() => setAcademicMetadata(null));
    fetchEligibleReenrollments()
      .then(setEligibleReenrollments)
      .catch(() => setEligibleReenrollments([]));
  }, []);

  useEffect(() => {
    loadPerformance();
  }, [loadPerformance]);

  const filtered = students.filter((s) => {
    const q = search.toLowerCase();
    return (
      `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
      s.studentId.toLowerCase().includes(q) ||
      (s.program ?? "").toLowerCase().includes(q)
    );
  });

  const getEnrollmentStatus = (studentId: string) => {
    // studentId here is the human-readable one; we need to match with student.id in enrollments.
    // We'll use a map from studentId to student.id.
    const student = students.find((s) => s.studentId === studentId);
    if (!student) return "Unknown";
    const hasEnrollment = enrollments.some((e) => e.studentId === student.id);
    return hasEnrollment ? "Enrolled" : "Pending Enrollment";
  };

  const handleView = (student: StudentRegistration) => {
    setSelectedStudent(student);
    setEditMode(false);
  };

  const handleEdit = (student: StudentRegistration) => {
    setSelectedStudent(student);
    setEditMode(true);
    setEditForm({
      program: student.program,
      yearLevel: student.yearLevel,
      semester: student.semester,
      contactNumber: student.contactNumber ?? "",
      address: student.address ?? "",
    });
  };

  const handleArchive = async (student: StudentRegistration) => {
    if (!confirm(`Archive registration for ${student.firstName} ${student.lastName}?`)) return;
    try {
      await updateStudent(student.studentId, { status: "archived" });
      toast.success("Registration archived");
      loadStudents();
    } catch {
      toast.error("Failed to archive registration");
    }
  };

  const handleSave = async () => {
    if (!selectedStudent) return;
    try {
      await updateStudent(selectedStudent.studentId, editForm);
      toast.success("Registration updated");
      setEditMode(false);
      loadStudents();
    } catch {
      toast.error("Failed to update registration");
    }
  };

  const failingRecords = performanceRecords.filter((record) => record.status === "failed");
  const failingStudents = Array.from(
    failingRecords
      .reduce<
        Map<
          string,
          RegistrarAcademicPerformanceRecord & {
            failedSubjects: RegistrarAcademicPerformanceRecord[];
          }
        >
      >((map, record) => {
        const existing = map.get(record.studentUuid) || {
          ...record,
          failedSubjects: [] as RegistrarAcademicPerformanceRecord[],
        };
        existing.failedSubjects.push(record);
        map.set(record.studentUuid, existing);
        return map;
      }, new Map())
      .values(),
  );
  const availableSemesters =
    academicYearId === "all"
      ? (academicMetadata?.semesters ?? [])
      : (academicMetadata?.semesters.filter(
          (semester) => semester.academicYearId === academicYearId,
        ) ?? []);

  const exportRows = buildFailingGradeExportRows(performanceRecords);

  const exportExcel = () => {
    if (exportRows.length === 0) {
      toast.error("No finalized failing-grade records to export.");
      return;
    }
    const workbook = createFailingGradeWorkbook(performanceRecords);
    const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
    const blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "PIAT_Failing_Grades.xlsx";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportPdf = () => {
    if (exportRows.length === 0) {
      toast.error("No finalized failing-grade records to export.");
      return;
    }
    const doc = createFailingGradePdf(performanceRecords);
    const blob = doc.output("blob");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "PIAT_Failing_Grades.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">
          Recently Registered Students
        </h1>
        <p className="text-sm text-muted-foreground">
          Review newly approved registrations and manage enrolled students.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ["Students with failing grades", performanceSummary.failingStudents],
          ["Failing subject records", performanceSummary.failingSubjectRecords],
          ["Incomplete grades", performanceSummary.incompleteStudents],
          ["Pending grades", performanceSummary.pendingStudents],
          ["No grade recorded", performanceSummary.noGradeStudents],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border bg-card p-3 shadow-sm">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 text-2xl font-bold text-foreground">{value}</p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-sm font-semibold text-foreground">
              Students with Finalized Failing Grades
            </h2>
            <p className="text-xs text-muted-foreground">
              Exact failed subjects and academic periods
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={exportExcel}
              className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium text-foreground hover:bg-muted"
            >
              <Download className="h-3.5 w-3.5" /> Excel
            </button>
            <button
              type="button"
              onClick={exportPdf}
              className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium text-foreground hover:bg-muted"
            >
              <Download className="h-3.5 w-3.5" /> PDF
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input
            value={performanceSearch}
            onChange={(event) => setPerformanceSearch(event.target.value)}
            placeholder="Search failing students or subjects..."
            className="rounded-lg border bg-background px-3 py-2 text-sm"
          />
          <select
            value={academicYearId}
            onChange={(event) => {
              setAcademicYearId(event.target.value);
              setSemesterId("all");
            }}
            className="rounded-lg border bg-background px-3 py-2 text-sm"
          >
            <option value="all">All academic years</option>
            {academicMetadata?.years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.code}
              </option>
            ))}
          </select>
          <select
            value={semesterId}
            onChange={(event) => setSemesterId(event.target.value)}
            className="rounded-lg border bg-background px-3 py-2 text-sm"
          >
            <option value="all">All semesters</option>
            {availableSemesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                {semester.name}
              </option>
            ))}
          </select>
          <select
            value={programId}
            onChange={(event) => setProgramId(event.target.value)}
            className="rounded-lg border bg-background px-3 py-2 text-sm"
          >
            <option value="all">All programs</option>
            {academicMetadata?.programs.map((program) => (
              <option key={program.id} value={program.id}>
                {program.name}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[850px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">
                  Student
                </th>
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">
                  Program
                </th>
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">
                  Failed Subjects
                </th>
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">
                  Status
                </th>
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {failingStudents.map((student) => {
                const registration = students.find((item) => item.studentId === student.studentId);
                return (
                  <tr key={student.studentUuid} className="border-b last:border-0">
                    <td className="px-3 py-3">
                      <p className="font-medium text-foreground">
                        {student.firstName} {student.lastName}
                      </p>
                      <p className="text-xs text-muted-foreground">{student.studentId}</p>
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">
                      {student.program || "—"} · {student.yearLevel || "—"}
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-foreground">{student.failedSubjects.length}</p>
                      <p className="text-xs text-muted-foreground">
                        {student.failedSubjects
                          .map((record: RegistrarAcademicPerformanceRecord) => record.subjectCode)
                          .join(", ")}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <span className="rounded-full bg-destructive/10 px-2 py-1 text-xs font-medium text-destructive">
                        Failed
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      {registration ? (
                        <button
                          type="button"
                          onClick={() => handleView(registration)}
                          className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium hover:bg-muted"
                        >
                          <Eye className="h-3.5 w-3.5" /> View Details
                        </button>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Registration unavailable
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {failingStudents.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">
                    No students have finalized failing grades for the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, ID, or program..."
          className="w-full rounded-lg border bg-card py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent"
        />
      </div>

      <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Student ID</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Program</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Year Level</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Semester</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Academic Year
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Registration Date
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Registration Status
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Enrollment Status
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((s, i) => (
              <motion.tr
                key={s.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: i * 0.04 }}
                className="border-b last:border-0 hover:bg-muted/30 transition-colors"
              >
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{s.studentId}</td>
                <td className="px-4 py-3 font-medium text-foreground">
                  {s.firstName} {s.lastName}
                </td>
                <td className="max-w-52 px-4 py-3 text-muted-foreground">
                  <span
                    className="block truncate"
                    title={s.program}
                    aria-label={`Program: ${s.program}`}
                  >
                    {s.program}
                  </span>
                </td>
                <td className="px-4 py-3 text-muted-foreground">{s.yearLevel || "—"}</td>
                <td className="px-4 py-3 text-muted-foreground">{s.semester || "—"}</td>
                <td className="px-4 py-3 text-muted-foreground">{s.academicYear || "—"}</td>
                <td className="px-4 py-3 text-muted-foreground">
                  {s.submittedAt ? new Date(s.submittedAt).toLocaleDateString() : "—"}
                </td>
                <td className="px-4 py-3">
                  <span className="rounded-full px-2 py-0.5 text-xs font-medium bg-success/10 text-success capitalize">
                    {s.status}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className="rounded-full px-2 py-0.5 text-xs font-medium bg-primary/10 text-primary capitalize">
                    {getEnrollmentStatus(s.studentId)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleView(s)}
                      className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <Eye className="h-3.5 w-3.5" /> View
                    </button>
                    <button
                      onClick={() => handleEdit(s)}
                      className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Update
                    </button>
                    <button
                      onClick={() => handleArchive(s)}
                      className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <Archive className="h-3.5 w-3.5" /> Archive
                    </button>
                  </div>
                </td>
              </motion.tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">
                  No registered students found
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {(selectedStudent || editMode) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4"
          onClick={() => {
            setSelectedStudent(null);
            setEditMode(false);
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="my-auto max-h-[90vh] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-xl bg-card p-6 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-heading text-lg font-bold text-foreground mb-4">
              {editMode ? "Update Registration" : "Registration Details"}
            </h2>
            {selectedStudent && (
              <div className="grid gap-3 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-xs text-muted-foreground">Student ID</p>
                    <p className="font-medium text-foreground">{selectedStudent.studentId}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Full Name</p>
                    <p className="font-medium text-foreground">
                      {selectedStudent.firstName}{" "}
                      {selectedStudent.middleName ? selectedStudent.middleName + " " : ""}
                      {selectedStudent.lastName}
                      {selectedStudent.suffix ? " " + selectedStudent.suffix : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Email</p>
                    <p className="font-medium text-foreground">{selectedStudent.email}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Contact</p>
                    <p className="font-medium text-foreground">{selectedStudent.contactNumber}</p>
                  </div>
                  {editMode ? (
                    <>
                      <div>
                        <label className="text-xs text-muted-foreground">Program</label>
                        <input
                          className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm"
                          value={editForm.program}
                          onChange={(e) => setEditForm({ ...editForm, program: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className="text-xs text-muted-foreground">Year Level</label>
                        <input
                          className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm"
                          value={editForm.yearLevel}
                          onChange={(e) => setEditForm({ ...editForm, yearLevel: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className="text-xs text-muted-foreground">Semester</label>
                        <input
                          className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm"
                          value={editForm.semester}
                          onChange={(e) => setEditForm({ ...editForm, semester: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className="text-xs text-muted-foreground">Contact Number</label>
                        <input
                          className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm"
                          value={editForm.contactNumber ?? ""}
                          onChange={(e) =>
                            setEditForm({ ...editForm, contactNumber: e.target.value })
                          }
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="text-xs text-muted-foreground">Address</label>
                        <input
                          className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm"
                          value={editForm.address ?? ""}
                          onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <p className="text-xs text-muted-foreground">Program</p>
                        <p className="font-medium text-foreground">{selectedStudent.program}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Year Level</p>
                        <p className="font-medium text-foreground">
                          {selectedStudent.yearLevel || "—"}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Semester</p>
                        <p className="font-medium text-foreground">
                          {selectedStudent.semester || "—"}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Address</p>
                        <p className="font-medium text-foreground">
                          {selectedStudent.address || "—"}
                        </p>
                      </div>
                    </>
                  )}
                </div>
                {!editMode && (
                  <div className="col-span-2 mt-2 rounded-lg border p-3">
                    <p className="mb-2 text-xs font-medium text-muted-foreground">
                      Academic Performance
                    </p>
                    {(() => {
                      const eligibility = eligibleReenrollments.find(
                        (item) => item.studentId === selectedStudent.studentId,
                      );
                      return (
                        <div className="mb-3 rounded-lg border bg-muted/30 p-3">
                          <p className="text-xs text-muted-foreground">Re-enrollment eligibility</p>
                          <p className="mt-1 text-sm font-semibold text-foreground">
                            {eligibility?.eligibilityStatus === "eligible"
                              ? "Eligible"
                              : eligibility?.eligibilityStatus === "ineligible"
                                ? "Ineligible"
                                : eligibility?.eligibilityStatus === "manual_review"
                                  ? "Manual review"
                                  : eligibility?.eligibilityStatus === "processed"
                                    ? "Processed"
                                    : "Pending"}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {eligibility?.eligibilityReason ||
                              "Requires review using existing PIAT eligibility rules."}
                          </p>
                        </div>
                      );
                    })()}
                    <div className="mb-3">
                      <p className="mb-2 text-xs font-semibold text-destructive">Failed Subjects</p>
                      {performanceRecords.filter(
                        (record) =>
                          record.studentId === selectedStudent.studentId &&
                          record.status === "failed",
                      ).length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No finalized failed subjects.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {performanceRecords
                            .filter(
                              (record) =>
                                record.studentId === selectedStudent.studentId &&
                                record.status === "failed",
                            )
                            .map((record) => (
                              <div
                                key={record.enrollmentId}
                                className="grid gap-1 rounded-md border border-destructive/30 p-2 text-xs"
                              >
                                <span className="font-medium text-foreground">
                                  {record.subjectCode} - {record.subjectName}
                                </span>
                                <span className="text-muted-foreground">
                                  Units: {record.units ?? "—"} | {record.academicYear} -{" "}
                                  {record.semester} | Faculty:{" "}
                                  {record.facultyName || "Not assigned"}
                                </span>
                                <span className="text-muted-foreground">
                                  Prelim: {record.prelimGrade ?? "—"} | Midterm:{" "}
                                  {record.midtermGrade ?? "—"} | Final: {record.finalGrade ?? "—"} |
                                  Overall: {record.grade ?? "—"} | Finalized
                                </span>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>
                    <div className="space-y-3">
                      {[
                        ["Passed Subjects", "passed"],
                        ["Failed Subjects", "failed"],
                        ["Incomplete Grades", "incomplete"],
                        ["Pending Grades", "pending"],
                        ["No Grade Recorded", "no_grade"],
                      ].map(([categoryLabel, categoryStatus]) => {
                        const categoryRecords = performanceRecords.filter(
                          (record) =>
                            record.studentId === selectedStudent.studentId &&
                            record.status === categoryStatus,
                        );
                        return (
                          <div key={categoryStatus}>
                            <p className="mb-1 text-xs font-semibold text-foreground">
                              {categoryLabel}
                            </p>
                            {categoryRecords.length === 0 ? (
                              <p className="text-xs text-muted-foreground">No records.</p>
                            ) : (
                              <div className="space-y-2">
                                {categoryRecords.map((record) => (
                                  <div
                                    key={record.enrollmentId}
                                    className="grid gap-1 rounded-md border p-2 text-xs"
                                  >
                                    <span className="font-medium text-foreground">
                                      {record.subjectCode} - {record.subjectName} (
                                      {record.academicYear}, {record.semester})
                                    </span>
                                    <span className="text-muted-foreground">
                                      Units: {record.units ?? "—"} | Prelim:{" "}
                                      {record.prelimGrade ?? "—"} | Midterm:{" "}
                                      {record.midtermGrade ?? "—"} | Final:{" "}
                                      {record.finalGrade ?? "—"} | Overall: {record.grade ?? "—"} |
                                      Faculty: {record.facultyName || "Not assigned"}
                                    </span>
                                    <span className="font-medium">
                                      {record.remark} |{" "}
                                      {record.gradeStatus === "finalized"
                                        ? "Finalized"
                                        : record.gradeStatus === "submitted"
                                          ? "Submitted"
                                          : record.gradeStatus === "draft"
                                            ? "Draft"
                                            : "No grade status"}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => {
                  setSelectedStudent(null);
                  setEditMode(false);
                }}
                className="rounded-lg border px-4 py-2 text-sm text-foreground hover:bg-muted"
              >
                Close
              </button>
              {editMode && (
                <button
                  onClick={handleSave}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                >
                  Save Changes
                </button>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
