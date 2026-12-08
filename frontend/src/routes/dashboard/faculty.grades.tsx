import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { motion } from "framer-motion";
import { AlertCircle, ArrowDownToLine, Download, Save, Send, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { jsPDF } from "jspdf";
import { FacultyBreadcrumb } from "@/components/FacultyBreadcrumb";
import {
  addOrUpdateGrade,
  fetchFacultyOfferingStudents,
  fetchFacultyOfferings,
  getStoredFacultyTermFilters,
  fetchGrades,
  fetchGradebookExport,
  type GradeEntry,
  type SubjectOffering,
} from "@/lib/api";

type GradingPeriod = "prelim" | "midterm" | "final";
type AssessmentType = "activity" | "quiz" | "exam";
type Assessment = {
  key: string;
  type: AssessmentType;
  component: string;
  label: string;
};
type Student = {
  id: string;
  studentId?: string;
  firstName?: string;
  lastName?: string;
};

const periods: GradingPeriod[] = ["prelim", "midterm", "final"];
const assessments: Assessment[] = [
  { key: "a1", type: "activity", component: "1", label: "A1" },
  { key: "a2", type: "activity", component: "2", label: "A2" },
  { key: "a3", type: "activity", component: "3", label: "A3" },
  { key: "q1", type: "quiz", component: "1", label: "Q1" },
  { key: "q2", type: "quiz", component: "2", label: "Q2" },
  { key: "q3", type: "quiz", component: "3", label: "Q3" },
  { key: "exam", type: "exam", component: "1", label: "Exam" },
];
const categoryWeights: Record<AssessmentType, number> = {
  activity: 0.3,
  quiz: 0.3,
  exam: 0.4,
};

function periodAssessmentKey(period: GradingPeriod, assessmentKey: string) {
  return `${period}:${assessmentKey}`;
}

function getStoredMaximums(offeringId: string): Record<string, number> {
  try {
    const stored = localStorage.getItem(`gradebook-maximums:${offeringId}`);
    return stored ? (JSON.parse(stored) as Record<string, number>) : {};
  } catch {
    toast.error("Could not read saved assessment maximums from this browser.");
    return {};
  }
}

function cleanNumber(value: number): string {
  return value.toFixed(4).replace(/\.?0+$/, "");
}

function calculatePeriodGrade(
  studentId: string,
  period: GradingPeriod,
  scores: Record<string, Record<string, string>>,
  maximums: Record<string, number>,
): number | null {
  const categoryPercentages: Record<AssessmentType, number[]> = {
    activity: [],
    quiz: [],
    exam: [],
  };

  for (const assessment of assessments) {
    const key = periodAssessmentKey(period, assessment.key);
    const rawScore = scores[studentId]?.[key];
    const maximum = maximums[key] ?? 100;
    if (
      rawScore === undefined ||
      rawScore.trim() === "" ||
      !Number.isFinite(maximum) ||
      maximum <= 0
    ) {
      continue;
    }
    const score = Number(rawScore);
    if (!Number.isFinite(score) || score < 0 || score > maximum) continue;
    categoryPercentages[assessment.type].push((score / maximum) * 100);
  }

  let weightedTotal = 0;
  let includedWeight = 0;
  for (const type of ["activity", "quiz", "exam"] as const) {
    const categoryScores = categoryPercentages[type];
    if (categoryScores.length === 0) continue;
    const average =
      categoryScores.reduce((total, score) => total + score, 0) / categoryScores.length;
    weightedTotal += average * categoryWeights[type];
    includedWeight += categoryWeights[type];
  }

  return includedWeight > 0 ? Math.round((weightedTotal / includedWeight) * 100) / 100 : null;
}

function parseCsvRow(row: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < row.length; index += 1) {
    const character = row[index];
    if (character === '"') {
      if (quoted && row[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      fields.push(field);
      field = "";
    } else {
      field += character;
    }
  }
  fields.push(field);
  return fields;
}

function escapeCsv(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export const Route = createFileRoute("/dashboard/faculty/grades")({
  component: FacultyGrades,
});

function FacultyGrades() {
  const [facultyOfferings, setFacultyOfferings] = useState<SubjectOffering[]>([]);
  const [enrolledStudents, setEnrolledStudents] = useState<Student[]>([]);
  const [gradeEntries, setGradeEntries] = useState<GradeEntry[]>([]);
  const [selectedOfferingId, setSelectedOfferingId] = useState("");
  const [gradingPeriod, setGradingPeriod] = useState<GradingPeriod>("prelim");
  const [scores, setScores] = useState<Record<string, Record<string, string>>>({});
  const [maximums, setMaximums] = useState<Record<string, number>>({});
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const dataRequestId = useRef(0);

  useEffect(() => {
    let active = true;
    fetchFacultyOfferings(getStoredFacultyTermFilters())
      .then((offerings) => {
        if (active) setFacultyOfferings(offerings);
      })
      .catch(() => {
        if (active) {
          setFacultyOfferings([]);
          toast.error("Could not load subject offerings.");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const loadOfferingData = useCallback(async (offeringId: string) => {
    const requestId = ++dataRequestId.current;
    if (!offeringId) {
      setEnrolledStudents([]);
      setGradeEntries([]);
      setScores({});
      setMaximums({});
      return;
    }

    try {
      const [students, entries] = await Promise.all([
        fetchFacultyOfferingStudents(offeringId),
        fetchGrades({ offeringId }),
      ]);
      if (requestId !== dataRequestId.current) return;
      const nextMaximums = getStoredMaximums(offeringId);
      const nextScores: Record<string, Record<string, string>> = {};
      const maximumsFromGrades = new Set<string>();
      for (const entry of entries) {
        if (
          !entry.period ||
          entry.period === "overall" ||
          !entry.type ||
          entry.type === "overall"
        ) {
          continue;
        }
        const period = entry.period;
        const assessment = assessments.find(
          (item) => item.type === entry.type && item.component === (entry.component || "1"),
        );
        if (!assessment) continue;
        const key = periodAssessmentKey(period, assessment.key);
        const maximum = Number(entry.maxPoints) > 0 ? Number(entry.maxPoints) : 100;
        if (!maximumsFromGrades.has(key)) {
          nextMaximums[key] = maximum;
          maximumsFromGrades.add(key);
        }
        const rawScore = (Number(entry.grade) / 100) * maximum;
        if (!nextScores[entry.studentId]) nextScores[entry.studentId] = {};
        nextScores[entry.studentId][key] = cleanNumber(rawScore);
      }
      setEnrolledStudents(students);
      setGradeEntries(entries);
      setMaximums(nextMaximums);
      setScores(nextScores);
    } catch {
      if (requestId !== dataRequestId.current) return;
      setEnrolledStudents([]);
      setGradeEntries([]);
      setScores({});
      toast.error("Could not load students and grades for this offering.");
    }
  }, []);

  useEffect(() => {
    void loadOfferingData(selectedOfferingId);
  }, [selectedOfferingId, loadOfferingData]);

  const selectedOffering = useMemo(
    () => facultyOfferings.find((offering) => offering.id === selectedOfferingId),
    [facultyOfferings, selectedOfferingId],
  );
  const periodIsSubmitted = gradeEntries.some(
    (entry) =>
      entry.period === gradingPeriod &&
      entry.type !== "overall" &&
      (entry.status === "submitted" || entry.status === "finalized"),
  );

  const updateMaximum = (assessmentKey: string, value: string) => {
    const key = periodAssessmentKey(gradingPeriod, assessmentKey);
    const number = value === "" ? 0 : Number(value);
    const next = { ...maximums, [key]: number };
    setMaximums(next);
    try {
      localStorage.setItem(`gradebook-maximums:${selectedOfferingId}`, JSON.stringify(next));
    } catch {
      toast.error("Could not store assessment maximums in this browser.");
    }
  };

  const updateScore = (studentId: string, assessmentKey: string, value: string) => {
    const key = periodAssessmentKey(gradingPeriod, assessmentKey);
    setScores((current) => ({
      ...current,
      [studentId]: { ...current[studentId], [key]: value },
    }));
  };

  const getInputError = (studentId: string, assessmentKey: string): string | null => {
    const key = periodAssessmentKey(gradingPeriod, assessmentKey);
    const value = scores[studentId]?.[key];
    if (value === undefined || value.trim() === "") return null;
    const number = Number(value);
    const maximum = maximums[key] ?? 100;
    if (!Number.isFinite(number)) return "Enter a number.";
    if (number < 0) return "Score cannot be negative.";
    if (!Number.isFinite(maximum) || maximum <= 0) return "Set a maximum greater than zero.";
    if (number > maximum) return `Score exceeds ${maximum}.`;
    return null;
  };

  const getAssessmentStats = (assessmentKey: string) => {
    const key = periodAssessmentKey(gradingPeriod, assessmentKey);
    const values = enrolledStudents
      .filter((student) => {
        const value = scores[student.id]?.[key];
        return (
          value !== undefined && value.trim() !== "" && !getInputError(student.id, assessmentKey)
        );
      })
      .map((student) => Number(scores[student.id]?.[key]));
    if (values.length === 0) return null;
    return {
      average: values.reduce((total, value) => total + value, 0) / values.length,
      high: Math.max(...values),
      low: Math.min(...values),
    };
  };

  const fillDown = (assessmentKey: string) => {
    const firstScore = enrolledStudents[0]
      ? scores[enrolledStudents[0].id]?.[periodAssessmentKey(gradingPeriod, assessmentKey)]
      : undefined;
    if (
      firstScore === undefined ||
      firstScore.trim() === "" ||
      getInputError(enrolledStudents[0].id, assessmentKey)
    ) {
      toast.error("Enter a valid score for the first student before filling down.");
      return;
    }
    const key = periodAssessmentKey(gradingPeriod, assessmentKey);
    setScores((current) => {
      const next = { ...current };
      for (const student of enrolledStudents) {
        next[student.id] = { ...next[student.id], [key]: firstScore };
      }
      return next;
    });
  };

  const persistGrades = async (status: "draft" | "submitted") => {
    if (!selectedOfferingId || periodIsSubmitted) return;
    const pending: Array<{
      studentId: string;
      grade: number;
      maximum: number;
      type: AssessmentType;
      component: string;
    }> = [];
    for (const student of enrolledStudents) {
      for (const assessment of assessments) {
        const key = periodAssessmentKey(gradingPeriod, assessment.key);
        const rawScore = scores[student.id]?.[key];
        if (rawScore === undefined || rawScore.trim() === "") continue;
        const error = getInputError(student.id, assessment.key);
        if (error) {
          toast.error(
            `${student.firstName || student.studentId || "Student"} — ${assessment.label}: ${error}`,
          );
          return;
        }
        const maximum = maximums[key] ?? 100;
        const percentage = Math.round((Number(rawScore) / maximum) * 10000) / 100;
        pending.push({
          studentId: student.id,
          grade: percentage,
          maximum,
          type: assessment.type,
          component: assessment.component,
        });
      }
    }
    if (pending.length === 0) {
      toast.error("Enter at least one score before saving.");
      return;
    }
    setIsSaving(true);
    try {
      for (let offset = 0; offset < pending.length; offset += 10) {
        await Promise.all(
          pending
            .slice(offset, offset + 10)
            .map((score) =>
              addOrUpdateGrade(
                score.studentId,
                selectedOfferingId,
                score.grade,
                undefined,
                gradingPeriod,
                score.type,
                score.component,
                status,
                score.maximum,
              ),
            ),
        );
      }
      await loadOfferingData(selectedOfferingId);
      toast.success(status === "submitted" ? "Grades submitted." : "Draft grades saved.", {
        description: `${pending.length} assessment scores saved.`,
      });
      if (status === "submitted") setSubmitConfirmOpen(false);
    } catch {
      toast.error("Some grades could not be saved. Check your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const exportCsv = () => {
    const header = [
      "studentId",
      "studentName",
      ...assessments.map((assessment) => {
        const maximum = maximums[periodAssessmentKey(gradingPeriod, assessment.key)] ?? 100;
        return `${assessment.label} (out of ${maximum})`;
      }),
    ];
    const rows = enrolledStudents.map((student) => [
      student.studentId || student.id,
      `${student.firstName || ""} ${student.lastName || ""}`.trim(),
      ...assessments.map(
        (assessment) =>
          scores[student.id]?.[periodAssessmentKey(gradingPeriod, assessment.key)] ?? "",
      ),
    ]);
    const csv = [header, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `gradebook-${gradingPeriod}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportGradebookPdf = async () => {
    if (!selectedOfferingId) return toast.error("Select a subject offering first.");
    try {
      const data = await fetchGradebookExport(selectedOfferingId);
      const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
      const pageWidth = pdf.internal.pageSize.getWidth();
      let y = 42;
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(16);
      pdf.text("PIAT Gradebook Report", pageWidth / 2, y, { align: "center" });
      y += 22;
      pdf.setFontSize(10);
      pdf.setFont("helvetica", "normal");
      pdf.text(
        `${data.offering.subjectCode} - ${data.offering.subjectTitle} | ${data.offering.academicYear} | ${data.offering.semester}`,
        36,
        y,
      );
      y += 16;
      pdf.text(
        `Section: ${data.offering.sectionName || "-"} | Faculty: ${data.offering.facultyName || "-"}`,
        36,
        y,
      );
      y += 20;

      const columns = [
        { label: "Student ID", width: 82 },
        { label: "Student Name", width: 170 },
        { label: "Prelim", width: 64 },
        { label: "Midterm", width: 64 },
        { label: "Final", width: 64 },
        { label: "Overall", width: 64 },
        { label: "Remarks", width: 70 },
      ];
      const tableWidth = columns.reduce((sum, column) => sum + column.width, 0);
      const startX = (pageWidth - tableWidth) / 2;

      const drawHeader = () => {
        let x = startX;
        pdf.setFillColor(127, 29, 53);
        pdf.setTextColor(255, 255, 255);
        pdf.setFont("helvetica", "bold");
        pdf.rect(startX, y - 12, tableWidth, 18, "F");
        for (const column of columns) {
          pdf.text(column.label, x + 3, y, { maxWidth: column.width - 6 });
          x += column.width;
        }
        pdf.setTextColor(0, 0, 0);
        y += 18;
      };

      drawHeader();
      pdf.setFont("helvetica", "normal");
      for (const row of data.rows) {
        if (y > pdf.internal.pageSize.getHeight() - 46) {
          pdf.addPage();
          y = 42;
          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(10);
          pdf.text("PIAT Gradebook Report (continued)", 36, y);
          y += 22;
          drawHeader();
          pdf.setFont("helvetica", "normal");
        }
        let x = startX;
        const values = [
          row.studentId,
          row.name,
          row.periodResults.prelim?.toFixed(2) ?? "Missing",
          row.periodResults.midterm?.toFixed(2) ?? "Missing",
          row.periodResults.final?.toFixed(2) ?? "Missing",
          row.finalGrade?.toFixed(2) ?? "Missing",
          row.remarks,
        ];
        values.forEach((value, index) => {
          const column = columns[index];
          pdf.text(String(value), x + 3, y, { maxWidth: column.width - 6 });
          x += column.width;
        });
        y += 16;
        pdf.setDrawColor(220);
        pdf.line(startX, y - 10, startX + tableWidth, y - 10);
      }
      const pageCount = pdf.getNumberOfPages();
      for (let page = 1; page <= pageCount; page += 1) {
        pdf.setPage(page);
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(9);
        pdf.text(
          `Page ${page} of ${pageCount} | Generated ${new Date(data.generatedAt).toLocaleString()}`,
          pageWidth - 36,
          pdf.internal.pageSize.getHeight() - 24,
          { align: "right" },
        );
      }
      pdf.save(
        `gradebook-${data.offering.subjectCode}-${data.offering.sectionName || "section"}.pdf`,
      );
      toast.success("Gradebook PDF exported.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export gradebook PDF.");
    }
  };

  const exportGradebookExcel = async () => {
    if (!selectedOfferingId) return toast.error("Select a subject offering first.");
    try {
      const [{ default: XLSX }, data] = await Promise.all([
        import("xlsx"),
        fetchGradebookExport(selectedOfferingId),
      ]);
      const componentColumns = [
        ["prelim_activity", "Prelim Activities"],
        ["prelim_quiz", "Prelim Quizzes"],
        ["prelim_exam", "Prelim Exam"],
        ["midterm_activity", "Midterm Activities"],
        ["midterm_quiz", "Midterm Quizzes"],
        ["midterm_exam", "Midterm Exam"],
        ["final_activity", "Final Activities"],
        ["final_quiz", "Final Quizzes"],
        ["final_exam", "Final Exam"],
      ] as const;
      const componentValue = (
        row: (typeof data.rows)[number],
        key: (typeof componentColumns)[number][0],
      ) => row.components[key]?.map((item) => item.grade).join("; ") ?? "";
      const worksheetData = [
        [
          "Academic Year",
          "Semester",
          "Subject Code",
          "Subject Description",
          "Section",
          "Faculty",
          "Student ID",
          "Student Name",
          "Prelim",
          "Midterm",
          "Final",
          "Overall Final Grade",
          "Remarks",
          "Finalized",
          "Passing Threshold",
          ...componentColumns.map(([, label]) => label),
        ],
        ...data.rows.map((row) => [
          data.offering.academicYear,
          data.offering.semester,
          data.offering.subjectCode,
          data.offering.subjectTitle,
          data.offering.sectionName,
          data.offering.facultyName || "",
          row.studentId,
          row.name,
          row.periodResults.prelim ?? "",
          row.periodResults.midterm ?? "",
          row.periodResults.final ?? "",
          row.finalGrade ?? "",
          row.remarks,
          row.finalized ? "Yes" : "No",
          data.passingThreshold,
          ...componentColumns.map(([key]) => componentValue(row, key)),
        ]),
      ];
      const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);
      worksheet["!cols"] = worksheetData[0].map((_, columnIndex) =>
        Math.max(
          12,
          ...worksheetData
            .slice(0, 101)
            .map((row) => (row[columnIndex] == null ? 0 : String(row[columnIndex]).length)),
        ) <= 40
          ? { wch: 16 }
          : { wch: 40 },
      );
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Gradebook");
      XLSX.writeFile(
        workbook,
        `gradebook-${data.offering.subjectCode}-${data.offering.sectionName || "section"}.xlsx`,
      );
      toast.success("Gradebook Excel exported.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export gradebook Excel.");
    }
  };

  const importCsv = async (file?: File) => {
    if (!file) return;
    try {
      const text = await file.text();
      const rows = text
        .split(/\r?\n/)
        .filter((row) => row.trim() !== "")
        .map(parseCsvRow);
      if (rows.length < 2)
        throw new Error("The CSV must include a header and at least one student.");
      const header = rows[0].map((value) => value.trim().toLowerCase());
      const idColumn = header.findIndex((value) => value === "studentid" || value === "student id");
      const assessmentColumns = assessments.map((assessment) =>
        header.findIndex((value) => value.startsWith(assessment.label.toLowerCase())),
      );
      if (idColumn < 0 || assessmentColumns.some((index) => index < 0)) {
        throw new Error("CSV needs studentId and columns for A1, A2, A3, Q1, Q2, Q3, and Exam.");
      }
      const studentsById = new Map<string, Student>();
      for (const student of enrolledStudents) {
        studentsById.set(student.id, student);
        if (student.studentId) studentsById.set(student.studentId, student);
      }
      const imported: Array<{ studentId: string; scores: Record<string, string> }> = [];
      for (const row of rows.slice(1)) {
        const student = studentsById.get(row[idColumn]?.trim());
        if (!student) throw new Error(`Unknown student ID: ${row[idColumn] || "(blank)"}`);
        const rowScores: Record<string, string> = {};
        assessments.forEach((assessment, index) => {
          const value = row[assessmentColumns[index]]?.trim() ?? "";
          if (value !== "") {
            const key = periodAssessmentKey(gradingPeriod, assessment.key);
            const number = Number(value);
            const maximum = maximums[key] ?? 100;
            if (!Number.isFinite(number) || number < 0 || number > maximum) {
              throw new Error(
                `${assessment.label} score for ${row[idColumn]} must be between 0 and ${maximum}.`,
              );
            }
            rowScores[key] = value;
          }
        });
        imported.push({ studentId: student.id, scores: rowScores });
      }
      setScores((current) => {
        const next = { ...current };
        for (const row of imported) next[row.studentId] = { ...next[row.studentId], ...row.scores };
        return next;
      });
      toast.success(`Imported scores for ${imported.length} students.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import this CSV.");
    } finally {
      if (importInput.current) importInput.current.value = "";
    }
  };

  const handleEnterNavigation = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const inputs = Array.from(
      document.querySelectorAll<HTMLInputElement>("[data-grade-input='true']"),
    );
    const nextIndex = inputs.indexOf(event.currentTarget) + 1;
    inputs[nextIndex]?.focus();
  };

  return (
    <div className="space-y-6">
      <FacultyBreadcrumb current="Gradebook" />
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Gradebook</h1>
        <p className="text-sm text-muted-foreground">
          Enter scores in raw points. Period grades convert each score to a percentage before
          applying weights.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Grading period">
        {periods.map((period) => (
          <button
            key={period}
            type="button"
            role="tab"
            aria-selected={gradingPeriod === period}
            onClick={() => setGradingPeriod(period)}
            className={`rounded-lg px-4 py-2 text-sm font-medium capitalize transition-colors ${gradingPeriod === period ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
          >
            {period}
          </button>
        ))}
      </div>

      <div className="rounded-xl border bg-card p-5 shadow-sm">
        <h2 className="mb-4 font-heading text-sm font-semibold text-card-foreground">
          Select Subject Offering
        </h2>
        {facultyOfferings.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg bg-muted/50 px-4 py-8">
            <AlertCircle className="h-5 w-5 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              No subject offerings assigned yet. Offerings are created by the Registrar.
            </p>
          </div>
        ) : (
          <Select value={selectedOfferingId} onValueChange={setSelectedOfferingId}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Choose a subject offering to enter grades" />
            </SelectTrigger>
            <SelectContent>
              {facultyOfferings.map((offering) => (
                <SelectItem key={offering.id} value={offering.id}>
                  {offering.subjectCode} - {offering.subjectTitle}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {selectedOffering && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-xl border bg-card p-5 shadow-sm"
        >
          <div className="mb-4">
            <h2 className="font-heading text-sm font-semibold text-card-foreground">
              {selectedOffering.subjectCode} - {selectedOffering.subjectTitle}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Schedule: {selectedOffering.schedule} | Room: {selectedOffering.room}
            </p>
          </div>

          <details className="mb-4 rounded-lg border bg-muted/20 p-3 text-xs">
            <summary className="cursor-pointer font-semibold text-foreground">
              Grading formula and score handling
            </summary>
            <div className="mt-2 space-y-1 text-muted-foreground">
              <p>Each assessment percentage = raw score ÷ maximum points × 100.</p>
              <p>Period grade = Activity average × 30% + Quiz average × 30% + Exam × 40%.</p>
              <p>Weights are proportionally adjusted when a whole category has no scores yet.</p>
              <p>Overall grade = Prelim × 30% + Midterm × 30% + Final × 40%.</p>
            </div>
          </details>

          {enrolledStudents.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-lg bg-muted/50 px-4 py-8">
              <AlertCircle className="h-5 w-5 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                No students enrolled in this subject offering.
              </p>
            </div>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Maximum points are stored per assessment. Tab moves across cells; Enter moves to
                  the next score.
                  {periodIsSubmitted && (
                    <span className="ml-1 font-medium text-amber-700">
                      This period has been submitted and is read-only.
                    </span>
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={importInput}
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={(event) => void importCsv(event.target.files?.[0])}
                  />
                  <Button variant="outline" size="sm" onClick={exportCsv}>
                    <Download className="mr-2 h-4 w-4" />
                    Export CSV
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void exportGradebookPdf()}>
                    <Download className="mr-2 h-4 w-4" />
                    PDF
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void exportGradebookExcel()}>
                    <Download className="mr-2 h-4 w-4" />
                    Excel
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={periodIsSubmitted}
                    onClick={() => importInput.current?.click()}
                  >
                    <Upload className="mr-2 h-4 w-4" />
                    Import CSV
                  </Button>
                </div>
              </div>

              <div className="overflow-auto rounded-lg border">
                <table className="min-w-[1550px] border-collapse text-sm">
                  <thead>
                    <tr className="sticky top-0 z-30 bg-muted">
                      <th
                        rowSpan={2}
                        className="sticky left-0 z-40 w-32 border-b bg-muted px-3 py-2 text-left text-xs font-semibold"
                      >
                        Student ID
                      </th>
                      <th
                        rowSpan={2}
                        className="sticky left-32 z-40 w-52 border-b bg-muted px-3 py-2 text-left text-xs font-semibold"
                      >
                        Name
                      </th>
                      <th
                        colSpan={3}
                        className="border-b border-l-2 border-l-blue-200 bg-blue-50 px-3 py-2 text-center text-xs font-semibold text-blue-900"
                      >
                        Activities · 30%
                      </th>
                      <th
                        colSpan={3}
                        className="border-b border-l-2 border-l-violet-200 bg-violet-50 px-3 py-2 text-center text-xs font-semibold text-violet-900"
                      >
                        Quizzes · 30%
                      </th>
                      <th className="border-b border-l-2 border-l-amber-200 bg-amber-50 px-3 py-2 text-center text-xs font-semibold text-amber-900">
                        Exam · 40%
                      </th>
                      <th
                        rowSpan={2}
                        className="sticky right-0 z-40 w-32 border-b border-l bg-muted px-3 py-2 text-center text-xs font-semibold"
                      >
                        Period Grade
                      </th>
                    </tr>
                    <tr className="sticky top-9 z-20 bg-muted">
                      {assessments.map((assessment) => {
                        const key = periodAssessmentKey(gradingPeriod, assessment.key);
                        const stats = getAssessmentStats(assessment.key);
                        const tint =
                          assessment.type === "activity"
                            ? "bg-blue-50/80"
                            : assessment.type === "quiz"
                              ? "bg-violet-50/80"
                              : "bg-amber-50/80";
                        return (
                          <th
                            key={assessment.key}
                            className={`min-w-40 border-b px-2 py-2 text-center ${tint}`}
                          >
                            <div className="flex items-center justify-center gap-1">
                              <span className="text-xs font-semibold">{assessment.label}</span>
                              <button
                                type="button"
                                title={`Fill ${assessment.label} down from the first student`}
                                aria-label={`Fill ${assessment.label} down from the first student`}
                                disabled={periodIsSubmitted}
                                onClick={() => fillDown(assessment.key)}
                                className="rounded p-1 text-muted-foreground hover:bg-white disabled:opacity-40"
                              >
                                <ArrowDownToLine className="h-3 w-3" />
                              </button>
                            </div>
                            <label className="mt-1 flex items-center justify-center gap-1 text-[10px] font-normal text-muted-foreground">
                              Out of
                              <Input
                                aria-label={`${assessment.label} maximum points`}
                                type="number"
                                min="0.01"
                                step="any"
                                value={maximums[key] ?? 100}
                                disabled={periodIsSubmitted}
                                onChange={(event) =>
                                  updateMaximum(assessment.key, event.target.value)
                                }
                                className="h-6 w-16 bg-white px-1 text-center text-[10px]"
                              />
                            </label>
                            {stats ? (
                              <p className="mt-1 whitespace-nowrap text-[9px] font-normal text-muted-foreground">
                                Avg {stats.average.toFixed(1)} · High {stats.high} · Low {stats.low}
                              </p>
                            ) : (
                              <p className="mt-1 text-[9px] font-normal text-muted-foreground">
                                No scores yet
                              </p>
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {enrolledStudents.map((student) => {
                      const grade = calculatePeriodGrade(
                        student.id,
                        gradingPeriod,
                        scores,
                        maximums,
                      );
                      const status =
                        grade === null
                          ? { label: "Incomplete", color: "bg-muted text-muted-foreground" }
                          : grade >= 75
                            ? { label: "Passing", color: "bg-green-100 text-green-800" }
                            : { label: "Failing", color: "bg-red-100 text-red-800" };
                      return (
                        <tr key={student.id} className="border-b last:border-b-0 hover:bg-muted/30">
                          <td className="sticky left-0 z-10 whitespace-nowrap border-r bg-card px-3 py-2 font-mono text-xs">
                            {student.studentId || student.id}
                          </td>
                          <td className="sticky left-32 z-10 whitespace-nowrap border-r bg-card px-3 py-2">
                            {student.firstName} {student.lastName}
                          </td>
                          {assessments.map((assessment) => {
                            const key = periodAssessmentKey(gradingPeriod, assessment.key);
                            const error = getInputError(student.id, assessment.key);
                            const tint =
                              assessment.type === "activity"
                                ? "bg-blue-50/30"
                                : assessment.type === "quiz"
                                  ? "bg-violet-50/30"
                                  : "bg-amber-50/30";
                            return (
                              <td key={assessment.key} className={`border-l px-2 py-2 ${tint}`}>
                                <Input
                                  data-grade-input="true"
                                  aria-label={`${assessment.label} score for ${student.firstName || ""} ${student.lastName || ""}`}
                                  aria-invalid={Boolean(error)}
                                  title={error || undefined}
                                  type="number"
                                  min="0"
                                  max={maximums[key] ?? 100}
                                  step="any"
                                  inputMode="decimal"
                                  value={scores[student.id]?.[key] ?? ""}
                                  placeholder="—"
                                  disabled={periodIsSubmitted}
                                  onChange={(event) =>
                                    updateScore(student.id, assessment.key, event.target.value)
                                  }
                                  onKeyDown={handleEnterNavigation}
                                  className={`h-9 min-w-24 text-center ${error ? "border-red-500 bg-red-50 focus-visible:ring-red-500" : ""}`}
                                />
                                {error && <p className="mt-1 text-[10px] text-red-600">{error}</p>}
                              </td>
                            );
                          })}
                          <td className="sticky right-0 z-10 whitespace-nowrap border-l bg-card px-3 py-2 text-center">
                            <span
                              className={`inline-flex min-w-24 justify-center rounded px-2.5 py-1 text-xs font-semibold ${status.color}`}
                            >
                              {grade === null ? "—" : `${grade.toFixed(2)}%`} · {status.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <Button
              onClick={() => void persistGrades("draft")}
              disabled={isSaving || periodIsSubmitted}
              className="gap-2"
            >
              <Save className="h-4 w-4" />
              Save Draft
            </Button>
            <Button
              onClick={() => setSubmitConfirmOpen(true)}
              disabled={isSaving || periodIsSubmitted || enrolledStudents.length === 0}
              className="gap-2 bg-success text-success-foreground hover:bg-success/90"
            >
              <Send className="h-4 w-4" />
              Submit Grades
            </Button>
          </div>
        </motion.div>
      )}

      <Dialog open={submitConfirmOpen} onOpenChange={setSubmitConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit Grades</DialogTitle>
            <DialogDescription>
              Submitted grades become read-only and visible to students. Only scores currently
              entered will be submitted. Continue?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSubmitConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => void persistGrades("submitted")}
              disabled={isSaving}
              className="bg-success hover:bg-success/90"
            >
              Submit Grades
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
