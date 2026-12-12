import {
  AlignmentType,
  Document,
  Paragraph,
  Packer,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { jsPDF } from "jspdf";
import type { StudentRequest } from "@/lib/api";

function displayDate(timestamp?: number | null) {
  return timestamp ? new Date(timestamp).toLocaleDateString() : "Not provided";
}

function studentName(request: StudentRequest) {
  return [request.firstName, request.middleName, request.lastName, request.suffix]
    .filter(Boolean)
    .join(" ");
}

function documentFields(request: StudentRequest) {
  return [
    ["Reference Number", request.referenceNumber || request.id],
    ["Request Type", request.requestTypeName || request.requestTypeCode || "Request Form"],
    ["Date of Request", displayDate(request.submittedAt)],
    ["Student ID", request.studentNumber || "Not provided"],
    ["Full Name", studentName(request) || "Not provided"],
    ["Program", request.programName || "Not provided"],
    ["Year Level", request.yearLevel || "Not provided"],
    ["Subject", request.subject || "Not applicable"],
    ["Academic Year", request.academicYear || "Not applicable"],
  ];
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function createPdf(request: StudentRequest) {
  const pdf = new jsPDF();
  const pageWidth = pdf.internal.pageSize.getWidth();
  const left = 20;
  const right = pageWidth - left;
  let y = 20;

  const addText = (text: string, size = 11, bold = false) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(text, right - left);
    const height = lines.length * (size * 0.45);
    if (y + height > 275) {
      pdf.addPage();
      y = 20;
    }
    pdf.text(lines, left, y);
    y += height + 4;
  };

  pdf.setTextColor(128, 0, 0);
  addText("PIAT", 16, true);
  pdf.setTextColor(0, 0, 0);
  addText("PHILTECH INSTITUTE OF ARTS AND TECHNOLOGY INC.", 12, true);
  addText("OFFICIAL STUDENT REQUEST FORM", 13, true);
  pdf.setDrawColor(128, 0, 0);
  pdf.line(left, y, right, y);
  y += 9;

  for (const [label, value] of documentFields(request)) {
    addText(`${label}: ${value}`, 10);
  }
  y += 3;
  addText("Request Details", 11, true);
  addText(request.details?.trim() || "No additional supporting details provided.", 10);
  addText("Student's Reason", 11, true);
  addText(request.purpose?.trim() || "Not provided", 10);
  addText("Registrar's Decision", 11, true);
  addText("APPROVED", 10, true);
  addText(`Registrar's Remarks: ${request.remarks?.trim() || "None"}`, 10);
  addText(`Approval Date: ${displayDate(request.reviewedAt)}`, 10);
  y += 18;
  addText("____________________________________", 10);
  addText("Authorized Registrar Signature", 10);

  return pdf.output("blob");
}

function createDocx(request: StudentRequest) {
  const rows = documentFields(request).map(
    ([label, value]) =>
      new TableRow({
        children: [
          new TableCell({
            width: { size: 35, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                children: [new TextRun({ text: label, bold: true })],
              }),
            ],
          }),
          new TableCell({
            width: { size: 65, type: WidthType.PERCENTAGE },
            children: [new Paragraph(value)],
          }),
        ],
      }),
  );
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: "PIAT",
            heading: "Heading1",
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({
            text: "PHILTECH INSTITUTE OF ARTS AND TECHNOLOGY INC.",
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({
            text: "OFFICIAL STUDENT REQUEST FORM",
            heading: "Heading2",
            alignment: AlignmentType.CENTER,
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows,
          }),
          new Paragraph({ text: "Request Details", heading: "Heading3" }),
          new Paragraph(request.details?.trim() || "No additional supporting details provided."),
          new Paragraph({ text: "Student's Reason", heading: "Heading3" }),
          new Paragraph(request.purpose?.trim() || "Not provided"),
          new Paragraph({ text: "Registrar's Decision", heading: "Heading3" }),
          new Paragraph("APPROVED"),
          new Paragraph(`Registrar's Remarks: ${request.remarks?.trim() || "None"}`),
          new Paragraph(`Approval Date: ${displayDate(request.reviewedAt)}`),
          new Paragraph(""),
          new Paragraph("____________________________________"),
          new Paragraph("Authorized Registrar Signature"),
        ],
      },
    ],
  });
  return Packer.toBlob(document);
}

export async function downloadStudentRequestDocument(
  request: StudentRequest,
  format: "pdf" | "docx",
) {
  if (request.status !== "approved") {
    throw new Error("Only approved requests can be exported");
  }
  const reference = (request.referenceNumber || request.id).replace(/[^a-zA-Z0-9-]/g, "-");
  const blob = format === "pdf" ? createPdf(request) : await createDocx(request);
  downloadBlob(blob, `${reference}.${format}`);
}
