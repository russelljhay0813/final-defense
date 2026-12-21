import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronRight, Plus, Pencil, Trash2, X } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { RegistrarBreadcrumb } from "@/components/RegistrarBreadcrumb";
import { motion } from "framer-motion";
import {
  fetchAcademicStructure,
  type AcademicStructure,
  fetchProgramsDetailed,
  createProgram,
  updateProgramApi,
  deleteProgramApi,
  archiveProgramApi,
  fetchCurriculum,
  fetchSubjects,
  type Subject,
  createCurriculumItems,
  deleteCurriculumItem,
  updateCurriculumItem,
} from "@/lib/api";
import { YEAR_LEVELS, SEMESTERS } from "@/lib/subjects-store";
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
import { toast } from "sonner";

export const Route = createFileRoute("/dashboard/registrar/curriculum")({
  component: RegistrarCurriculum,
});

function RegistrarCurriculum() {
  const subjectsPerPage = 6;
  const [programs, setPrograms] = useState<any[]>([]);
  const [curriculum, setCurriculum] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectsLoading, setSubjectsLoading] = useState(false);
  const [subjectsError, setSubjectsError] = useState("");
  const [academicStructure, setAcademicStructure] = useState<AcademicStructure>({
    academicYears: [],
    yearLevels: [],
    semesters: [],
  });
  const [showProgramModal, setShowProgramModal] = useState(false);
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [subjectPickerOpen, setSubjectPickerOpen] = useState(false);
  const [subjectSearch, setSubjectSearch] = useState("");
  const [subjectPage, setSubjectPage] = useState(0);
  const [selectedProgram, setSelectedProgram] = useState<any | null>(null);
  const [programForm, setProgramForm] = useState({ name: "", description: "" });
  const [subjectForm, setSubjectForm] = useState({
    yearLevel: "",
    semester: "",
    subjectIds: [] as string[],
    classification: "" as "" | "Major" | "Minor" | "Unclassified",
  });
  const [openSemesters, setOpenSemesters] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [classificationFilter, setClassificationFilter] = useState("All");
  const [editingCurriculumId, setEditingCurriculumId] = useState<string | null>(null);

  const loadPrograms = async () => {
    try {
      const data = await fetchProgramsDetailed();
      setPrograms(Array.isArray(data) ? data : []);
    } catch {
      setPrograms([]);
    }
  };

  const loadCurriculum = async () => {
    try {
      const data = await fetchCurriculum();
      setCurriculum(Array.isArray(data) ? data : []);
    } catch {
      setCurriculum([]);
    }
  };

  const loadSubjects = async () => {
    setSubjectsLoading(true);
    setSubjectsError("");
    try {
      const data = await fetchSubjects();
      setSubjects(data);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load subjects";
      setSubjectsError(message);
      toast.error(message);
    } finally {
      setSubjectsLoading(false);
    }
  };

  useEffect(() => {
    loadPrograms();
    loadCurriculum();
    loadSubjects();
    fetchAcademicStructure()
      .then((structure) => setAcademicStructure(structure))
      .catch(() => setAcademicStructure({ academicYears: [], yearLevels: [], semesters: [] }));
  }, []);

  useEffect(() => {
    if (academicStructure.yearLevels.length && !subjectForm.yearLevel) {
      setSubjectForm((prev) => ({ ...prev, yearLevel: academicStructure.yearLevels[0] }));
    }
    if (academicStructure.semesters.length && !subjectForm.semester) {
      setSubjectForm((prev) => ({ ...prev, semester: academicStructure.semesters[0] }));
    }
  }, [academicStructure, subjectForm.yearLevel, subjectForm.semester]);

  const handleCreateProgram = async () => {
    if (!programForm.name) return toast.error("Program name is required");
    try {
      await createProgram(programForm);
      toast.success("Program created");
      setShowProgramModal(false);
      setProgramForm({ name: "", description: "" });
      loadPrograms();
    } catch (err: any) {
      toast.error(err?.message || "Failed to create program");
    }
  };

  const handleUpdateProgram = async () => {
    if (!selectedProgram || !programForm.name) return;
    try {
      await updateProgramApi(selectedProgram.id, programForm);
      toast.success("Program updated");
      setShowProgramModal(false);
      setSelectedProgram(null);
      setProgramForm({ name: "", description: "" });
      loadPrograms();
    } catch (err: any) {
      toast.error(err?.message || "Failed to update program");
    }
  };

  const handleArchiveProgram = async (id: string) => {
    if (!confirm("Delete this unused program, or archive it if it has academic history?")) return;
    try {
      await deleteProgramApi(id);
      toast.success("Program deleted");
      loadPrograms();
    } catch (err: any) {
      if (String(err?.message || "").includes("academic dependencies")) {
        if (!confirm("This program has academic dependencies. Archive it instead?")) return;
        await archiveProgramApi(id);
        toast.success("Program archived");
        loadPrograms();
      } else {
        toast.error(err?.message || "Failed to delete or archive program");
      }
    }
  };

  const handleAddSubject = async () => {
    if (!selectedProgram || subjectForm.subjectIds.length === 0) {
      return toast.error("Select at least one subject from the subject list");
    }
    if (subjectForm.classification !== "Major" && subjectForm.classification !== "Minor") {
      return toast.error("Choose Major or Minor classification");
    }
    try {
      const payload = {
        programId: selectedProgram.id,
        yearLevel: subjectForm.yearLevel || yearLevels[0],
        semester: subjectForm.semester || semesters[0],
        classification: subjectForm.classification,
      };
      if (editingCurriculumId) {
        await updateCurriculumItem(editingCurriculumId, {
          ...payload,
          subjectId: subjectForm.subjectIds[0],
        });
        toast.success("Curriculum subject updated");
      } else {
        await createCurriculumItems({ ...payload, subjectIds: subjectForm.subjectIds });
        toast.success(
          `${subjectForm.subjectIds.length} ${
            subjectForm.subjectIds.length === 1 ? "subject added" : "subjects added"
          } to curriculum`,
        );
      }
      setShowSubjectModal(false);
      setSubjectForm({
        yearLevel: yearLevels[0],
        semester: semesters[0],
        subjectIds: [],
        classification: "",
      });
      loadCurriculum();
      setEditingCurriculumId(null);
    } catch (err: any) {
      toast.error(err?.message || "Failed to add subject");
    }
  };

  const handleRemoveSubject = async (id: string) => {
    if (!confirm("Remove this subject from curriculum?")) return;
    try {
      await deleteCurriculumItem(id);
      toast.success("Subject removed");
      loadCurriculum();
    } catch (err: any) {
      toast.error(err?.message || "Failed to remove subject");
    }
  };

  const openEditProgram = (program: any) => {
    setSelectedProgram(program);
    setProgramForm({ name: program.name, description: program.description || "" });
    setShowProgramModal(true);
  };

  const allYearLevels = academicStructure.yearLevels.length
    ? academicStructure.yearLevels
    : YEAR_LEVELS;
  const yearLevels =
    selectedProgram?.durationYears != null
      ? allYearLevels.filter((year) => {
          const numericYear = Number(String(year).match(/\d+/)?.[0] || 0);
          return numericYear > 0 && numericYear <= Number(selectedProgram.durationYears);
        })
      : allYearLevels;
  const semesters = academicStructure.semesters.length ? academicStructure.semesters : SEMESTERS;
  const availableSubjects = subjects.filter(
    (subject) =>
      subjectForm.subjectIds.includes(subject.id) ||
      !curriculum.some(
        (entry) =>
          entry.id !== editingCurriculumId &&
          entry.programId === selectedProgram?.id &&
          entry.yearLevel === (subjectForm.yearLevel || yearLevels[0]) &&
          entry.semester === (subjectForm.semester || semesters[0]) &&
          entry.subjectId === subject.id,
      ),
  );
  const selectedSubject = subjects.find((subject) => subject.id === subjectForm.subjectIds[0]);
  const normalizedSubjectSearch = subjectSearch.trim().toLowerCase();
  const matchingSubjects = availableSubjects.filter(
    (subject) =>
      !normalizedSubjectSearch ||
      subject.code.toLowerCase().includes(normalizedSubjectSearch) ||
      subject.title.toLowerCase().includes(normalizedSubjectSearch),
  );
  const subjectPageCount = Math.max(1, Math.ceil(matchingSubjects.length / subjectsPerPage));
  const currentSubjectPage = Math.min(subjectPage, subjectPageCount - 1);
  const pagedSubjects = matchingSubjects.slice(
    currentSubjectPage * subjectsPerPage,
    (currentSubjectPage + 1) * subjectsPerPage,
  );

  return (
    <div className="space-y-6">
      <RegistrarBreadcrumb current="Programs & Curriculum" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-bold text-foreground">Programs & Curriculum</h1>
          <p className="text-sm text-muted-foreground">
            Manage academic programs and curriculum subjects
          </p>
        </div>
        <Button
          onClick={() => {
            setSelectedProgram(null);
            setProgramForm({ name: "", description: "" });
            setShowProgramModal(true);
          }}
        >
          <Plus className="h-4 w-4 mr-2" /> Create Program
        </Button>
      </div>
      <div className="max-w-md">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search subject code or title"
          aria-label="Search curriculum"
        />
      </div>
      <div className="max-w-xs space-y-1.5">
        <Label htmlFor="curriculum-classification-filter">Classification</Label>
        <Select value={classificationFilter} onValueChange={setClassificationFilter}>
          <SelectTrigger id="curriculum-classification-filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="All">All subjects</SelectItem>
            <SelectItem value="Major">Major</SelectItem>
            <SelectItem value="Minor">Minor</SelectItem>
            <SelectItem value="Unclassified">Unclassified</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {programs.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card p-10 text-center">
          <p className="text-sm text-muted-foreground">No programs available</p>
        </div>
      ) : (
        <div className="space-y-6">
          {programs.map((program) => {
            const normalizedSearch = search.trim().toLowerCase();
            const programCurriculum = curriculum.filter(
              (c) =>
                c.programId === program.id &&
                (classificationFilter === "All" ||
                  (classificationFilter === "Unclassified"
                    ? !c.classification
                    : c.classification === classificationFilter)) &&
                (!normalizedSearch ||
                  c.subjectCode?.toLowerCase().includes(normalizedSearch) ||
                  c.subjectTitle?.toLowerCase().includes(normalizedSearch)),
            );
            return (
              <div key={program.id} className="rounded-xl border bg-card p-5 shadow-sm">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-heading text-base font-semibold text-foreground">
                    {program.name}
                  </h2>
                  <div className="flex gap-2">
                    <button
                      onClick={() => openEditProgram(program)}
                      className="rounded-lg border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <Pencil className="h-3.5 w-3.5 inline mr-1" /> Edit
                    </button>
                    <button
                      onClick={() => handleArchiveProgram(program.id)}
                      className="rounded-lg bg-destructive/10 px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/20"
                    >
                      <Trash2 className="h-3.5 w-3.5 inline mr-1" /> Delete / Archive
                    </button>
                  </div>
                </div>
                {program.description && (
                  <p className="text-xs text-muted-foreground mb-4">{program.description}</p>
                )}
                <div className="space-y-4">
                  {yearLevels.map((year) => (
                    <div key={year}>
                      <h3 className="text-sm font-medium text-accent mb-2">{year}</h3>
                      <div className="space-y-3">
                        {semesters.map((sem) => {
                          const semesterSubjects = programCurriculum.filter(
                            (c) => c.yearLevel === year && c.semester === sem,
                          );
                          const semesterKey = `${program.id}:${year}:${sem}`;
                          const isOpen =
                            openSemesters.has(semesterKey) ||
                            (semesterSubjects.length > 0 &&
                              !openSemesters.has(`closed:${semesterKey}`));
                          return (
                            <Collapsible
                              key={sem}
                              open={isOpen}
                              onOpenChange={(open) =>
                                setOpenSemesters((current) => {
                                  const next = new Set(current);
                                  if (open) {
                                    next.add(semesterKey);
                                    next.delete(`closed:${semesterKey}`);
                                  } else {
                                    next.delete(semesterKey);
                                    next.add(`closed:${semesterKey}`);
                                  }
                                  return next;
                                })
                              }
                              className="ml-4 rounded-lg border border-border/70 px-3"
                            >
                              <div className="flex items-center justify-between gap-2 py-2">
                                <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-medium text-muted-foreground">
                                  {isOpen ? (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  )}
                                  <span>{sem}</span>
                                  <span className="rounded-full bg-muted px-2 py-0.5">
                                    {semesterSubjects.length}{" "}
                                    {semesterSubjects.length === 1 ? "subject" : "subjects"}
                                  </span>
                                </CollapsibleTrigger>
                              </div>
                              <CollapsibleContent className="pb-3">
                                <div className="mb-3 flex justify-end">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      setSelectedProgram(program);
                                      setEditingCurriculumId(null);
                                      setSubjectForm({
                                        ...subjectForm,
                                        yearLevel: year,
                                        semester: sem,
                                        subjectIds: [],
                                        classification: "",
                                      });
                                      setShowSubjectModal(true);
                                    }}
                                  >
                                    <Plus className="h-3.5 w-3.5" /> Add Subject
                                  </Button>
                                </div>
                                {semesterSubjects.length === 0 ? (
                                  <p className="rounded-md bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                                    No subjects assigned to this semester.
                                  </p>
                                ) : (
                                  <div className="flex flex-wrap gap-2">
                                    {semesterSubjects.map((subj) => (
                                      <div
                                        key={subj.id}
                                        className="inline-flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-1.5 text-xs"
                                      >
                                        <span className="text-foreground font-medium">
                                          {subj.subjectCode}
                                        </span>
                                        <span className="text-muted-foreground">
                                          {subj.subjectTitle}
                                        </span>
                                        <span className="text-muted-foreground">
                                          ({subj.units} units)
                                        </span>
                                        <span
                                          className={`rounded-full px-2 py-0.5 font-semibold ${
                                            subj.classification === "Major"
                                              ? "bg-primary/10 text-primary"
                                              : subj.classification === "Minor"
                                                ? "bg-accent/20 text-accent-foreground"
                                                : "bg-muted text-muted-foreground"
                                          }`}
                                        >
                                          {subj.classification || "Unclassified"}
                                        </span>
                                        <button
                                          onClick={() => {
                                            setSelectedProgram(program);
                                            setEditingCurriculumId(subj.id);
                                            setSubjectForm({
                                              yearLevel: subj.yearLevel,
                                              semester: subj.semester,
                                              subjectIds: [subj.subjectId],
                                              classification: subj.classification || "Unclassified",
                                            });
                                            setShowSubjectModal(true);
                                          }}
                                          className="text-primary hover:text-primary/80"
                                          aria-label={`Edit ${subj.subjectCode}`}
                                        >
                                          <Pencil className="h-3 w-3" />
                                        </button>
                                        <button
                                          onClick={() => handleRemoveSubject(subj.id)}
                                          className="text-destructive hover:text-destructive/80"
                                          aria-label={`Remove ${subj.subjectCode} from curriculum`}
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </CollapsibleContent>
                            </Collapsible>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={showProgramModal} onOpenChange={setShowProgramModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selectedProgram ? "Edit Program" : "Create Program"}</DialogTitle>
            <DialogDescription>
              {selectedProgram
                ? "Update program details"
                : "Create a program, then assign Major or Minor subjects from its curriculum."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-1.5">
              <Label>Program Name</Label>
              <Input
                value={programForm.name}
                onChange={(e) => setProgramForm({ ...programForm, name: e.target.value })}
                placeholder="e.g., Bachelor of Science in Computer Science"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input
                value={programForm.description}
                onChange={(e) => setProgramForm({ ...programForm, description: e.target.value })}
                placeholder="Optional description"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowProgramModal(false)}>
              Cancel
            </Button>
            <Button onClick={selectedProgram ? handleUpdateProgram : handleCreateProgram}>
              {selectedProgram ? "Update" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showSubjectModal}
        onOpenChange={(open) => {
          setShowSubjectModal(open);
          if (!open) setSubjectPickerOpen(false);
        }}
      >
        <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-lg overflow-x-hidden overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingCurriculumId ? "Edit Curriculum Subject" : "Add Curriculum Subject"}
            </DialogTitle>
            <DialogDescription>
              {selectedProgram ? selectedProgram.name : "Select a program"}
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-w-0 gap-4 py-4">
            <div className="grid min-w-0 grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label>Year Level</Label>
                <Select
                  value={subjectForm.yearLevel}
                  onValueChange={(v) => setSubjectForm({ ...subjectForm, yearLevel: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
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
              <div className="min-w-0 space-y-1.5">
                <Label>Semester</Label>
                <Select
                  value={subjectForm.semester}
                  onValueChange={(v) => setSubjectForm({ ...subjectForm, semester: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {semesters.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label>Subject</Label>
              <p className="text-xs text-muted-foreground">
                Select multiple subjects; click a selected subject again to remove it.
              </p>
              <Button
                type="button"
                variant="outline"
                aria-expanded={subjectPickerOpen}
                aria-controls="curriculum-subject-picker"
                aria-label="Select subject"
                className="w-full justify-between font-normal"
                disabled={
                  subjectsLoading || Boolean(subjectsError) || availableSubjects.length === 0
                }
                onClick={() => {
                  setSubjectPickerOpen((open) => !open);
                  setSubjectSearch("");
                  setSubjectPage(0);
                }}
              >
                <span className="truncate text-left">
                  {subjectsLoading
                    ? "Loading subjects..."
                    : subjectsError
                      ? "Subject list unavailable"
                      : subjectForm.subjectIds.length > 1
                        ? `${subjectForm.subjectIds.length} subjects selected`
                        : selectedSubject
                          ? `${selectedSubject.code} - ${selectedSubject.title} (${selectedSubject.units} units)`
                          : availableSubjects.length === 0
                            ? "No subjects available"
                            : "Click to search and choose subjects"}
                </span>
                <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
              </Button>
              {subjectForm.subjectIds.length > 0 && !editingCurriculumId && (
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {subjectForm.subjectIds.length}{" "}
                    {subjectForm.subjectIds.length === 1 ? "subject" : "subjects"} selected
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Undo the most recently selected subject"
                    onClick={() =>
                      setSubjectForm((current) => ({
                        ...current,
                        subjectIds: current.subjectIds.slice(0, -1),
                      }))
                    }
                  >
                    Undo
                  </Button>
                </div>
              )}
              {subjectPickerOpen && (
                <div
                  id="curriculum-subject-picker"
                  className="min-w-0 max-w-full space-y-2 overflow-hidden rounded-md border bg-background p-2"
                >
                  <Input
                    type="search"
                    aria-label="Search subjects by code or title"
                    placeholder="Search code or subject title..."
                    value={subjectSearch}
                    onChange={(event) => {
                      setSubjectSearch(event.target.value);
                      setSubjectPage(0);
                    }}
                  />
                  {pagedSubjects.length > 0 ? (
                    <div
                      className="min-w-0 space-y-1"
                      role="listbox"
                      aria-label="Available subjects"
                      aria-multiselectable={!editingCurriculumId}
                    >
                      {pagedSubjects.map((subject) => (
                        <button
                          key={subject.id}
                          type="button"
                          role="option"
                          aria-selected={subjectForm.subjectIds.includes(subject.id)}
                          className="flex min-h-10 min-w-0 w-full max-w-full items-center gap-2 overflow-hidden rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => {
                            if (editingCurriculumId) {
                              setSubjectForm((current) => ({
                                ...current,
                                subjectIds: [subject.id],
                              }));
                              setSubjectPickerOpen(false);
                              return;
                            }
                            setSubjectForm((current) => ({
                              ...current,
                              subjectIds: current.subjectIds.includes(subject.id)
                                ? current.subjectIds.filter((id) => id !== subject.id)
                                : [...current.subjectIds, subject.id],
                            }));
                          }}
                        >
                          <Check
                            className={`h-4 w-4 shrink-0 ${
                              subjectForm.subjectIds.includes(subject.id)
                                ? "opacity-100"
                                : "opacity-0"
                            }`}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {subject.code} - {subject.title} ({subject.units} units)
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="px-2 py-3 text-center text-sm text-muted-foreground">
                      No matching subjects found.
                    </p>
                  )}
                  <div className="flex min-w-0 items-center justify-between gap-2 border-t pt-2">
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {matchingSubjects.length === 0
                        ? "No subjects"
                        : `${currentSubjectPage * subjectsPerPage + 1}-${Math.min(
                            (currentSubjectPage + 1) * subjectsPerPage,
                            matchingSubjects.length,
                          )} of ${matchingSubjects.length}`}
                    </span>
                    <div className="flex shrink-0 gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={currentSubjectPage === 0}
                        onClick={() => setSubjectPage((page) => Math.max(0, page - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={currentSubjectPage >= subjectPageCount - 1}
                        onClick={() =>
                          setSubjectPage((page) => Math.min(subjectPageCount - 1, page + 1))
                        }
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                </div>
              )}
              {subjectsError ? (
                <p className="text-xs text-destructive">
                  Could not load subjects. Refresh the page and try again.
                </p>
              ) : !subjectsLoading && subjects.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No subjects found. Add subjects in Subject Management first.
                </p>
              ) : !subjectsLoading && availableSubjects.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  All subjects are already assigned for this program and term.
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label>
                Classification
                {subjectForm.subjectIds.length > 1
                  ? ` (applies to all ${subjectForm.subjectIds.length} selected subjects)`
                  : ""}
              </Label>
              <Select
                value={subjectForm.classification}
                onValueChange={(value) =>
                  setSubjectForm({
                    ...subjectForm,
                    classification:
                      value === "Major" || value === "Minor"
                        ? value
                        : value === "Unclassified"
                          ? "Unclassified"
                          : "",
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose Major or Minor" />
                </SelectTrigger>
                <SelectContent>
                  {subjectForm.classification === "Unclassified" && (
                    <SelectItem value="Unclassified">
                      Unclassified - select a classification
                    </SelectItem>
                  )}
                  <SelectItem value="Major">Major</SelectItem>
                  <SelectItem value="Minor">Minor</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowSubjectModal(false)}>
              Cancel
            </Button>
            <Button onClick={handleAddSubject}>
              {editingCurriculumId
                ? "Save Changes"
                : subjectForm.subjectIds.length > 1
                  ? `Add ${subjectForm.subjectIds.length} Subjects`
                  : "Add Subject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
