import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  fetchAcademicHistory,
  fetchAcademicMetadata,
  fetchCor,
  type AcademicHistoryEntry,
  type CorData,
} from "@/lib/api";
import { StudentBreadcrumb } from "@/components/StudentBreadcrumb";
import { Button } from "@/components/ui/button";
import { getStudentEnrollmentPeriods } from "@/lib/student-enrollment-terms";

export const Route = createFileRoute("/dashboard/student/cor")({
  component: StudentCor,
});

function displayGradeRemark(remarks: string | undefined, grade: number | null | undefined): string {
  if (remarks) return remarks;
  if (grade == null) return "No Grade Recorded";
  return grade >= 75 ? "Passed" : "Failed";
}

function StudentCor() {
  const { user } = useAuth();
  const [data, setData] = useState<CorData | null>(null);
  const [enrollments, setEnrollments] = useState<AcademicHistoryEntry[]>([]);
  const [historyStudent, setHistoryStudent] = useState<{
    studentId: string;
    name: string;
  } | null>(null);
  const [printMode, setPrintMode] = useState<"period" | "history">("period");
  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState("");
  const [selectedSemesterId, setSelectedSemesterId] = useState("");
  const [academicYearOptions, setAcademicYearOptions] = useState<{ id: string; label: string }[]>(
    [],
  );
  const [semesterOptions, setSemesterOptions] = useState<
    { id: string; academicYearId: string; label: string }[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const allPeriods = getStudentEnrollmentPeriods(enrollments);
  const activeYearIds = new Set(academicYearOptions.map((year) => year.id));
  const activeSemesterIds = new Set(semesterOptions.map((semester) => semester.id));
  const periods = allPeriods.filter(
    (period) =>
      activeYearIds.has(period.academicYearId) && activeSemesterIds.has(period.semesterId),
  );
  const selectedYearPeriods = semesterOptions.filter(
    (period) => period.academicYearId === selectedAcademicYearId,
  );
  useEffect(() => {
    let active = true;
    setData(null);
    setEnrollments([]);
    setHistoryStudent(null);
    setSelectedAcademicYearId("");
    setSelectedSemesterId("");
    setError("");
    if (!user?.studentId) {
      setLoading(false);
      return () => {
        active = false;
      };
    }
    setLoading(true);
    Promise.all([fetchAcademicHistory(user.studentId), fetchAcademicMetadata()])
      .then(([history, metadata]) => {
        if (!active) return;
        const validEnrollments = history.enrollments.filter(
          (enrollment) => enrollment.status !== "dropped",
        );
        setAcademicYearOptions(metadata.years.map((year) => ({ id: year.id, label: year.name })));
        setSemesterOptions(
          metadata.semesters.map((semester) => ({
            id: semester.id,
            academicYearId: semester.academicYearId,
            label: semester.name,
          })),
        );
        setEnrollments(validEnrollments);
        setHistoryStudent(history.student);
        const availablePeriods = getStudentEnrollmentPeriods(validEnrollments);
        const activePeriods = availablePeriods.filter(
          (period) =>
            metadata.years.some((year) => year.id === period.academicYearId) &&
            metadata.semesters.some((semester) => semester.id === period.semesterId),
        );
        const currentPeriod = metadata.currentContext
          ? activePeriods.find(
              (period) =>
                period.academicYearId === metadata.currentContext?.academicYearId &&
                period.semesterId === metadata.currentContext?.semesterId,
            )
          : null;
        const selectedPeriod = currentPeriod ?? activePeriods[0];
        if (selectedPeriod) {
          setSelectedAcademicYearId(selectedPeriod.academicYearId);
          setSelectedSemesterId(selectedPeriod.semesterId);
        } else if (metadata.currentContext) {
          setSelectedAcademicYearId(metadata.currentContext.academicYearId);
          setSelectedSemesterId(metadata.currentContext.semesterId);
          setError("No enrollment is available for the selected academic period.");
          setLoading(false);
        } else {
          setError("No enrollment history is available to generate a Certificate of Registration.");
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Unable to load enrollment periods.");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.studentId]);

  useEffect(() => {
    let active = true;
    if (!user?.studentId || !selectedAcademicYearId || !selectedSemesterId) return;
    setLoading(true);
    setData(null);
    setError("");
    fetchCor(user.studentId, {
      academicYearId: selectedAcademicYearId,
      semesterId: selectedSemesterId,
    })
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Unable to load COR");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.studentId, selectedAcademicYearId, selectedSemesterId]);

  const handleAcademicYearChange = (academicYearId: string) => {
    const firstPeriod = periods.find((period) => period.academicYearId === academicYearId);
    const firstSemester = semesterOptions.find(
      (semester) => semester.academicYearId === academicYearId,
    );
    setSelectedAcademicYearId(academicYearId);
    setSelectedSemesterId(firstPeriod?.semesterId || firstSemester?.id || "");
  };

  const year = (value: string) => Number(value.match(/\d{4}/)?.[0] ?? 0);
  const semesterSequence = (value: string) => {
    const normalized = value.toLowerCase();
    if (normalized.includes("first") || normalized.includes("1st")) return 1;
    if (normalized.includes("second") || normalized.includes("2nd")) return 2;
    if (normalized.includes("summer")) return 3;
    return 4;
  };
  const chronologicalPeriods = [...periods].sort(
    (left, right) =>
      year(left.academicYear) - year(right.academicYear) ||
      semesterSequence(left.semester) - semesterSequence(right.semester),
  );
  const selectedPeriodIndex = chronologicalPeriods.findIndex(
    (period) =>
      period.academicYearId === selectedAcademicYearId && period.semesterId === selectedSemesterId,
  );
  const navigatePeriod = (offset: number) => {
    const target = chronologicalPeriods[selectedPeriodIndex + offset];
    if (!target) return;
    setSelectedAcademicYearId(target.academicYearId);
    setSelectedSemesterId(target.semesterId);
  };

  return (
    <div className="space-y-4">
      <StudentBreadcrumb current="Certificate of Registration" />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-xl font-bold">Certificate of Registration</h1>
          <p className="text-sm text-muted-foreground">Official view of your enrolled subjects</p>
        </div>
        {data && (
          <Button className="print:hidden" onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" />
            Print {printMode === "history" ? "Academic History" : "Selected COR"}
          </Button>
        )}
      </div>
      <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium">
          Academic Year
          <select
            aria-label="Academic Year"
            className="w-full rounded-md border bg-background px-3 py-2 font-normal"
            value={selectedAcademicYearId}
            onChange={(event) => handleAcademicYearChange(event.target.value)}
            disabled={academicYearOptions.length === 0}
          >
            {academicYearOptions.map((year) => (
              <option key={year.id} value={year.id}>
                {year.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium">
          Semester
          <select
            aria-label="Semester"
            className="w-full rounded-md border bg-background px-3 py-2 font-normal"
            value={selectedSemesterId}
            onChange={(event) => setSelectedSemesterId(event.target.value)}
            disabled={selectedYearPeriods.length === 0}
          >
            {selectedYearPeriods.map((period) => (
              <option key={period.id} value={period.id}>
                {period.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 print:hidden">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigatePeriod(-1)}
              disabled={selectedPeriodIndex <= 0}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Previous
            </Button>
            <span className="text-xs text-muted-foreground">
              {selectedPeriodIndex >= 0 ? selectedPeriodIndex + 1 : 0} of{" "}
              {chronologicalPeriods.length}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigatePeriod(1)}
              disabled={
                selectedPeriodIndex < 0 || selectedPeriodIndex >= chronologicalPeriods.length - 1
              }
            >
              Next
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="font-medium">Print:</span>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="print-mode"
                checked={printMode === "period"}
                onChange={() => setPrintMode("period")}
              />
              Selected period
            </label>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="print-mode"
                checked={printMode === "history"}
                onChange={() => setPrintMode("history")}
              />
              Academic history
            </label>
          </div>
        </div>
      )}
      {loading ? (
        <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          Loading COR...
        </p>
      ) : error ? (
        <p className="rounded-lg border border-destructive/30 p-6 text-sm text-destructive">
          {error}
        </p>
      ) : data ? (
        <>
          <div
            className={`cor-document mx-auto max-w-4xl rounded-lg border bg-white p-8 text-slate-900 print:border-0 print:p-4 ${printMode === "history" ? "print:hidden" : ""}`}
          >
            <div className="mb-6 border-b-2 border-primary pb-4 text-center">
              <h2 className="text-lg font-bold text-primary">PIAT</h2>
              <p className="text-sm font-semibold">Certificate of Registration</p>
            </div>
            <div className="mb-5 grid gap-3 text-sm sm:grid-cols-2">
              <p>
                <strong>Student:</strong> {data.student.name}
              </p>
              <p>
                <strong>Student ID:</strong> {data.student.studentId}
              </p>
              <p>
                <strong>Program:</strong> {data.academicContext.program}
              </p>
              <p>
                <strong>Year Level:</strong> {data.academicContext.yearLevel}
              </p>
              <p>
                <strong>Academic Year:</strong> {data.academicContext.academicYear}
              </p>
              <p>
                <strong>Semester:</strong> {data.academicContext.semester}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-xs">
                <thead className="bg-primary text-white">
                  <tr>
                    <th className="border px-3 py-2 text-left">Code</th>
                    <th className="border px-3 py-2 text-left">Description</th>
                    <th className="border px-3 py-2 text-left">Classification</th>
                    <th className="border px-3 py-2 text-center">Units</th>
                    <th className="border px-3 py-2 text-left">Schedule</th>
                    <th className="border px-3 py-2 text-left">Instructor</th>
                    <th className="border px-3 py-2 text-left">Section</th>
                  </tr>
                </thead>
                <tbody>
                  {data.subjects.map((subject) => (
                    <tr key={subject.enrollmentId}>
                      <td className="border px-3 py-2">{subject.subjectCode}</td>
                      <td className="border px-3 py-2">{subject.subjectTitle}</td>
                      <td className="border px-3 py-2">
                        {subject.classification || "Unclassified"}
                      </td>
                      <td className="border px-3 py-2 text-center">{subject.units}</td>
                      <td className="border px-3 py-2">{subject.schedule || "TBA"}</td>
                      <td className="border px-3 py-2">{subject.facultyName || "Not Assigned"}</td>
                      <td className="border px-3 py-2">{subject.sectionName || "Not Assigned"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-right text-sm font-bold">Total Units: {data.totalUnits}</p>
          </div>
          <div
            className={`academic-history-document mx-auto max-w-5xl rounded-lg border bg-white p-8 text-slate-900 ${printMode === "period" ? "hidden print:hidden" : ""}`}
          >
            <div className="mb-6 border-b-2 border-primary pb-4 text-center">
              <h2 className="text-lg font-bold text-primary">PIAT</h2>
              <p className="text-sm font-semibold">Academic History</p>
              <p className="mt-1 text-xs">
                {historyStudent?.name} - {historyStudent?.studentId}
              </p>
            </div>
            {[...periods]
              .sort(
                (left, right) =>
                  year(left.academicYear) - year(right.academicYear) ||
                  semesterSequence(left.semester) - semesterSequence(right.semester),
              )
              .map((period) => {
                const periodEnrollments = enrollments.filter(
                  (enrollment) =>
                    enrollment.academicYearId === period.academicYearId &&
                    enrollment.semesterId === period.semesterId &&
                    enrollment.status !== "dropped",
                );
                const periodContext = periodEnrollments[0];
                const periodUnits = periodEnrollments.reduce(
                  (total, enrollment) => total + Number(enrollment.units || 0),
                  0,
                );
                return (
                  <section key={period.key} className="academic-history-section mb-6">
                    <h3 className="mb-1 text-sm font-bold">
                      {period.academicYear} - {period.semester}
                    </h3>
                    <p className="mb-2 text-xs">
                      Program: {periodContext?.programName || "Not Recorded"} | Year Level:{" "}
                      {periodContext?.yearLevel || "Not Recorded"}
                    </p>
                    <table className="academic-history-table w-full border-collapse text-xs">
                      <colgroup>
                        <col style={{ width: "8%" }} />
                        <col style={{ width: "19%" }} />
                        <col style={{ width: "11%" }} />
                        <col style={{ width: "6%" }} />
                        <col style={{ width: "14%" }} />
                        <col style={{ width: "14%" }} />
                        <col style={{ width: "9%" }} />
                        <col style={{ width: "19%" }} />
                      </colgroup>
                      <thead>
                        <tr className="bg-primary text-white">
                          <th className="border px-2 py-2 text-left">Code</th>
                          <th className="border px-2 py-2 text-left">Description</th>
                          <th className="border px-2 py-2 text-left">Classification</th>
                          <th className="border px-2 py-2 text-center">Units</th>
                          <th className="border px-2 py-2 text-left">Instructor</th>
                          <th className="border px-2 py-2 text-left">Section</th>
                          <th className="border px-2 py-2 text-center">Final Grade</th>
                          <th className="border px-2 py-2 text-left">Remarks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {periodEnrollments.map((enrollment) => {
                          const grade =
                            enrollment.gradeStatus && enrollment.gradeStatus !== "draft"
                              ? enrollment
                              : null;
                          const remark =
                            enrollment.status === "completed" || grade
                              ? displayGradeRemark(enrollment.remarks ?? undefined, grade?.grade)
                              : "Pending";
                          const provenanceMarker =
                            enrollment.provenanceMarker &&
                            !enrollment.remarks?.includes(enrollment.provenanceMarker)
                              ? enrollment.provenanceMarker
                              : null;
                          return (
                            <tr key={enrollment.id}>
                              <td className="border px-2 py-2">{enrollment.subjectCode || "-"}</td>
                              <td className="border px-2 py-2">{enrollment.subjectTitle || "-"}</td>
                              <td className="border px-2 py-2">
                                {enrollment.classification || "Unclassified"}
                              </td>
                              <td className="border px-2 py-2 text-center">
                                {enrollment.units ?? 0}
                              </td>
                              <td className="border px-2 py-2">
                                {enrollment.facultyName || "Not Assigned"}
                              </td>
                              <td className="border px-2 py-2">
                                {enrollment.sectionName || "Not Assigned"}
                              </td>
                              <td className="border px-2 py-2 text-center">
                                {grade?.grade != null ? grade.grade.toFixed(2) : "-"}
                              </td>
                              <td className="border px-2 py-2">
                                {remark}
                                {provenanceMarker && (
                                  <div className="mt-1 text-slate-600">
                                    Provenance: {provenanceMarker}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <p className="mt-1 text-right text-xs font-bold">Total Units: {periodUnits}</p>
                  </section>
                );
              })}
            <p className="mt-4 border-t pt-3 text-xs text-slate-600">
              Historical record - not a current Certificate of Registration.
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
