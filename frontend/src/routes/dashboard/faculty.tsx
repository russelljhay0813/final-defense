import { createFileRoute, Outlet } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { fetchAcademicStructure } from "@/lib/api";

export const Route = createFileRoute("/dashboard/faculty")({
  component: FacultyLayout,
});

const TERM_EVENT = "piat:faculty-term-changed";

function FacultyLayout() {
  const [academicYears, setAcademicYears] = useState<string[]>([]);
  const [semesters, setSemesters] = useState<string[]>([]);
  const [academicYear, setAcademicYear] = useState(
    typeof window === "undefined" ? "" : localStorage.getItem("piat:faculty-academic-year") || "",
  );
  const [semester, setSemester] = useState(
    typeof window === "undefined" ? "" : localStorage.getItem("piat:faculty-semester") || "",
  );

  useEffect(() => {
    fetchAcademicStructure()
      .then((structure) => {
        setAcademicYears(structure.academicYears);
        setSemesters(structure.semesters);
        setAcademicYear((current) => current || structure.academicYears[0] || "");
        setSemester((current) => current || structure.semesters[0] || "");
      })
      .catch(() => {
        setAcademicYears([]);
        setSemesters([]);
      });
  }, []);

  const publishTerm = (nextYear: string, nextSemester: string) => {
    if (nextYear) localStorage.setItem("piat:faculty-academic-year", nextYear);
    if (nextSemester) localStorage.setItem("piat:faculty-semester", nextSemester);
    window.dispatchEvent(
      new CustomEvent(TERM_EVENT, {
        detail: { academicYear: nextYear, semester: nextSemester },
      }),
    );
  };

  return (
    <div className="min-w-0">
      <div className="sticky top-0 z-40 flex flex-wrap items-center justify-end gap-2 border-b bg-background px-4 py-2 print:hidden">
        <span className="text-xs font-semibold text-muted-foreground">Academic Term</span>
        <select
          aria-label="Faculty academic year"
          className="rounded-md border bg-card px-2 py-1.5 text-xs"
          value={academicYear}
          onChange={(event) => {
            setAcademicYear(event.target.value);
            publishTerm(event.target.value, semester);
          }}
        >
          <option value="">All years</option>
          {academicYears.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </select>
        <select
          aria-label="Faculty semester"
          className="rounded-md border bg-card px-2 py-1.5 text-xs"
          value={semester}
          onChange={(event) => {
            setSemester(event.target.value);
            publishTerm(academicYear, event.target.value);
          }}
        >
          <option value="">All semesters</option>
          {semesters.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </div>
      <Outlet />
    </div>
  );
}
