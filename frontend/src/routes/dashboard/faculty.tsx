import { createFileRoute, Outlet } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { fetchAcademicMetadata } from "@/lib/api";

export const Route = createFileRoute("/dashboard/faculty")({
  component: FacultyLayout,
});

const TERM_EVENT = "piat:faculty-term-changed";

function FacultyLayout() {
  const [academicYears, setAcademicYears] = useState<{ id: string; code: string; name: string }[]>(
    [],
  );
  const [semesters, setSemesters] = useState<
    { id: string; name: string; academicYearId: string }[]
  >([]);
  const [academicYear, setAcademicYear] = useState(
    typeof window === "undefined" ? "" : localStorage.getItem("piat:faculty-academic-year") || "",
  );
  const [semester, setSemester] = useState(
    typeof window === "undefined" ? "" : localStorage.getItem("piat:faculty-semester") || "",
  );
  const [loadError, setLoadError] = useState("");
  const selectedSemesters = semesters.filter(
    (entry) =>
      entry.academicYearId === academicYears.find((year) => year.code === academicYear)?.id,
  );

  useEffect(() => {
    fetchAcademicMetadata()
      .then((metadata) => {
        setAcademicYears(metadata.years);
        setSemesters(metadata.semesters);
        const latestYear = metadata.years[metadata.years.length - 1];
        const storedYear = metadata.years.find(
          (year) => year.code === localStorage.getItem("piat:faculty-academic-year"),
        );
        const selectedYear = storedYear ?? latestYear;
        const selectedSemester =
          metadata.semesters.find(
            (entry) =>
              entry.id === metadata.currentContext?.semesterId &&
              entry.academicYearId === selectedYear?.id,
          ) ?? metadata.semesters.find((entry) => entry.academicYearId === selectedYear?.id);
        const nextYear = selectedYear?.code ?? "";
        const nextSemester = selectedSemester?.name ?? "";
        setAcademicYear(nextYear);
        setSemester(nextSemester);
        publishTerm(nextYear, nextSemester);
      })
      .catch((error: unknown) => {
        setLoadError(error instanceof Error ? error.message : "Unable to load academic periods.");
      });
  }, []);

  const publishTerm = (nextYear: string, nextSemester: string) => {
    localStorage.setItem("piat:faculty-academic-year", nextYear);
    localStorage.setItem("piat:faculty-semester", nextSemester);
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
            const selectedYear = academicYears.find((year) => year.code === event.target.value);
            const nextSemester =
              semesters.find(
                (entry) => entry.academicYearId === selectedYear?.id && entry.name === semester,
              ) ?? semesters.find((entry) => entry.academicYearId === selectedYear?.id);
            setAcademicYear(event.target.value);
            setSemester(nextSemester?.name ?? "");
            publishTerm(event.target.value, nextSemester?.name ?? "");
          }}
          disabled={!academicYears.length}
        >
          {academicYears.map((year) => (
            <option key={year.id} value={year.code}>
              {year.name}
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
          disabled={!selectedSemesters.length}
        >
          {selectedSemesters.map((value) => (
            <option key={value.id} value={value.name}>
              {value.name}
            </option>
          ))}
        </select>
      </div>
      {loadError && <p className="px-4 py-2 text-sm text-destructive">{loadError}</p>}
      <Outlet />
    </div>
  );
}
