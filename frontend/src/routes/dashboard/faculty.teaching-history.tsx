import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, BookOpen, Calendar, History, Search, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FacultyBreadcrumb } from "@/components/FacultyBreadcrumb";
import {
  fetchAcademicMetadata,
  fetchFacultyOfferings,
  getStoredFacultyTermFilters,
  type SubjectOffering,
} from "@/lib/api";

export const Route = createFileRoute("/dashboard/faculty/teaching-history")({
  component: TeachingHistoryPage,
});

function TeachingHistoryPage() {
  const stored = getStoredFacultyTermFilters();
  const [academicYears, setAcademicYears] = useState<
    Array<{ id: string; code: string; name: string }>
  >([]);
  const [semesters, setSemesters] = useState<
    Array<{ id: string; name: string; academicYearId: string }>
  >([]);
  const [academicYear, setAcademicYear] = useState(stored.academicYear || "");
  const [semester, setSemester] = useState(stored.semester || "");
  const [offerings, setOfferings] = useState<SubjectOffering[]>([]);
  const [search, setSearch] = useState("");
  const [program, setProgram] = useState("");
  const [subject, setSubject] = useState("");
  const [section, setSection] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const selectedSemesters = academicYear
    ? semesters.filter(
        (entry) =>
          entry.academicYearId === academicYears.find((year) => year.code === academicYear)?.id,
      )
    : [...new Map(semesters.map((entry) => [entry.name, entry])).values()];

  useEffect(() => {
    fetchAcademicMetadata()
      .then((metadata) => {
        setAcademicYears(metadata.years);
        setSemesters(metadata.semesters);
        const validYear = metadata.years.find((year) => year.code === stored.academicYear);
        const validSemester = metadata.semesters.find(
          (entry) =>
            entry.name === stored.semester && (!validYear || entry.academicYearId === validYear.id),
        );
        const nextYear = validYear?.code ?? "";
        const nextSemester = validSemester?.name ?? "";
        setAcademicYear(nextYear);
        setSemester(nextSemester);
        if (nextYear) localStorage.setItem("piat:faculty-academic-year", nextYear);
        else localStorage.removeItem("piat:faculty-academic-year");
        if (nextSemester) localStorage.setItem("piat:faculty-semester", nextSemester);
        else localStorage.removeItem("piat:faculty-semester");
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : "Unable to load academic periods.");
      });
  }, [stored.academicYear, stored.semester]);

  const loadOfferings = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setOfferings(await fetchFacultyOfferings({ academicYear, semester }));
    } catch (caught) {
      setOfferings([]);
      setError(caught instanceof Error ? caught.message : "Unable to load teaching history.");
    } finally {
      setLoading(false);
    }
  }, [academicYear, semester]);

  useEffect(() => {
    loadOfferings();
  }, [loadOfferings]);

  useEffect(() => {
    const refresh = () => loadOfferings();
    window.addEventListener("piat:faculty-term-changed", refresh);
    return () => window.removeEventListener("piat:faculty-term-changed", refresh);
  }, [loadOfferings]);

  const filtered = useMemo(() => {
    const normalized = search.trim().toLowerCase();
    return offerings.filter((offering) => {
      const searchable = [
        offering.subjectCode,
        offering.subjectTitle,
        offering.sectionName,
        offering.programName,
        offering.academicYearCode,
        offering.semesterName,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(normalized));
      return (
        (!normalized || searchable) &&
        (!program || offering.programName === program) &&
        (!subject || `${offering.subjectCode} - ${offering.subjectTitle}` === subject) &&
        (!section || offering.sectionName === section)
      );
    });
  }, [offerings, search, program, subject, section]);

  const selectAcademicYear = (value: string) => {
    setAcademicYear(value);
    const year = academicYears.find((entry) => entry.code === value);
    const nextSemester =
      semesters.find((entry) => entry.academicYearId === year?.id && entry.name === semester)
        ?.name ?? (value ? semesters.find((entry) => entry.academicYearId === year?.id)?.name : "");
    setSemester(nextSemester ?? "");
    if (value) localStorage.setItem("piat:faculty-academic-year", value);
    else localStorage.removeItem("piat:faculty-academic-year");
    if (nextSemester) localStorage.setItem("piat:faculty-semester", nextSemester);
    else localStorage.removeItem("piat:faculty-semester");
  };

  const selectSemester = (value: string) => {
    setSemester(value);
    if (value) localStorage.setItem("piat:faculty-semester", value);
    else localStorage.removeItem("piat:faculty-semester");
  };

  const programs = useMemo(
    () => [...new Set(offerings.map((item) => item.programName).filter(Boolean))].sort(),
    [offerings],
  );
  const subjects = useMemo(
    () =>
      [
        ...new Set(
          offerings.map((item) => `${item.subjectCode} - ${item.subjectTitle}`).filter(Boolean),
        ),
      ].sort(),
    [offerings],
  );
  const sections = useMemo(
    () => [...new Set(offerings.map((item) => item.sectionName).filter(Boolean))].sort(),
    [offerings],
  );

  return (
    <div className="space-y-6">
      <FacultyBreadcrumb current="Teaching History" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-primary" />
            <h1 className="font-heading text-xl font-bold">Teaching History</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Review previous subject assignments and finalized class records.
          </p>
        </div>
        <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
          Read-only history
        </span>
      </div>

      <div className="rounded-xl border bg-card p-4">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <label className="text-xs font-medium text-muted-foreground">
            Academic year
            <select
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={academicYear}
              onChange={(event) => selectAcademicYear(event.target.value)}
            >
              <option value="">All academic years</option>
              {academicYears.map((year) => (
                <option key={year.id} value={year.code}>
                  {year.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Semester
            <select
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={semester}
              onChange={(event) => selectSemester(event.target.value)}
            >
              <option value="">All semesters</option>
              {selectedSemesters.map((value) => (
                <option key={value.id} value={value.name}>
                  {value.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Program
            <select
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={program}
              onChange={(event) => setProgram(event.target.value)}
            >
              <option value="">All programs</option>
              {programs.map((value) => (
                <option key={value} value={value || ""}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Subject
            <select
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            >
              <option value="">All subjects</option>
              {subjects.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Section
            <select
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={section}
              onChange={(event) => setSection(event.target.value)}
            >
              <option value="">All sections</option>
              {sections.map((value) => (
                <option key={value} value={value || ""}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Search
            <div className="relative mt-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Subject, section, program..."
                className="w-full rounded-md border bg-background py-2 pl-9 pr-3 text-sm"
              />
            </div>
          </label>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          Loading teaching history...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-8 text-center text-sm text-destructive">
          {error}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border bg-card p-10 text-center">
          <BookOpen className="mx-auto h-10 w-10 text-muted-foreground/30" />
          <p className="mt-3 text-sm text-muted-foreground">
            No teaching assignments found for the selected period.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((offering) => (
            <Link
              key={offering.id}
              to="/dashboard/faculty/subject-details"
              search={{ offeringId: offering.id }}
              className="rounded-xl border bg-card p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-semibold text-primary">{offering.subjectCode}</p>
                  <h2 className="mt-1 font-heading font-bold">{offering.subjectTitle}</h2>
                </div>
                <span className="rounded-full bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">
                  {offering.units ?? 0} units
                </span>
              </div>
              <div className="mt-4 space-y-2 text-xs text-muted-foreground">
                <p>
                  {offering.academicYearCode} / {offering.semesterName}
                </p>
                <p>
                  {offering.programName} · {offering.yearLevel} · {offering.sectionName}
                </p>
                <p className="flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" />
                  {offering.schedule || "TBA"}
                </p>
                <p className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" />
                  {offering.enrolledStudentCount ?? 0} students
                </p>
              </div>
              <div className="mt-4 flex items-center justify-end text-xs font-medium text-primary">
                View roster and records <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
