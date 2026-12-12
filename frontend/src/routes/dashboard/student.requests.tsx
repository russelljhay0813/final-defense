import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Download, FileText, Plus, Printer } from "lucide-react";
import {
  createStudentRequest,
  fetchApprovedStudentRequestDocument,
  fetchStudentRequest,
  fetchStudentRequests,
  fetchStudentRequestTypes,
  type StudentRequest,
  type StudentRequestType,
} from "@/lib/api";
import { downloadStudentRequestDocument } from "@/lib/student-request-documents";
import { StudentBreadcrumb } from "@/components/StudentBreadcrumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

export const Route = createFileRoute("/dashboard/student/requests")({
  component: StudentRequests,
});

function statusLabel(status: StudentRequest["status"]) {
  return status.replace("_", " ");
}

function statusClass(status: StudentRequest["status"]) {
  if (status === "approved") return "bg-green-100 text-green-800";
  if (status === "rejected") return "bg-red-100 text-red-800";
  return "bg-amber-100 text-amber-900";
}

function StudentRequests() {
  const [types, setTypes] = useState<StudentRequestType[]>([]);
  const [requests, setRequests] = useState<StudentRequest[]>([]);
  const [requestTypeId, setRequestTypeId] = useState("");
  const [purpose, setPurpose] = useState("");
  const [subject, setSubject] = useState("");
  const [academicYear, setAcademicYear] = useState("");
  const [details, setDetails] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [exportingId, setExportingId] = useState("");
  const [selected, setSelected] = useState<StudentRequest | null>(null);

  const load = useCallback(async () => {
    try {
      setRequests(await fetchStudentRequests());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load request history");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStudentRequestTypes()
      .then((items) => {
        setTypes(items);
        setRequestTypeId(items[0]?.id || "");
      })
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : "Could not load request types"),
      );
    void load();
  }, [load]);

  const submit = async () => {
    if (!requestTypeId) return toast.error("Select a request type");
    if (!purpose.trim()) return toast.error("Your reason is required");
    setSubmitting(true);
    try {
      const created = await createStudentRequest({
        requestTypeId,
        purpose,
        subject,
        academicYear,
        details,
      });
      toast.success(
        `Request submitted${created.referenceNumber ? `: ${created.referenceNumber}` : ""}`,
      );
      setOpen(false);
      setPurpose("");
      setSubject("");
      setAcademicYear("");
      setDetails("");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit request");
    } finally {
      setSubmitting(false);
    }
  };

  const viewRequest = async (request: StudentRequest) => {
    try {
      setSelected(await fetchStudentRequest(request.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not open request");
    }
  };

  const exportRequest = async (id: string, format: "pdf" | "docx") => {
    setExportingId(`${id}:${format}`);
    try {
      const savedRequest = await fetchApprovedStudentRequestDocument(id);
      await downloadStudentRequestDocument(savedRequest, format);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : `Could not create ${format.toUpperCase()}`,
      );
    } finally {
      setExportingId("");
    }
  };

  return (
    <div className="space-y-6">
      <StudentBreadcrumb current="Request Forms" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-bold">Student Request Forms</h1>
          <p className="text-sm text-muted-foreground">
            Submit official requests and track registrar decisions.
          </p>
        </div>
        <Button onClick={() => setOpen((value) => !value)}>
          <Plus className="mr-2 h-4 w-4" />
          New Request
        </Button>
      </div>

      {open && (
        <section className="grid gap-4 rounded-lg border bg-card p-5 md:grid-cols-2">
          <p className="text-sm text-muted-foreground md:col-span-2">
            Your student ID, name, program, and year level are included from your student record.
          </p>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Request type *</span>
            <select
              className="w-full rounded-md border bg-background px-3 py-2"
              value={requestTypeId}
              onChange={(event) => setRequestTypeId(event.target.value)}
              required
            >
              <option value="">Select request type</option>
              {types.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Subject (if applicable)</span>
            <Input value={subject} onChange={(event) => setSubject(event.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Academic year (if applicable)</span>
            <Input
              value={academicYear}
              onChange={(event) => setAcademicYear(event.target.value)}
              placeholder="e.g. 2026-2027"
            />
          </label>
          <label className="space-y-1 text-sm md:col-span-2">
            <span className="font-medium">Reason for request *</span>
            <textarea
              className="min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={purpose}
              onChange={(event) => setPurpose(event.target.value)}
              maxLength={2000}
              required
            />
          </label>
          <label className="space-y-1 text-sm md:col-span-2">
            <span className="font-medium">Supporting information</span>
            <textarea
              className="min-h-24 w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={details}
              onChange={(event) => setDetails(event.target.value)}
              maxLength={10000}
              placeholder="Add any information the Registrar needs to review this request."
            />
          </label>
          <div className="flex justify-end gap-2 md:col-span-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={submitting || !types.length}>
              {submitting ? "Submitting..." : "Submit Request"}
            </Button>
          </div>
        </section>
      )}

      {selected && (
        <section className="space-y-3 rounded-lg border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">{selected.requestTypeName}</h2>
              <p className="text-sm text-muted-foreground">
                Reference: {selected.referenceNumber || selected.id}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setSelected(null)}>
              Close details
            </Button>
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="font-medium">Student ID</dt>
              <dd>{selected.studentNumber || "-"}</dd>
            </div>
            <div>
              <dt className="font-medium">Student name</dt>
              <dd>
                {[selected.firstName, selected.middleName, selected.lastName, selected.suffix]
                  .filter(Boolean)
                  .join(" ") || "-"}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Program</dt>
              <dd>{selected.programName || "-"}</dd>
            </div>
            <div>
              <dt className="font-medium">Year level</dt>
              <dd>{selected.yearLevel || "-"}</dd>
            </div>
            <div>
              <dt className="font-medium">Subject</dt>
              <dd>{selected.subject || "-"}</dd>
            </div>
            <div>
              <dt className="font-medium">Academic year</dt>
              <dd>{selected.academicYear || "-"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-medium">Reason</dt>
              <dd className="whitespace-pre-wrap">{selected.purpose || "-"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-medium">Supporting information</dt>
              <dd className="whitespace-pre-wrap">{selected.details || "-"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-medium">Registrar remarks</dt>
              <dd className="whitespace-pre-wrap">{selected.remarks || "No remarks"}</dd>
            </div>
          </dl>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-semibold">Request History</h2>
        {loading ? (
          <p className="rounded-lg border p-5 text-sm text-muted-foreground">Loading requests...</p>
        ) : requests.length === 0 ? (
          <p className="rounded-lg border p-5 text-sm text-muted-foreground">
            No requests submitted yet.
          </p>
        ) : (
          requests.map((request) => (
            <article key={request.id} className="space-y-3 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-medium">{request.requestTypeName}</h3>
                  <p className="text-sm text-muted-foreground">
                    {request.referenceNumber || request.id} · Submitted{" "}
                    {request.submittedAt ? new Date(request.submittedAt).toLocaleString() : "-"}
                  </p>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-medium capitalize ${statusClass(request.status)}`}
                >
                  {statusLabel(request.status)}
                </span>
              </div>
              <p className="text-sm">
                <span className="font-medium">Reason:</span> {request.purpose || "-"}
              </p>
              {request.remarks && (
                <p className="whitespace-pre-wrap text-sm">
                  <span className="font-medium">Registrar remarks:</span> {request.remarks}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void viewRequest(request)}>
                  <FileText className="mr-2 h-4 w-4" />
                  View submitted form
                </Button>
                {request.status === "approved" && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(exportingId)}
                      onClick={() => void exportRequest(request.id, "pdf")}
                    >
                      <Download className="mr-2 h-4 w-4" />
                      {exportingId === `${request.id}:pdf` ? "Preparing PDF..." : "Download PDF"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(exportingId)}
                      onClick={() => void exportRequest(request.id, "docx")}
                    >
                      <Printer className="mr-2 h-4 w-4" />
                      {exportingId === `${request.id}:docx` ? "Preparing DOCX..." : "Download DOCX"}
                    </Button>
                  </>
                )}
              </div>
            </article>
          ))
        )}
      </section>
    </div>
  );
}
