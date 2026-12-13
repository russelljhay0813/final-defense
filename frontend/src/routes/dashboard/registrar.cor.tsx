import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Printer, Search } from "lucide-react";
import { fetchCor, fetchUsers, type CorData, type UserAccount } from "@/lib/api";
import { RegistrarBreadcrumb } from "@/components/RegistrarBreadcrumb";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/dashboard/registrar/cor")({
  component: RegistrarCor,
});

function RegistrarCor() {
  const [students, setStudents] = useState<UserAccount[]>([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [cor, setCor] = useState<CorData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    fetchUsers("student")
      .then(setStudents)
      .catch(() => setStudents([]));
  }, []);

  const loadCor = async () => {
    if (!selectedId) {
      requestId.current += 1;
      setCor(null);
      setError("Select a student.");
      return;
    }
    const currentRequestId = ++requestId.current;
    setCor(null);
    setLoading(true);
    try {
      const result = await fetchCor(selectedId);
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
    requestId.current += 1;
    setSelectedId(studentId);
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
        >
          <option value="">Select student</option>
          {matches.map((student) => (
            <option key={student.id} value={student.studentId || ""}>
              {student.studentId} - {student.firstName} {student.lastName}
            </option>
          ))}
        </select>
        <Button onClick={loadCor} disabled={loading}>
          <Search className="mr-2 h-4 w-4" />
          {loading ? "Loading..." : "View COR"}
        </Button>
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
            <table className="w-full min-w-[700px] border-collapse text-xs">
              <thead className="bg-primary text-white">
                <tr>
                  <th className="border p-2 text-left">Code</th>
                  <th className="border p-2 text-left">Description</th>
                  <th className="border p-2 text-center">Units</th>
                  <th className="border p-2 text-left">Schedule</th>
                  <th className="border p-2 text-left">Faculty / Section</th>
                </tr>
              </thead>
              <tbody>
                {cor.subjects.map((subject) => (
                  <tr key={subject.enrollmentId}>
                    <td className="border p-2">{subject.subjectCode}</td>
                    <td className="border p-2">{subject.subjectTitle}</td>
                    <td className="border p-2 text-center">{subject.units}</td>
                    <td className="border p-2">{subject.schedule || "TBA"}</td>
                    <td className="border p-2">
                      {subject.facultyName || "TBA"} / {subject.sectionName || "-"}
                    </td>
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
