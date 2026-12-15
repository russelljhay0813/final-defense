import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Search, UserPlus } from "lucide-react";
import {
  assignSubjectOfferings,
  fetchUsers as fetchFacultyUsers,
  fetchSubjectOfferings,
  updateSubjectOffering,
  fetchAcademicMetadata,
  type AcademicMetadata,
} from "@/lib/api";
import type { UserAccount } from "@/lib/api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/dashboard/registrar/faculty")({
  component: RegistrarFaculty,
});

function RegistrarFaculty() {
  const [faculty, setFaculty] = useState<UserAccount[]>([]);
  const [offerings, setOfferings] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [selectedFaculty, setSelectedFaculty] = useState<UserAccount | null>(null);
  const [assignModal, setAssignModal] = useState(false);
  const [selectedOfferingIds, setSelectedOfferingIds] = useState<string[]>([]);
  const [selectedAcademicYear, setSelectedAcademicYear] = useState("");
  const [selectedProgram, setSelectedProgram] = useState("");
  const [selectedYearLevel, setSelectedYearLevel] = useState("");
  const [selectedSemester, setSelectedSemester] = useState("");
  const [selectedSection, setSelectedSection] = useState("");
  const [subjectSearch, setSubjectSearch] = useState("");
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [reassignModal, setReassignModal] = useState(false);
  const [reassignOffering, setReassignOffering] = useState<any | null>(null);
  const [newFacultyId, setNewFacultyId] = useState("");
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [viewingFaculty, setViewingFaculty] = useState<UserAccount | null>(null);
  const [academicMetadata, setAcademicMetadata] = useState<AcademicMetadata | null>(null);
  const [academicYearId, setAcademicYearId] = useState("all");
  const [semesterId, setSemesterId] = useState("all");

  const loadData = async () => {
    try {
      const [f, o] = await Promise.all([
        fetchFacultyUsers("faculty"),
        fetchSubjectOfferings(),
      ]);
      setFaculty(f);
      setOfferings(o);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load faculty assignments");
      setFaculty([]);
      setOfferings([]);
      return;
    }

    try {
      const metadata = await fetchAcademicMetadata();
      setAcademicMetadata(metadata);
      if (metadata.currentContext) {
        const context = metadata.currentContext;
        setAcademicYearId((current) =>
          current === "all" ? context.academicYearId : current,
        );
        setSemesterId((current) => (current === "all" ? context.semesterId : current));
      }
    } catch (err) {
      setAcademicMetadata(null);
      toast.error(err instanceof Error ? err.message : "Failed to load academic term filters");
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const selectedTermOfferings = offerings.filter(
    (o) =>
      o.status === "active" &&
      academicMetadata?.years.some((year) => year.id === o.academicYearId) &&
      academicMetadata?.semesters.some((semester) => semester.id === o.semesterId) &&
      (academicYearId === "all" || o.academicYearId === academicYearId) &&
      (semesterId === "all" || o.semesterId === semesterId),
  );
  const getFacultyOfferings = (facultyId: string) =>
    selectedTermOfferings.filter((o) => o.facultyId === facultyId);
  const getTotalUnits = (facultyId: string) =>
    getFacultyOfferings(facultyId).reduce(
      (sum, o) => sum + (Number.isFinite(Number(o.units)) ? Number(o.units) : 0),
      0,
    );

  const filteredFaculty = faculty.filter((f) => {
    const q = search.toLowerCase();
    const matchSearch =
      `${f.firstName} ${f.lastName}`.toLowerCase().includes(q) ||
      f.userId.toLowerCase().includes(q) ||
      (f.email && f.email.toLowerCase().includes(q));
    return matchSearch;
  });

  const handleAssign = async () => {
    const errors: string[] = [];
    if (!selectedFaculty) {
      errors.push("Select a faculty member before assigning.");
    }
    if (selectedOfferingIds.length === 0) {
      errors.push("Please select at least one subject offering.");
    }
    if (errors.length > 0) {
      setValidationErrors(errors);
      return;
    }

    try {
      const result = await assignSubjectOfferings(
        selectedFaculty!.facultyId || selectedFaculty!.id,
        selectedOfferingIds,
      );
      const facultyName = `${selectedFaculty!.firstName} ${selectedFaculty!.lastName}`;
      toast.success(`${result.totalAssigned} subjects successfully assigned to ${facultyName}.`);
      setAssignModal(false);
      setSelectedFaculty(null);
      setSelectedOfferingIds([]);
      setSelectedAcademicYear("");
      setSelectedProgram("");
      setSelectedYearLevel("");
      setSelectedSemester("");
      setSelectedSection("");
      setSubjectSearch("");
      setValidationErrors([]);
      loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to assign offering");
    }
  };

  const handleReassign = async () => {
    if (!reassignOffering || !newFacultyId) return;
    try {
      const targetFaculty = faculty.find((item) => item.id === newFacultyId);
      await updateSubjectOffering(reassignOffering.id, {
        facultyId: targetFaculty?.facultyId || newFacultyId,
      });
      toast.success("Subject offering reassigned");
      setReassignModal(false);
      setReassignOffering(null);
      setNewFacultyId("");
      loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to reassign offering");
    }
  };

  const openAssignModal = (fac: UserAccount) => {
    setSelectedFaculty(fac);
    setSelectedOfferingIds([]);
    setSelectedAcademicYear("");
    setSelectedProgram("");
    setSelectedYearLevel("");
    setSelectedSemester("");
    setSelectedSection("");
    setSubjectSearch("");
    setValidationErrors([]);
    setAssignModal(true);
  };

  const openReassignModal = (offering: any) => {
    setReassignOffering(offering);
    setNewFacultyId("");
    setReassignModal(true);
  };

  const unassignedOfferings = selectedTermOfferings.filter((o) => !o.facultyId);
  const academicSemesters =
    academicYearId === "all"
      ? (academicMetadata?.semesters ?? [])
      : (academicMetadata?.semesters.filter((semester) => semester.academicYearId === academicYearId) ??
        []);
  const activeYearIds = new Set(academicMetadata?.years.map((year) => year.id) ?? []);
  const availableOfferingPool = offerings.filter(
    (o) => o.status === "active" && activeYearIds.has(o.academicYearId),
  );
  const availableAcademicYears = academicMetadata?.years.map((year) => year.code) ?? [];
  const availablePrograms = Array.from(
    new Set(availableOfferingPool.map((o) => o.programName).filter(Boolean)),
  ).sort();
  const filteredBeforeYear = availableOfferingPool.filter(
    (o) => !selectedAcademicYear || o.academicYearCode === selectedAcademicYear,
  );
  const availableYearLevels = selectedProgram
    ? Array.from(
        new Set(
          filteredBeforeYear
            .filter((o) => o.programName === selectedProgram)
            .map((o) => o.yearLevel)
            .filter(Boolean),
        ),
      ).sort()
    : [];
  const selectedAcademicYearId = academicMetadata?.years.find(
    (year) => year.code === selectedAcademicYear,
  )?.id;
  const availableSemesters = selectedProgram && selectedYearLevel
      ? (academicMetadata?.semesters
          .filter((semester) => semester.academicYearId === selectedAcademicYearId)
          .map((semester) => semester.name) ?? [])
      : [];
  const availableSections = selectedProgram && selectedYearLevel && selectedSemester
    ? Array.from(
        new Set(
          filteredBeforeYear
            .filter(
              (o) =>
                o.programName === selectedProgram &&
                o.yearLevel === selectedYearLevel &&
                o.semesterName === selectedSemester,
            )
            .map((o) => o.sectionName)
            .filter(Boolean),
        ),
      ).sort()
    : [];
  const availableOfferings =
    selectedProgram && selectedYearLevel && selectedSemester
      ? filteredBeforeYear.filter(
          (o) =>
            o.programName === selectedProgram &&
            o.yearLevel === selectedYearLevel &&
            o.semesterName === selectedSemester &&
            (!selectedSection || o.sectionName === selectedSection) &&
            (o.subjectCode.toLowerCase().includes(subjectSearch.toLowerCase()) ||
              o.subjectTitle.toLowerCase().includes(subjectSearch.toLowerCase())),
        )
      : [];
  const selectableOfferings = availableOfferings.filter(
    (o) => !o.facultyId || o.facultyId === selectedFaculty?.facultyId,
  );
  const selectedCount = selectedOfferingIds.length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Faculty Assignment</h1>
        <p className="text-sm text-muted-foreground">
          Manage faculty subject assignments and workloads
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">Total Faculty</p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground">{faculty.length}</p>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">Unassigned Subject Offerings</p>
          <p className="mt-1 font-heading text-2xl font-bold text-warning">
            {unassignedOfferings.length}
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">Active Offerings in Selected Term</p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground">
            {selectedTermOfferings.length}
          </p>
        </div>
      </div>

      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Academic year
          <select
            aria-label="Faculty assignments academic year"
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
            aria-label="Faculty assignments semester"
            value={semesterId}
            onChange={(event) => setSemesterId(event.target.value)}
            className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">All semesters</option>
            {academicSemesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                {academicYearId === "all"
                  ? `${academicMetadata?.years.find((year) => year.id === semester.academicYearId)?.code ?? "Academic year"} - ${semester.name}`
                  : semester.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {!unassignedOnly && (
          <div className="relative max-w-md flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by faculty name or ID..."
              className="w-full rounded-lg border bg-card py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
        )}
        <button
          type="button"
          aria-pressed={unassignedOnly}
          onClick={() => setUnassignedOnly((current) => !current)}
          className={`rounded-lg border px-3 py-2 text-sm font-medium ${unassignedOnly ? "border-accent bg-accent/10 text-accent" : "text-foreground hover:bg-muted"}`}
        >
          {unassignedOnly ? "View Faculty" : `View Unassigned Only (${unassignedOfferings.length})`}
        </button>
      </div>

      {unassignedOnly ? (
        <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
          <table className="w-full min-w-[800px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Subject</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Program</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Year / Section</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Term</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Action</th>
              </tr>
            </thead>
            <tbody>
              {unassignedOfferings.map((offering) => (
                <tr key={offering.id} className="border-b last:border-0">
                  <td className="px-4 py-3">
                    <span className="font-medium">{offering.subjectCode}</span>
                    <span className="ml-2 text-muted-foreground">{offering.subjectTitle}</span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{offering.programName}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {offering.yearLevel} / {offering.sectionName}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {offering.academicYearCode} / {offering.semesterName}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => openReassignModal(offering)}
                      className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
                    >
                      Assign Faculty
                    </button>
                  </td>
                </tr>
              ))}
              {unassignedOfferings.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                    No unassigned active offerings in this term.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
      <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Faculty ID</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Faculty Name
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Department</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Assigned Offerings
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Current Load (Units)
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredFaculty.map((f, i) => {
              const assigned = getFacultyOfferings(f.facultyId || f.id);
              return (
                <motion.tr
                  key={f.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: i * 0.04 }}
                  className="border-b last:border-0 hover:bg-muted/30 transition-colors"
                >
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{f.userId}</td>
                  <td className="px-4 py-3 font-medium text-foreground">
                    {f.firstName} {f.lastName}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{f.program || "—"}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {assigned.length === 0 ? (
                        <span className="text-xs text-muted-foreground">None</span>
                      ) : (
                        <>
                          <span className="text-sm text-foreground">
                            {assigned.length} {assigned.length === 1 ? "Subject" : "Subjects"} Assigned
                          </span>
                          <button
                            type="button"
                            onClick={() => setViewingFaculty(f)}
                            className="text-xs font-medium text-accent hover:underline"
                          >
                            View List
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{getTotalUnits(f.facultyId || f.id)}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <button
                        onClick={() => openAssignModal(f)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:opacity-90"
                      >
                        <UserPlus className="h-3.5 w-3.5" /> Assign
                      </button>
                    </div>
                  </td>
                </motion.tr>
              );
            })}
            {filteredFaculty.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No faculty found
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      <Dialog open={assignModal} onOpenChange={setAssignModal}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Assign Subjects</DialogTitle>
            <DialogDescription>
              Select one or more subject offerings for {selectedFaculty?.firstName} {selectedFaculty?.lastName}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {validationErrors.length > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {validationErrors.map((error) => <p key={error}>{error}</p>)}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Academic Year</Label>
                <Select value={selectedAcademicYear} onValueChange={(value) => { setSelectedAcademicYear(value); setSelectedSection(""); setSelectedOfferingIds([]); }}>
                  <SelectTrigger><SelectValue placeholder="All Academic Years" /></SelectTrigger>
                  <SelectContent>{availableAcademicYears.map((year) => <SelectItem key={year} value={year}>{year}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Program</Label>
                <Select value={selectedProgram} onValueChange={(value) => { setSelectedProgram(value); setSelectedYearLevel(""); setSelectedSemester(""); setSelectedSection(""); setSelectedOfferingIds([]); }}>
                  <SelectTrigger><SelectValue placeholder="Select Program" /></SelectTrigger>
                  <SelectContent>{availablePrograms.map((program) => <SelectItem key={program} value={program}>{program}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Year Level</Label>
                <Select value={selectedYearLevel} onValueChange={(value) => { setSelectedYearLevel(value); setSelectedSemester(""); setSelectedSection(""); setSelectedOfferingIds([]); }}>
                  <SelectTrigger><SelectValue placeholder="Select Year Level" /></SelectTrigger>
                  <SelectContent>{availableYearLevels.map((yearLevel) => <SelectItem key={yearLevel} value={yearLevel}>{yearLevel}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Semester</Label>
                <Select value={selectedSemester} onValueChange={(value) => { setSelectedSemester(value); setSelectedSection(""); setSelectedOfferingIds([]); }}>
                  <SelectTrigger><SelectValue placeholder="Select Semester" /></SelectTrigger>
                  <SelectContent>{availableSemesters.map((semester) => <SelectItem key={semester} value={semester}>{semester}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Section</Label>
                <Select value={selectedSection} onValueChange={(value) => { setSelectedSection(value); setSelectedOfferingIds([]); }}>
                  <SelectTrigger><SelectValue placeholder="All Sections" /></SelectTrigger>
                  <SelectContent>{availableSections.map((section) => <SelectItem key={section} value={section}>{section}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>Subject Offerings ({selectedCount} selected)</Label>
                <div className="flex gap-2">
                  <button type="button" className="text-xs font-medium text-accent hover:underline disabled:opacity-50" disabled={selectableOfferings.length === 0} onClick={() => setSelectedOfferingIds(selectableOfferings.map((o) => o.id))}>Select All</button>
                  <button type="button" className="text-xs font-medium text-muted-foreground hover:underline disabled:opacity-50" disabled={selectedCount === 0} onClick={() => setSelectedOfferingIds([])}>Clear Selection</button>
                </div>
              </div>
              <input className="w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Search by code or title" value={subjectSearch} onChange={(e) => setSubjectSearch(e.target.value)} disabled={!selectedProgram || !selectedYearLevel || !selectedSemester} />
              <div className="max-h-72 overflow-y-auto rounded-lg border">
                {availableOfferings.length > 0 ? availableOfferings.map((o) => {
                  const isAssignedToOther = Boolean(o.facultyId && o.facultyId !== selectedFaculty?.facultyId);
                  return (
                    <label key={o.id} className="flex cursor-pointer gap-3 border-b p-3 last:border-b-0 hover:bg-muted/30">
                      <input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={selectedOfferingIds.includes(o.id)} disabled={isAssignedToOther} onChange={(event) => setSelectedOfferingIds((current) => event.target.checked ? [...current, o.id] : current.filter((id) => id !== o.id))} />
                      <span className="min-w-0 flex-1 text-xs">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-foreground"><span>{o.subjectCode} — {o.subjectTitle}</span><span className="text-muted-foreground">{o.units} units</span></span>
                        <span className="mt-1 block text-muted-foreground">{o.programName} · {o.yearLevel} · {o.semesterName} · Section {o.sectionName}</span>
                        <span className="mt-1 block text-muted-foreground">{o.facultyName ? `Current Faculty: ${o.facultyName}` : "Current Faculty: Unassigned"}</span>
                      </span>
                    </label>
                  );
                }) : <div className="p-4 text-xs text-muted-foreground">{selectedProgram && selectedYearLevel && selectedSemester ? "No subject offerings match the selected filters." : "Select Program, Year Level, and Semester to view valid offerings."}</div>}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignModal(false)}>Cancel</Button>
            <Button onClick={handleAssign} disabled={selectedCount === 0}>Assign Subjects ({selectedCount})</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={reassignModal} onOpenChange={setReassignModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign Faculty to Offering</DialogTitle>
            <DialogDescription>
              Assign {reassignOffering?.subjectCode} to a faculty member.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-1.5">
              <Label>New Faculty</Label>
              <Select value={newFacultyId} onValueChange={setNewFacultyId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select faculty..." />
                </SelectTrigger>
                <SelectContent>
                  {faculty.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.firstName} {f.lastName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReassignModal(false)}>
              Cancel
            </Button>
            <Button onClick={handleReassign} disabled={!newFacultyId}>
              Reassign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(viewingFaculty)}
        onOpenChange={(open) => !open && setViewingFaculty(null)}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              Assigned Offerings — {viewingFaculty?.firstName} {viewingFaculty?.lastName}
            </DialogTitle>
            <DialogDescription>
              Active assignments for the selected academic year and semester.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto rounded-lg border">
            {viewingFaculty &&
            getFacultyOfferings(viewingFaculty.facultyId || viewingFaculty.id).length > 0 ? (
              <ul className="divide-y">
                {getFacultyOfferings(viewingFaculty.facultyId || viewingFaculty.id).map(
                  (offering) => (
                    <li key={offering.id} className="grid gap-1 p-3 text-sm sm:grid-cols-2">
                      <p className="font-medium text-foreground">
                        {offering.subjectCode} — {offering.subjectTitle}
                      </p>
                      <p className="text-muted-foreground">
                        {offering.programName} · {offering.yearLevel} · {offering.sectionName}
                      </p>
                      <p className="text-muted-foreground">
                        {offering.academicYearCode} · {offering.semesterName}
                      </p>
                      <p className="text-muted-foreground">
                        {offering.schedule || "Schedule not set"}
                      </p>
                    </li>
                  ),
                )}
              </ul>
            ) : (
              <p className="p-6 text-center text-sm text-muted-foreground">
                No active offerings assigned.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewingFaculty(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}