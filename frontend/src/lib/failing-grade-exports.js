import { jsPDF } from "jspdf";
import * as XLSX from "xlsx";

export function buildFailingGradeExportRows(records) {
  return records
    .filter((record) => record.status === "failed")
    .map((record) => ({
      "Student ID": record.studentId,
      "Student Name": `${record.firstName} ${record.lastName}`,
      Program: record.program,
      "Year Level": record.yearLevel,
      "Academic Year": record.academicYear,
      Semester: record.semester,
      "Subject Code": record.subjectCode,
      "Subject Name": record.subjectName,
      Units: record.units ?? "",
      "Prelim Grade": record.prelimGrade ?? "",
      "Midterm Grade": record.midtermGrade ?? "",
      "Final Grade": record.finalGrade ?? "",
      "Overall Grade": record.grade ?? "",
      Remark: record.remark,
      "Grade Status": record.gradeStatus,
    }));
}

export function createFailingGradeWorkbook(records) {
  const exportRows = buildFailingGradeExportRows(records);
  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Failing Grades");
  return workbook;
}

export function createFailingGradePdf(records) {
  const exportRows = buildFailingGradeExportRows(records);
  const doc = new jsPDF({ orientation: "landscape" });
  doc.setFontSize(14);
  doc.text("PIAT Failing Grades Report", 14, 16);
  doc.setFontSize(9);
  let y = 24;
  const headers = [
    "#",
    "Student ID",
    "Name",
    "Code",
    "Subject",
    "AY",
    "Semester",
    "Units",
    "Prelim",
    "Midterm",
    "Final",
    "Overall",
    "Remark",
    "Status",
  ];
  const widths = [8, 28, 30, 24, 42, 24, 20, 10, 14, 14, 14, 14, 14, 14];
  let headerX = 14;
  headers.forEach((header, index) => {
    doc.rect(headerX, y - 5, widths[index], 8);
    doc.text(header, headerX + 1, y);
    headerX += widths[index];
  });
  y += 10;

  exportRows.forEach((row, index) => {
    if (y > 190) {
      doc.addPage();
      y = 16;
      let continuedHeaderX = 14;
      headers.forEach((header, headerIndex) => {
        doc.rect(continuedHeaderX, y - 5, widths[headerIndex], 8);
        doc.text(header, continuedHeaderX + 1, y);
        continuedHeaderX += widths[headerIndex];
      });
      y += 10;
    }
    const values = [
      `${index + 1}`,
      String(row["Student ID"]),
      String(row["Student Name"]),
      String(row["Subject Code"]),
      String(row["Subject Name"]),
      String(row["Academic Year"]),
      String(row.Semester),
      String(row.Units ?? "—"),
      String(row["Prelim Grade"] ?? "—"),
      String(row["Midterm Grade"] ?? "—"),
      String(row["Final Grade"] ?? "—"),
      String(row["Overall Grade"] ?? "—"),
      String(row.Remark),
      String(row["Grade Status"]),
    ];
    let x = 14;
    const linesByColumn = values.map((value, columnIndex) =>
      doc.splitTextToSize(value, widths[columnIndex] - 2),
    );
    const rowHeight = Math.max(10, Math.max(...linesByColumn.map((lines) => lines.length * 4)));
    values.forEach((value, columnIndex) => {
      doc.rect(x, y - rowHeight / 2, widths[columnIndex], rowHeight);
      doc.text(linesByColumn[columnIndex], x + 1, y);
      x += widths[columnIndex];
    });
    y += rowHeight + 2;
  });
  return doc;
}
