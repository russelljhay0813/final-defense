import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Printer, Search } from "lucide-react";
import {
  fetchAcademicMetadata,
  fetchCor,
  fetchEnrollments,
  fetchUsers,
  type AcademicMetadata,
  type CorData,
  type StudentEnrollment,
  type UserAccount,
} from "@/lib/api";
import { RegistrarBreadcrumb } from "@/components/RegistrarBreadcrumb";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getStudentEnrollmentPeriods } from "@/lib/student-enrollment-terms";

export const Route = createFileRoute("/dashboard/registrar/cor")({
  component: RegistrarCor,
});

function RegistrarCor() {
  const [students, setStudents] = useState<UserAccount[]>([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [cor, setCor] = useState<CorData | null>(null);
  const [enrollments, setEnrollments] = useState<StudentEnrollment[]>([]);
  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState("");
  const [selectedSemesterId, setSelectedSemesterId] = useState("");
  const [academicYearOptions, setAcademicYearOptions] = useState<{ id: string; label: string }[]>(
    [],
  );
  const [semesterOptions, setSemesterOptions] = useState<
    { id: string; academicYearId: string; label: string }[]
  >([]);
  const [academicMetadata, setAcademicMetadata] = useState<AcademicMetadata | null>(null);
  const [metadataReady, setMetadataReady] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [periodsLoading, setPeriodsLoading] = useState(false);
  const requestId = useRef(0);
  const activeYearIds = new Set(academicYearOptions.map((year) => year.id));
  const activeSemesterIds = new Set(semesterOptions.map((semester) => semester.id));
  const periods = getStudentEnrollmentPeriods(enrollments).filter(
    (period) =>
      activeYearIds.has(period.academicYearId) && activeSemesterIds.has(period.semesterId),
  );
  const selectedYearPeriods = semesterOptions.filter(
    (period) => period.academicYearId === selectedAcademicYearId,
  );

  useEffect(() => {
    let active = true;
    fetchAcademicMetadata()
      .then((metadata) => {
        if (!active) return;
        setAcademicMetadata(metadata);
        setAcademicYearOptions(metadata.years.map((year) => ({ id: year.id, label: year.name })));
        setSemesterOptions(
          metadata.semesters.map((semester) => ({
            id: semester.id,
            academicYearId: semester.academicYearId,
            label: semester.name,
          })),
        );
        setSelectedAcademicYearId(metadata.currentContext?.academicYearId ?? "");
        setSelectedSemesterId(metadata.currentContext?.semesterId ?? "");
      })
      .catch((err: unknown) => {
        if (active)
          setError(err instanceof Error ? err.message : "Unable to load academic periods.");
      })
      .finally(() => {
        if (active) setMetadataReady(true);
      });
    fetchUsers("student")
      .then(setStudents)
      .catch(() => setStudents([]));
    return () => {
      active = false;
    };
  }, []);

  const loadCor = async () => {
    if (!selectedId) {
      requestId.current += 1;
      setCor(null);
      setError("Select a student.");
      return;
    }
    if (!selectedAcademicYearId || !selectedSemesterId) {
      requestId.current += 1;
      setCor(null);
      setError("Select an available academic year and semester.");
      return;
    }
    const currentRequestId = ++requestId.current;
    setCor(null);
    setLoading(true);
    try {
      const result = await fetchCor(selectedId, {
        academicYearId: selectedAcademicYearId,
        semesterId: selectedSemesterId,
      });
      if (requestId.current !== currentRequestId) return;
      setCor(result);
      setError("");
    } catch (err) {
      if (requestId.current !== currentRequestId) return;
      setCor(null);
      setError(err instanceof Error ? err.message : "Unable to load COR");
    } finally {
      if (requestId.current === currentRequestId) setLoading(false);
    }
  };

  const handleStudentChange = (studentId: string) => {
    const currentRequestId = ++requestId.current;
    setSelectedId(studentId);
    setCor(null);
    setError("");
    setLoading(false);
    setEnrollments([]);
    setSelectedAcademicYearId("");
    setSelectedSemesterId("");
    if (!studentId) {
      setPeriodsLoading(false);
      return;
    }
    setPeriodsLoading(true);
    fetchEnrollments({ studentId })
      .then((result) => {
        if (requestId.current !== currentRequestId) return;
        setEnrollments(result);
        const [latestPeriod] = getStudentEnrollmentPeriods(result).filter(
          (period) =>
            activeYearIds.has(period.academicYearId) && activeSemesterIds.has(period.semesterId),
        );
        if (latestPeriod) {
          setSelectedAcademicYearId(latestPeriod.academicYearId);
          setSelectedSemesterId(latestPeriod.semesterId);
          setError("");
        } else {
          setSelectedAcademicYearId(academicMetadata?.currentContext?.academicYearId ?? "");
          setSelectedSemesterId(academicMetadata?.currentContext?.semesterId ?? "");
          setError("No active enrollment period is available for this student's COR.");
        }
      })
      .catch((err: unknown) => {
        if (requestId.current === currentRequestId) {
          setError(err instanceof Error ? err.message : "Unable to load enrollment periods.");
        }
      })
      .finally(() => {
        if (requestId.current === currentRequestId) setPeriodsLoading(false);
      });
  };

  const handleAcademicYearChange = (academicYearId: string) => {
    requestId.current += 1;
    const firstPeriod = periods.find((period) => period.academicYearId === academicYearId);
    const firstSemester = semesterOptions.find(
      (period) => period.academicYearId === academicYearId,
    );
    setSelectedAcademicYearId(academicYearId);
    setSelectedSemesterId(firstPeriod?.semesterId || firstSemester?.id || "");
    setCor(null);
    setError("");
    setLoading(false);
  };

  const matches = students.filter((student) =>
    `${student.studentId || ""} ${student.firstName || ""} ${student.lastName || ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-6">
      <RegistrarBreadcrumb current="Student COR" />
      <h1 className="font-heading text-xl font-bold">Student Certificate of Registration</h1>
      <div className="grid gap-3 rounded-lg border bg-card p-4 md:grid-cols-[1fr_260px_auto]">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search student ID or name"
        />
        <select
          className="rounded-md border bg-background px-3 py-2 text-sm"
          value={selectedId}
          onChange={(event) => handleStudentChange(event.target.value)}
          disabled={!metadataReady}
        >
          <option value="">Select student</option>
          {matches.map((student) => (
            <option key={student.id} value={student.studentId || ""}>
              {student.studentId} - {student.firstName} {student.lastName}
            </option>
          ))}
        </select>
        <Button onClick={loadCor} disabled={loading || periodsLoading || !selectedSemesterId}>
          <Search className="mr-2 h-4 w-4" />
          {periodsLoading ? "Loading terms..." : loading ? "Loading..." : "View COR"}
        </Button>
        <label className="space-y-1 text-sm font-medium">
          Academic Year
          <select
            aria-label="Academic Year"
            className="w-full rounded-md border bg-background px-3 py-2 font-normal"
            value={selectedAcademicYearId}
            onChange={(event) => handleAcademicYearChange(event.target.value)}
            disabled={academicYearOptions.length === 0 || periodsLoading}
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
            onChange={(event) => {
              requestId.current += 1;
              setSelectedSemesterId(event.target.value);
              setCor(null);
              setError("");
              setLoading(false);
            }}
            disabled={selectedYearPeriods.length === 0 || periodsLoading}
          >
            {selectedYearPeriods.map((period) => (
              <option key={period.id} value={period.id}>
                {period.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {cor && (
        <div className="cor-document rounded-lg border bg-white p-6 text-slate-900">
          <h2 className="mb-5 text-center font-bold text-primary">
            PIAT - Certificate of Registration
          </h2>
          <div className="mb-4 grid gap-2 text-sm sm:grid-cols-2">
            <p>
              <strong>Student:</strong> {cor.student.name}
            </p>
            <p>
              <strong>Student ID:</strong> {cor.student.studentId}
            </p>
            <p>
              <strong>Program:</strong> {cor.academicContext.program}
            </p>
            <p>
              <strong>Year:</strong> {cor.academicContext.yearLevel}
            </p>
            <p>
              <strong>Academic Year:</strong> {cor.academicContext.academicYear}
            </p>
            <p>
              <strong>Semester:</strong> {cor.academicContext.semester}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead className="bg-primary text-white">
                <tr>
                  <th className="border p-2 text-left">Code</th>
                  <th className="border p-2 text-left">Description</th>
                  <th className="border p-2 text-left">Classification</th>
                  <th className="border p-2 text-center">Units</th>
                  <th className="border p-2 text-left">Schedule</th>
                  <th className="border p-2 text-left">Instructor</th>
                  <th className="border p-2 text-left">Section</th>
                </tr>
              </thead>
              <tbody>
                {cor.subjects.map((subject) => (
                  <tr key={subject.enrollmentId}>
                    <td className="border p-2">{subject.subjectCode}</td>
                    <td className="border p-2">{subject.subjectTitle}</td>
                    <td className="border p-2">{subject.classification || "Unclassified"}</td>
                    <td className="border p-2 text-center">{subject.units}</td>
                    <td className="border p-2">{subject.schedule || "TBA"}</td>
                    <td className="border p-2">{subject.facultyName || "Not Assigned"}</td>
                    <td className="border p-2">{subject.sectionName || "Not Assigned"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-right text-sm font-bold">Total Units: {cor.totalUnits}</p>
          <Button className="mt-4 print:hidden" onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" />
            Print
          </Button>
        </div>
      )}
    </div>
  );
}
