import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { fetchCor, fetchEnrollments, type CorData, type StudentEnrollment } from "@/lib/api";
import { StudentBreadcrumb } from "@/components/StudentBreadcrumb";
import { Button } from "@/components/ui/button";
import { getStudentEnrollmentPeriods } from "@/lib/student-enrollment-terms";

export const Route = createFileRoute("/dashboard/student/cor")({
  component: StudentCor,
});

function StudentCor() {
  const { user } = useAuth();
  const [data, setData] = useState<CorData | null>(null);
  const [enrollments, setEnrollments] = useState<StudentEnrollment[]>([]);
  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState("");
  const [selectedSemesterId, setSelectedSemesterId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const periods = getStudentEnrollmentPeriods(enrollments);
  const academicYears = [
    ...new Map(
      periods.map((period) => [
        period.academicYearId,
        { id: period.academicYearId, label: period.academicYear },
      ]),
    ).values(),
  ];
  const selectedYearPeriods = periods.filter(
    (period) => period.academicYearId === selectedAcademicYearId,
  );

  useEffect(() => {
    let active = true;
    setData(null);
    setEnrollments([]);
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
    fetchEnrollments({ studentId: user.studentId, status: "enrolled" })
      .then((result) => {
        if (!active) return;
        setEnrollments(result);
        const [latestPeriod] = getStudentEnrollmentPeriods(result);
        if (latestPeriod) {
          setSelectedAcademicYearId(latestPeriod.academicYearId);
          setSelectedSemesterId(latestPeriod.semesterId);
        } else {
          setError("No active enrollment period is available for your COR.");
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
    setSelectedAcademicYearId(academicYearId);
    setSelectedSemesterId(firstPeriod?.semesterId || "");
  };

  return (
    <div className="space-y-4">
      <StudentBreadcrumb current="Certificate of Registration" />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-xl font-bold">Certificate of Registration</h1>
          <p className="text-sm text-muted-foreground">Official view of your current enrollment</p>
        </div>
        {data && (
          <Button className="print:hidden" onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" />
            Print COR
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
            disabled={academicYears.length === 0}
          >
            {academicYears.map((year) => (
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
              <option key={period.semesterId} value={period.semesterId}>
                {period.semester}
              </option>
            ))}
          </select>
        </label>
      </div>
      {loading ? (
        <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          Loading COR...
        </p>
      ) : error ? (
        <p className="rounded-lg border border-destructive/30 p-6 text-sm text-destructive">
          {error}
        </p>
      ) : data ? (
        <div className="cor-document mx-auto max-w-4xl rounded-lg border bg-white p-8 text-slate-900 print:border-0 print:p-4">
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
            <table className="w-full min-w-[700px] border-collapse text-xs">
              <thead className="bg-primary text-white">
                <tr>
                  <th className="border px-3 py-2 text-left">Code</th>
                  <th className="border px-3 py-2 text-left">Description</th>
                  <th className="border px-3 py-2 text-center">Units</th>
                  <th className="border px-3 py-2 text-left">Schedule</th>
                  <th className="border px-3 py-2 text-left">Instructor / Section</th>
                </tr>
              </thead>
              <tbody>
                {data.subjects.map((subject) => (
                  <tr key={subject.enrollmentId}>
                    <td className="border px-3 py-2">{subject.subjectCode}</td>
                    <td className="border px-3 py-2">{subject.subjectTitle}</td>
                    <td className="border px-3 py-2 text-center">{subject.units}</td>
                    <td className="border px-3 py-2">{subject.schedule || "TBA"}</td>
                    <td className="border px-3 py-2">
                      {subject.facultyName || "TBA"} / {subject.sectionName || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-right text-sm font-bold">Total Units: {data.totalUnits}</p>
        </div>
      ) : null}
    </div>
  );
}
