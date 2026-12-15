import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useState, useEffect } from "react";
import { BookOpen, ChevronDown, ChevronRight, Plus, Search, X } from "lucide-react";
import { motion } from "framer-motion";
import { useSubjects, YEAR_LEVELS } from "@/lib/subjects-store";
import {
  createSubject,
  createSubjectOffering,
  fetchAcademicMetadata,
  fetchAcademicStructure,
  fetchSubjectOfferings,
  type AcademicMetadata,
  type AcademicStructure,
} from "@/lib/api";
import { fetchUsers, fetchPrograms } from "@/lib/api";
import type { UserAccount } from "@/lib/api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RegistrarBreadcrumb } from "@/components/RegistrarBreadcrumb";

export const Route = createFileRoute("/dashboard/registrar/subjects")({
  component: RegistrarSubjects,
});

function RegistrarSubjects() {
  const subjects = useSubjects(); // global subjects
  const [offerings, setOfferings] = useState<any[]>([]);
  const [facultyUsers, setFacultyUsers] = useState<UserAccount[]>([]);
  const [programs, setPrograms] = useState<string[]>([]);
  const [academicStructure, setAcademicStructure] = useState<AcademicStructure>({
    academicYears: [],
    yearLevels: [],
    semesters: [],
  });
  const [academicMetadata, setAcademicMetadata] = useState<AcademicMetadata | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [programFilter, setProgramFilter] = useState("All");
  const [yearFilter, setYearFilter] = useState("All");
  const [semesterFilter, setSemesterFilter] = useState("All");
  const [facultySearch, setFacultySearch] = useState("");
  const [subjectSearch, setSubjectSearch] = useState("");
  const [openSubjects, setOpenSubjects] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [newSubject, setNewSubject] = useState({
    code: "",
    title: "",
    units: "3",
    schedule: "",
    room: "",
    program: "",
    yearLevel: "",
    semester: "",
    facultyId: "",
    academicYear: "",
  });
  const yearLevels = academicStructure.yearLevels.length
    ? academicStructure.yearLevels
    : YEAR_LEVELS;
  const selectedAcademicYear = academicMetadata?.years.find(
    (year) => year.id === newSubject.academicYear,
  );
  const semesters =
    academicMetadata?.semesters.filter(
      (semester) => semester.academicYearId === selectedAcademicYear?.id,
    ) ?? [];

  useEffect(() => {
    const loadFaculty = async () => {
      const allUsers = await fetchUsers("faculty");
      setFacultyUsers(allUsers);
    };
    const loadPrograms = async () => {
      try {
        const [programData, structureData] = await Promise.all([
          fetchPrograms(),
          fetchAcademicStructure(),
        ]);
        const metadata = await fetchAcademicMetadata();
        setPrograms(programData);
        setAcademicStructure(structureData);
        setAcademicMetadata(metadata);
      } catch {
        setPrograms([]);
        setAcademicStructure({ academicYears: [], yearLevels: [], semesters: [] });
      }
    };
    loadFaculty();
    loadPrograms();
  }, []);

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

  useEffect(() => {
    if (academicStructure.yearLevels.length && !newSubject.yearLevel) {
      setNewSubject((prev) => ({ ...prev, yearLevel: academicStructure.yearLevels[0] }));
    }
    const latestYear = academicMetadata?.years[academicMetadata.years.length - 1];
    if (latestYear && !newSubject.academicYear) {
      setNewSubject((prev) => ({ ...prev, academicYear: latestYear.id }));
    }
    const selectedYear = academicMetadata?.years.find(
      (year) => year.id === newSubject.academicYear,
    );
    const firstSemester = academicMetadata?.semesters.find(
      (semester) => semester.academicYearId === selectedYear?.id,
    );
    if (firstSemester && !newSubject.semester) {
      setNewSubject((prev) => ({ ...prev, semester: firstSemester.id }));
    }
  }, [academicStructure, academicMetadata, newSubject.yearLevel, newSubject.semester, newSubject.academicYear]);

  const filteredOfferings = offerings.filter((o) => {
    const matchProgram = programFilter === "All" || o.programName === programFilter;
    const matchYear = yearFilter === "All" || o.yearLevel === yearFilter;
    const matchSemester = semesterFilter === "All" || o.semesterName === semesterFilter;
    const query = subjectSearch.trim().toLowerCase();
    const matchSearch =
      !query ||
      `${o.subjectCode || ""} ${o.subjectTitle || ""} ${o.programName || ""} ${o.facultyName || ""}`
        .toLowerCase()
        .includes(query);
    return matchProgram && matchYear && matchSemester && matchSearch;
  });

  const groupedOfferings = filteredOfferings.reduce<Record<string, any[]>>((groups, offering) => {
    const key = offering.subjectId || `${offering.subjectCode}:${offering.subjectTitle}`;
    (groups[key] ||= []).push(offering);
    return groups;
  }, {});
  const groupedEntries = Object.entries(groupedOfferings);
  const totalPages = Math.max(1, Math.ceil(groupedEntries.length / pageSize));
  const pagedGroups = groupedEntries.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => {
    setPage(1);
  }, [subjectSearch, programFilter, yearFilter, semesterFilter, pageSize]);

  const clearFilters = () => {
    setProgramFilter("All");
    setYearFilter("All");
    setSemesterFilter("All");
    setSubjectSearch("");
  };

  const formatSchedule = (schedule?: string) => {
    if (!schedule || schedule.trim().toUpperCase().startsWith("TBA")) return "Schedule TBA";
    const timeMatch = schedule.match(
      /(\d{1,2}):(\d{2})\s*(AM|PM)?\s*[-–]\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i,
    );
    if (!timeMatch) return schedule.replace(/\s+/g, " ").trim();
    const formatTime = (hour: string, minute: string, meridiem?: string) => {
      let h = Number(hour);
      const normalizedMeridiem = meridiem?.toUpperCase() || (h >= 12 ? "PM" : "AM");
      if (h === 0) h = 12;
      if (h > 12) h -= 12;
      return `${h}:${minute} ${normalizedMeridiem}`;
    };
    const days = schedule.match(/^(MWF|TTH|[MTWF]{1,5})(?=\s|·)/i)?.[1]?.toUpperCase();
    const start = formatTime(timeMatch[1], timeMatch[2], timeMatch[3]);
    const end = formatTime(timeMatch[4], timeMatch[5], timeMatch[6]);
    return `${days ? `${days} · ` : ""}${start}–${end}`;
  };

  const filteredFaculty = facultyUsers.filter((f) => {
    const q = facultySearch.toLowerCase();
    return (
      `${f.firstName} ${f.lastName}`.toLowerCase().includes(q) || f.email.toLowerCase().includes(q)
    );
  });

  const handleCreateSubject = async () => {
    if (!newSubject.code || !newSubject.title) {
      toast.error("Subject code and title are required");
      return;
    }

    try {
      // 1. Create the global subject
      const subject = await createSubject({
        code: newSubject.code,
        title: newSubject.title,
        units: Number(newSubject.units),
      });
      // 2. Create a subject offering for the selected academic year/semester
      const faculty = facultyUsers.find((f) => f.id === newSubject.facultyId);
      await createSubjectOffering({
        subjectId: subject.id,
        academicYearId: newSubject.academicYear,
        semesterId: newSubject.semester,
        sectionId: null, // we might need to assign a section
        facultyId: newSubject.facultyId || undefined,
        schedule: newSubject.schedule,
        room: newSubject.room,
      });
      toast.success("Subject offering created");
      setShowCreateModal(false);
      setNewSubject({
        code: "",
        title: "",
        units: "3",
        schedule: "",
        room: "",
        program: "",
        yearLevel: "",
        semester: "",
        facultyId: "",
        academicYear: "",
      });
      // Refresh offerings
      const data = await fetchSubjectOfferings();
      setOfferings(data);
    } catch (err: any) {
      toast.error(err?.message || "Failed to create subject offering");
    }
  };

  return (
    <div className="space-y-6">
      <RegistrarBreadcrumb current="Subject Offerings" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-bold text-foreground">Subject Offerings</h1>
          <p className="text-sm text-muted-foreground">
            Create and manage subject offerings organized by program, year level, and semester
          </p>
        </div>
        <Button onClick={() => setShowCreateModal(true)}>
          <Plus className="h-4 w-4 mr-2" /> Create Subject
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={subjectSearch}
            onChange={(event) => setSubjectSearch(event.target.value)}
            placeholder="Search code, title, program..."
            className="pl-9 pr-9"
          />
          {subjectSearch && (
            <button
              type="button"
              onClick={() => setSubjectSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <Select value={programFilter} onValueChange={setProgramFilter}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Filter by Program" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="All">All Programs</SelectItem>
            {programs.map((p) => (
              <SelectItem key={p} value={p}>
                {p}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={yearFilter} onValueChange={setYearFilter}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Filter by Year" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="All">All Years</SelectItem>
            {academicStructure.yearLevels.map((y) => (
              <SelectItem key={y} value={y}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={semesterFilter} onValueChange={setSemesterFilter}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Filter by Semester" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="All">All Semesters</SelectItem>
            {academicMetadata?.semesters.map((s) => (
              <SelectItem key={s.id} value={s.name}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(programFilter !== "All" ||
          yearFilter !== "All" ||
          semesterFilter !== "All" ||
          subjectSearch) && (
          <Button variant="outline" size="sm" onClick={clearFilters}>
            Clear Filters
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Code</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Title</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Units</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Enrolled Students
              </th>
            </tr>
          </thead>
          <tbody>
            {pagedGroups.map(([subjectKey, subjectOfferings], i) => {
              const subject = subjectOfferings[0];
              const enrolledStudentCount = Math.max(
                0,
                ...subjectOfferings.map((offering) =>
                  Number(offering.enrolledStudentCount || 0),
                ),
              );
              const isOpen = openSubjects.has(subjectKey);
              return (
                <Fragment key={subjectKey}>
                  <motion.tr
                    key={subjectKey}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: i * 0.04 }}
                    className="border-b hover:bg-muted/30"
                  >
                    <td className="px-4 py-3 font-mono text-xs font-medium text-foreground">
                      {subject.subjectCode}
                    </td>
                    <td className="px-4 py-3 font-medium text-foreground">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenSubjects((current) => {
                            const next = new Set(current);
                            if (next.has(subjectKey)) {
                              next.delete(subjectKey);
                            } else {
                              next.add(subjectKey);
                            }
                            return next;
                          })
                        }
                        className="flex items-center gap-2 text-left"
                      >
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                        {subject.subjectTitle}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{subject.units}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {enrolledStudentCount}{" "}
                      {enrolledStudentCount === 1 ? "student" : "students"}
                    </td>
                  </motion.tr>
                  {isOpen &&
                    subjectOfferings.map((o) => (
                      <tr key={o.id} className="border-b bg-muted/20 last:border-0">
                        <td className="px-4 py-3" />
                        <td className="px-4 py-3" colSpan={3}>
                          <div className="grid gap-2 text-xs text-muted-foreground md:grid-cols-2 xl:grid-cols-5">
                            <span>
                              <strong className="text-foreground">Program:</strong>{" "}
                              {o.programName || "—"}
                            </span>
                            <span>
                              <strong className="text-foreground">Year:</strong>{" "}
                              {o.yearLevel || "—"}
                            </span>
                            <span>
                              <strong className="text-foreground">Semester:</strong>{" "}
                              {o.semesterName || "—"}
                            </span>
                            <span>
                              <strong className="text-foreground">Faculty:</strong>{" "}
                              {o.facultyName || "Unassigned"}
                            </span>
                            <span>
                              <strong className="text-foreground">Schedule:</strong>{" "}
                              {formatSchedule(o.schedule)}
                            </span>
                            <span>
                              <strong className="text-foreground">Room:</strong> {o.room || "TBA"}
                            </span>
                            <span>
                              <strong className="text-foreground">Section:</strong>{" "}
                              {o.sectionName || "—"}
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                </Fragment>
              );
            })}
            {groupedEntries.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-muted-foreground">
                  {offerings.length === 0
                    ? "No subject offerings are available."
                    : "No offerings match the current search and filters."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {groupedEntries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Page {page} of {totalPages} · {groupedEntries.length} subject groups
          </p>
          <div className="flex items-center gap-2">
            <Select value={String(pageSize)} onValueChange={(value) => setPageSize(Number(value))}>
              <SelectTrigger className="w-24">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="10">10 / page</SelectItem>
                <SelectItem value="25">25 / page</SelectItem>
                <SelectItem value="50">50 / page</SelectItem>
              </SelectContent>
            </Select>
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

      <Dialog open={showCreateModal} onOpenChange={setShowCreateModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Subject Offering</DialogTitle>
            <DialogDescription>
              Create a subject offering that will be assigned to students and faculty
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="code">Subject Code</Label>
                <Input
                  id="code"
                  placeholder="e.g., CS 101"
                  value={newSubject.code}
                  onChange={(e) => setNewSubject({ ...newSubject, code: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="title">Subject Title</Label>
                <Input
                  id="title"
                  placeholder="e.g., Introduction to Computing"
                  value={newSubject.title}
                  onChange={(e) => setNewSubject({ ...newSubject, title: e.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="units">Units</Label>
                <Input
                  id="units"
                  type="number"
                  min="1"
                  max="6"
                  value={newSubject.units}
                  onChange={(e) => setNewSubject({ ...newSubject, units: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="schedule">Schedule</Label>
                <Input
                  id="schedule"
                  placeholder="MWF 8:00-9:00 AM"
                  value={newSubject.schedule}
                  onChange={(e) => setNewSubject({ ...newSubject, schedule: e.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="program">Program</Label>
                <Select
                  value={newSubject.program}
                  onValueChange={(v) => setNewSubject({ ...newSubject, program: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select program..." />
                  </SelectTrigger>
                  <SelectContent>
                    {programs.map((p) => (
                      <SelectItem key={p} value={p}>
                        {p}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="yearLevel">Year Level</Label>
                <Select
                  value={newSubject.yearLevel}
                  onValueChange={(v) => setNewSubject({ ...newSubject, yearLevel: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select year..." />
                  </SelectTrigger>
                  <SelectContent>
                    {yearLevels.map((y) => (
                      <SelectItem key={y} value={y}>
                        {y}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="semester">Semester</Label>
                <Select
                  value={newSubject.semester}
                  onValueChange={(v) => setNewSubject({ ...newSubject, semester: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select semester..." />
                  </SelectTrigger>
                  <SelectContent>
                    {semesters.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="academicYear">Academic Year</Label>
                <Select
                  value={newSubject.academicYear}
                  onValueChange={(v) => {
                    const firstSemester = academicMetadata?.semesters.find(
                      (semester) => semester.academicYearId === v,
                    );
                    setNewSubject({
                      ...newSubject,
                      academicYear: v,
                      semester: firstSemester?.id ?? "",
                    });
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select academic year..." />
                  </SelectTrigger>
                  <SelectContent>
                    {academicMetadata?.years.map((year) => (
                      <SelectItem key={year.id} value={year.id}>
                        {year.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="faculty">Assigned Faculty</Label>
              <Select
                value={newSubject.facultyId}
                onValueChange={(v) => setNewSubject({ ...newSubject, facultyId: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Search faculty..." />
                </SelectTrigger>
                <SelectContent className="max-h-60">
                  <div className="p-2">
                    <div className="relative">
                      <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                      <input
                        className="w-full rounded-md border bg-background pl-8 pr-2 py-1 text-xs"
                        placeholder="Search..."
                        value={facultySearch}
                        onChange={(e) => setFacultySearch(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                  </div>
                  {filteredFaculty.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.firstName} {f.lastName}
                    </SelectItem>
                  ))}
                  {filteredFaculty.length === 0 && (
                    <div className="p-2 text-xs text-muted-foreground">No faculty found</div>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="room">Room</Label>
              <Input
                id="room"
                placeholder="Room 201"
                value={newSubject.room}
                onChange={(e) => setNewSubject({ ...newSubject, room: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreateModal(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreateSubject}>Create Subject</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
