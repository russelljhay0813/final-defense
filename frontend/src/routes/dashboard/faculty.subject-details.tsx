import { createFileRoute, Link } from "@tanstack/react-router";
import {
  BookOpen,
  Users,
  Calendar,
  MapPin,
  GraduationCap,
  ArrowLeft,
  Search,
  Download,
} from "lucide-react";
import { useEffect, useState, useCallback, useMemo } from "react";
import { jsPDF } from "jspdf";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  fetchFacultyOfferingStudents,
  fetchSubjectOffering,
  fetchAttendanceRecords,
  fetchGradebookExport,
  type FacultyRosterStudent,
  type SubjectOffering,
  type GradebookExportData,
} from "@/lib/api";

export const Route = createFileRoute("/dashboard/faculty/subject-details")({
  validateSearch: (search: Record<string, unknown>) => ({
    offeringId: typeof search.offeringId === "string" ? search.offeringId : undefined,
  }),
  component: SubjectDetailsPage,
});

function SubjectDetailsPage() {
  const offeringId = Route.useSearch({ select: (search) => search.offeringId });
  const [offering, setOffering] = useState<SubjectOffering | null>(null);
  const [enrolledStudents, setEnrolledStudents] = useState<FacultyRosterStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [attendanceStatus, setAttendanceStatus] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [gradebookData, setGradebookData] = useState<GradebookExportData | null>(null);

  const loadOffering = useCallback(async () => {
    try {
      if (!offeringId) {
        setOffering(null);
        return;
      }
      setOffering(await fetchSubjectOffering(offeringId));
    } catch {
      setOffering(null);
    }
  }, [offeringId]);

  useEffect(() => {
    loadOffering();
  }, [loadOffering]);

  useEffect(() => {
    const loadEnrolledStudents = async () => {
      if (!offering) return;
      try {
        const offeringStudents = await fetchFacultyOfferingStudents(offering.id, true);
        setEnrolledStudents(offeringStudents);

        const statusMap: Record<string, string> = {};
        for (const student of offeringStudents) {
          try {
            const records = await fetchAttendanceRecords({
              offeringId: offering.id,
              studentId: student.studentId,
            });
            const latest = records.sort((a, b) => b.updatedAt - a.updatedAt)[0];
            statusMap[student.id] = latest
              ? latest.status.charAt(0).toUpperCase() + latest.status.slice(1)
              : "—";
          } catch {
            statusMap[student.id] = "—";
          }
        }
        setAttendanceStatus(statusMap);
      } catch {
        setEnrolledStudents([]);
      } finally {
        setLoading(false);
      }
    };
    loadEnrolledStudents();
  }, [offering]);

  useEffect(() => {
    const loadGrades = async () => {
      if (!offering) return;
      try {
        setGradebookData(await fetchGradebookExport(offering.id));
      } catch {
        setGradebookData(null);
      }
    };
    loadGrades();
  }, [offering]);

  const getGradebookRow = (studentIdHuman: string) =>
    gradebookData?.rows.find((row) => row.studentId === studentIdHuman);

  const cleanExportText = (value: string | null | undefined) =>
    String(value || "")
      .replace(/\s*\[(?:SYNTHETIC-DEMO|MOCK-DATA):[^\]]+\]/gi, "")
      .trim();

  const filteredStudents = useMemo(() => {
    if (!searchQuery.trim()) return enrolledStudents;
    return enrolledStudents.filter(
      (s) =>
        s.firstName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.lastName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.studentId?.toLowerCase().includes(searchQuery.toLowerCase()),
    );
  }, [enrolledStudents, searchQuery]);

  const exportPdf = () => {
    if (!gradebookData) return toast.error("No gradebook data is available.");
    const data = gradebookData;
    const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const cleanSectionName = cleanExportText(data.offering.sectionName);
    const cleanProgramName = cleanExportText(data.offering.programName);
    const cleanSubjectTitle = cleanExportText(data.offering.subjectTitle);
    let y = 42;
    pdf.setFillColor(128, 0, 0);
    pdf.rect(0, 0, pageWidth, 54, "F");
    pdf.setTextColor(255, 255, 255);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(16);
    pdf.text("PIAT Historical Gradebook Report", pageWidth / 2, 34, { align: "center" });
    pdf.setTextColor(0, 0, 0);
    y = 74;
    pdf.setFontSize(10);
    pdf.text(`${data.offering.subjectCode} - ${cleanSubjectTitle}`, 36, y);
    y += 16;
    pdf.text(
      `${data.offering.academicYear} | ${data.offering.semester} | ${cleanProgramName || "-"} | ${cleanSectionName || "-"}`,
      36,
      y,
      { maxWidth: pageWidth - 72 },
    );
    y += 24;
    pdf.text(`Faculty: ${cleanExportText(data.offering.facultyName) || "-"}`, 36, y);
    y += 24;

    const columns = [
      ["Student ID", 86],
      ["Student Name", 150],
      ["Program", 95],
      ["Year Level", 68],
      ["Prelim", 58],
      ["Midterm", 58],
      ["Final", 58],
      ["Overall", 58],
      ["Remarks", 92],
      ["Status", 72],
    ] as const;
    const tableWidth = columns.reduce((sum, [, width]) => sum + width, 0);
    const startX = (pageWidth - tableWidth) / 2;
    const drawHeader = () => {
      let x = startX;
      const headerHeight = 22;
      pdf.setFillColor(128, 0, 0);
      pdf.setDrawColor(128, 0, 0);
      pdf.setTextColor(255, 255, 255);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(8);
      pdf.rect(startX, y - 14, tableWidth, headerHeight, "F");
      columns.forEach(([label, width]) => {
        pdf.text(label, x + 4, y - 1, { maxWidth: width - 8 });
        x += width;
      });
      pdf.setTextColor(0, 0, 0);
      y += headerHeight;
    };
    drawHeader();
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    data.rows.forEach((row, rowIndex) => {
      const values = [
        row.studentId,
        row.name,
        row.programName || cleanProgramName || "-",
        row.yearLevel || data.offering.yearLevel || "-",
        row.periodResults.prelim?.toFixed(2) ?? "Missing",
        row.periodResults.midterm?.toFixed(2) ?? "Missing",
        row.periodResults.final?.toFixed(2) ?? "Missing",
        row.finalGrade?.toFixed(2) ?? "Missing",
        row.remarks,
        !row.finalized || row.finalGrade === null
          ? "Incomplete"
          : row.finalGrade >= data.passingThreshold
            ? "Passed"
            : "Failed",
      ].map((value) => String(value));

      const wrappedValues = values.map((value, index) => {
        const width = columns[index][1] - 8;
        return pdf.splitTextToSize(value, width) as string[];
      });
      const rowHeight = Math.max(18, ...wrappedValues.map((lines) => lines.length * 9 + 8));

      if (y + rowHeight > pageHeight - 42) {
        pdf.addPage();
        y = 42;
        drawHeader();
      }

      if (rowIndex % 2 === 1) {
        pdf.setFillColor(247, 248, 250);
        pdf.rect(startX, y - 14, tableWidth, rowHeight, "F");
      }

      let x = startX;
      pdf.setDrawColor(210, 210, 210);
      pdf.rect(startX, y - 14, tableWidth, rowHeight);
      values.forEach((value, index) => {
        const [, width] = columns[index];
        pdf.line(x, y - 14, x, y - 14 + rowHeight);
        const lines = wrappedValues[index];
        lines.forEach((line, lineIndex) => {
          pdf.text(line, x + 4, y + lineIndex * 9, { maxWidth: width - 8 });
        });
        x += width;
      });
      pdf.line(startX + tableWidth, y - 14, startX + tableWidth, y - 14 + rowHeight);
      y += rowHeight;
    });
    const pageCount = pdf.getNumberOfPages();
    for (let page = 1; page <= pageCount; page++) {
      pdf.setPage(page);
      pdf.setFontSize(9);
      pdf.text(
        `Page ${page} of ${pageCount} | Generated ${new Date(data.generatedAt).toLocaleString()}`,
        pageWidth - 36,
        pdf.internal.pageSize.getHeight() - 24,
        { align: "right" },
      );
    }
    pdf.save(
      `historical-gradebook-${data.offering.subjectCode}-${cleanSectionName || "section"}.pdf`,
    );
    toast.success("Historical gradebook PDF exported.");
  };

  const exportExcel = async () => {
    if (!gradebookData) return toast.error("No gradebook data is available.");
    try {
      const [{ default: XLSX }, data] = await Promise.all([
        import("xlsx"),
        Promise.resolve(gradebookData),
      ]);
      const worksheetData = [
        ["Faculty", data.offering.facultyName || ""],
        ["Subject Code", data.offering.subjectCode],
        ["Subject Name", cleanExportText(data.offering.subjectTitle)],
        ["Program", cleanExportText(data.offering.programName)],
        ["Section", cleanExportText(data.offering.sectionName)],
        ["Academic Year", data.offering.academicYear],
        ["Semester", data.offering.semester],
        [],
        [
          "Student ID",
          "Student Name",
          "Program",
          "Year Level",
          "Prelim",
          "Midterm",
          "Final",
          "Overall",
          "Remarks",
          "Status",
          "Passing Threshold",
        ],
        ...data.rows.map((row) => [
          row.studentId,
          row.name,
          row.programName || data.offering.programName || "",
          row.yearLevel || data.offering.yearLevel || "",
          row.periodResults.prelim,
          row.periodResults.midterm,
          row.periodResults.final,
          row.finalGrade,
          row.remarks,
          !row.finalized || row.finalGrade === null
            ? "Incomplete"
            : row.finalGrade >= data.passingThreshold
              ? "Passed"
              : "Failed",
          data.passingThreshold,
        ]),
      ];
      const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);
      worksheet["!autofilter"] = {
        ref: `A9:K${Math.max(9, data.rows.length + 9)}`,
      };
      worksheet["!cols"] = [
        { wch: 14 },
        { wch: 24 },
        { wch: 32 },
        { wch: 14 },
        { wch: 12 },
        { wch: 12 },
        { wch: 12 },
        { wch: 12 },
        { wch: 20 },
        { wch: 16 },
        { wch: 18 },
      ];
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Historical Gradebook");
      XLSX.writeFile(
        workbook,
        `historical-gradebook-${data.offering.subjectCode}-${cleanExportText(data.offering.sectionName) || "section"}.xlsx`,
      );
      toast.success("Historical gradebook Excel exported.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not export historical gradebook Excel.",
      );
    }
  };

  const exportDocx = async () => {
    if (!gradebookData) return toast.error("No gradebook data is available.");
    const data = gradebookData;
    const { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } =
      await import("docx");
    const header = new TableRow({
      children: [
        "Student ID",
        "Student Name",
        "Program",
        "Year Level",
        "Prelim",
        "Midterm",
        "Final",
        "Overall",
        "Remarks",
        "Status",
      ].map(
        (label) =>
          new TableCell({
            children: [
              new Paragraph({
                children: [new TextRun({ text: label, bold: true, color: "FFFFFF" })],
              }),
            ],
            shading: { fill: "800000" },
          }),
      ),
    });
    const table = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        header,
        ...data.rows.map(
          (row) =>
            new TableRow({
              children: [
                row.studentId,
                row.name,
                row.programName || data.offering.programName || "-",
                row.yearLevel || data.offering.yearLevel || "-",
                row.periodResults.prelim?.toFixed(2) ?? "Missing",
                row.periodResults.midterm?.toFixed(2) ?? "Missing",
                row.periodResults.final?.toFixed(2) ?? "Missing",
                row.finalGrade?.toFixed(2) ?? "Missing",
                row.remarks,
                !row.finalized || row.finalGrade === null
                  ? "Incomplete"
                  : row.finalGrade >= data.passingThreshold
                    ? "Passed"
                    : "Failed",
              ].map((value) => new TableCell({ children: [new Paragraph(String(value))] })),
            }),
        ),
      ],
    });
    const docxDocument = new Document({
      sections: [
        {
          properties: {},
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: "PIAT Historical Gradebook Report",
                  bold: true,
                  size: 32,
                  color: "800000",
                }),
              ],
            }),
            new Paragraph(`Faculty: ${data.offering.facultyName || "-"}`),
            new Paragraph(
              `${data.offering.subjectCode} - ${cleanExportText(data.offering.subjectTitle)}`,
            ),
            new Paragraph(
              `${data.offering.academicYear} | ${data.offering.semester} | ${cleanExportText(data.offering.programName) || "-"} | ${cleanExportText(data.offering.sectionName) || "-"}`,
            ),
            new Paragraph(`Generated: ${new Date(data.generatedAt).toLocaleString()}`),
            table,
          ],
        },
      ],
    });
    const blob = await Packer.toBlob(docxDocument);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `historical-gradebook-${data.offering.subjectCode}-${cleanExportText(data.offering.sectionName) || "section"}.docx`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success("Historical gradebook Word document exported.");
  };

  if (!offering) {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-sm text-muted-foreground">
            Subject offering not found or you do not have access to it.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link
          to="/dashboard/faculty/subjects"
          className="flex h-8 w-8 items-center justify-center rounded-lg border bg-card hover:bg-muted"
          aria-label="Back to subjects"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <h1 className="font-heading text-xl font-bold text-foreground">{offering.subjectCode}</h1>
          <p className="text-sm text-muted-foreground">{offering.subjectTitle}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
        <div>
          <p className="text-xs font-semibold text-amber-900">Historical gradebook</p>
          <p className="text-xs text-muted-foreground">
            {offering.academicYearCode} / {offering.semesterName} - read-only
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={exportPdf}>
            <Download className="mr-2 h-4 w-4" />
            PDF
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportDocx()}>
            <Download className="mr-2 h-4 w-4" />
            Word
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportExcel()}>
            <Download className="mr-2 h-4 w-4" />
            Excel
          </Button>
        </div>
      </div>

      <div className="rounded-xl border bg-card p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-heading text-sm font-semibold text-card-foreground">
            Subject Information
          </h2>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
            Read-only academic record
          </span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-sm">
          <div>
            <span className="text-xs text-muted-foreground">Subject Code</span>
            <p className="font-medium text-foreground">{offering.subjectCode}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Subject Name</span>
            <p className="font-medium text-foreground">{offering.subjectTitle}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Units</span>
            <p className="font-medium text-foreground">{offering.units}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Program</span>
            <p className="font-medium text-foreground">{offering.programName || "—"}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Year Level</span>
            <p className="font-medium text-foreground">{offering.yearLevel || "—"}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Semester</span>
            <p className="font-medium text-foreground">{offering.semesterName || "—"}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Academic Year</span>
            <p className="font-medium text-foreground">{offering.academicYearCode || "—"}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Schedule</span>
            <p className="font-medium text-foreground">{offering.schedule || "TBA"}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Room</span>
            <p className="font-medium text-foreground">{offering.room || "TBA"}</p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-heading text-sm font-semibold text-card-foreground">
            Enrolled Students ({filteredStudents.length})
          </h2>
          <div className="relative w-64">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search students..."
              className="w-full rounded-lg border bg-background py-2 pl-8 pr-3 text-xs focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-muted-foreground">Loading students...</p>
        ) : filteredStudents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No students enrolled in this subject.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="pb-2 pr-4">Student ID</th>
                  <th className="pb-2 pr-4">Student Name</th>
                  <th className="pb-2 pr-4">Attendance Status</th>
                  <th className="pb-2 pr-4">Prelim</th>
                  <th className="pb-2 pr-4">Midterm</th>
                  <th className="pb-2 pr-4">Final</th>
                  <th className="pb-2 pr-4">Overall</th>
                  <th className="pb-2">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((student) => {
                  const gradeRow = getGradebookRow(student.studentId);
                  return (
                    <tr key={student.id} className="border-b border-border/50">
                      <td className="py-2 pr-4 font-mono text-xs text-muted-foreground">
                        {student.studentId || student.id}
                      </td>
                      <td className="py-2 pr-4 text-foreground">
                        {student.firstName} {student.lastName}
                      </td>
                      <td className="py-2 pr-4 text-muted-foreground">
                        {attendanceStatus[student.id] || "Not Recorded"}
                      </td>
                      <td className="py-2 pr-4 font-medium text-foreground">
                        {gradeRow?.periodResults.prelim?.toFixed(2) ?? "Missing"}
                      </td>
                      <td className="py-2 pr-4 font-medium text-foreground">
                        {gradeRow?.periodResults.midterm?.toFixed(2) ?? "Missing"}
                      </td>
                      <td className="py-2 pr-4 font-medium text-foreground">
                        {gradeRow?.periodResults.final?.toFixed(2) ?? "Missing"}
                      </td>
                      <td className="py-2 pr-4 font-medium text-foreground">
                        {gradeRow?.finalGrade?.toFixed(2) ?? "Missing"}
                      </td>
                      <td className="py-2">
                        {gradeRow?.remarks ?? "Missing"}
                        {gradeRow && !gradeRow.finalized ? " · Incomplete" : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
