import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  fetchStudentRequest,
  fetchStudentRequests,
  fetchStudentRequestTypes,
  updateStudentRequestStatus,
  type StudentRequest,
  type StudentRequestType,
} from "@/lib/api";
import { RegistrarBreadcrumb } from "@/components/RegistrarBreadcrumb";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export const Route = createFileRoute("/dashboard/registrar/requests")({
  component: RegistrarRequests,
});

const requestStatuses = [
  { value: "", label: "All Requests" },
  { value: "pending", label: "Pending Requests" },
  { value: "approved", label: "Approved Requests" },
  { value: "rejected", label: "Rejected Requests" },
];

function RegistrarRequests() {
  const [types, setTypes] = useState<StudentRequestType[]>([]);
  const [requests, setRequests] = useState<StudentRequest[]>([]);
  const [academicYears, setAcademicYears] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [requestTypeId, setRequestTypeId] = useState("");
  const [academicYear, setAcademicYear] = useState("");
  const [selected, setSelected] = useState<StudentRequest | null>(null);
  const [remarks, setRemarks] = useState("");
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await fetchStudentRequests({ search, status, requestTypeId, academicYear });
      setRequests(rows);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load student requests");
    } finally {
      setLoading(false);
    }
  }, [search, status, requestTypeId, academicYear]);

  useEffect(() => {
    fetchStudentRequestTypes()
      .then(setTypes)
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : "Could not load request types"),
      );
    fetchStudentRequests()
      .then((rows) =>
        setAcademicYears(
          [
            ...new Set(
              rows
                .map((request) => request.academicYear)
                .filter((year): year is string => Boolean(year)),
            ),
          ].sort(),
        ),
      )
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : "Could not load academic years"),
      );
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openRequest = async (request: StudentRequest) => {
    try {
      const fullRequest = await fetchStudentRequest(request.id);
      setSelected(fullRequest);
      setRemarks(fullRequest.remarks || "");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not open request");
    }
  };

  const updateStatus = async (nextStatus: "approved" | "rejected") => {
    if (!selected) return;
    if (nextStatus === "rejected" && !remarks.trim()) {
      return toast.error("Add a reason before rejecting this request");
    }
    setUpdating(true);
    try {
      await updateStudentRequestStatus(selected.id, { status: nextStatus, remarks });
      toast.success(`Request ${nextStatus}`);
      setSelected(null);
      setRemarks("");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update request");
    } finally {
      setUpdating(false);
    }
  };

  const fullName = (request: StudentRequest) =>
    [request.firstName, request.middleName, request.lastName, request.suffix]
      .filter(Boolean)
      .join(" ");

  return (
    <div className="space-y-6">
      <RegistrarBreadcrumb current="Student Requests" />
      <div>
        <h1 className="font-heading text-xl font-bold">Request Management</h1>
        <p className="text-sm text-muted-foreground">
          Review complete student forms and record the Registrar's decision.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Request status">
        {requestStatuses.map((item) => (
          <Button
            key={item.value}
            size="sm"
            variant={status === item.value ? "default" : "outline"}
            onClick={() => setStatus(item.value)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search student name or ID"
          aria-label="Search student name or ID"
        />
        <select
          className="rounded-md border bg-background px-3 py-2 text-sm"
          value={requestTypeId}
          onChange={(event) => setRequestTypeId(event.target.value)}
          aria-label="Filter by request type"
        >
          <option value="">All request types</option>
          {types.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </select>
        <select
          className="rounded-md border bg-background px-3 py-2 text-sm"
          value={academicYear}
          onChange={(event) => setAcademicYear(event.target.value)}
          aria-label="Filter by academic year"
        >
          <option value="">All academic years</option>
          {academicYears.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </select>
        <p className="self-center text-sm text-muted-foreground">
          {requests.length} request{requests.length === 1 ? "" : "s"}
        </p>
      </div>

      {selected && (
        <section className="space-y-4 rounded-lg border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">{selected.requestTypeName}</h2>
              <p className="text-sm text-muted-foreground">
                Reference: {selected.referenceNumber || selected.id} · Submitted{" "}
                {selected.submittedAt ? new Date(selected.submittedAt).toLocaleString() : "-"}
              </p>
            </div>
            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium capitalize text-amber-900">
              {selected.status.replace("_", " ")}
            </span>
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="font-medium">Student ID</dt>
              <dd>{selected.studentNumber || "-"}</dd>
            </div>
            <div>
              <dt className="font-medium">Full name</dt>
              <dd>{fullName(selected) || "-"}</dd>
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
              <dt className="font-medium">Student's reason</dt>
              <dd className="whitespace-pre-wrap">{selected.purpose || "-"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-medium">Supporting information</dt>
              <dd className="whitespace-pre-wrap">{selected.details || "None provided"}</dd>
            </div>
          </dl>
          {selected.history && selected.history.length > 0 && (
            <div className="space-y-1 border-t pt-3 text-sm">
              <h3 className="font-medium">Request activity</h3>
              {selected.history.map((entry) => (
                <p key={entry.id} className="text-muted-foreground">
                  {entry.status.replace("_", " ")} · {new Date(entry.changedAt).toLocaleString()}
                  {entry.changedByName ? ` · ${entry.changedByName}` : ""}
                  {entry.remarks ? ` — ${entry.remarks}` : ""}
                </p>
              ))}
            </div>
          )}
          {selected.status !== "approved" && selected.status !== "rejected" && (
            <div className="space-y-3 border-t pt-4">
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Registrar remarks</span>
                <textarea
                  className="min-h-20 w-full rounded-md border bg-background px-3 py-2"
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value)}
                  maxLength={2000}
                  placeholder="Explain the decision or provide guidance to the student."
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void updateStatus("approved")} disabled={updating}>
                  {updating ? "Saving..." : "Approve"}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => void updateStatus("rejected")}
                  disabled={updating}
                >
                  Reject
                </Button>
                <Button variant="outline" onClick={() => setSelected(null)} disabled={updating}>
                  Close
                </Button>
              </div>
            </div>
          )}
          {(selected.status === "approved" || selected.status === "rejected") && (
            <Button variant="outline" onClick={() => setSelected(null)}>
              Close details
            </Button>
          )}
        </section>
      )}

      <div className="space-y-3">
        {loading ? (
          <p className="rounded-lg border p-5 text-sm text-muted-foreground">Loading requests...</p>
        ) : requests.length === 0 ? (
          <p className="rounded-lg border p-5 text-sm text-muted-foreground">
            No requests match these filters.
          </p>
        ) : (
          requests.map((request) => (
            <article
              key={request.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4"
            >
              <div>
                <h3 className="font-medium">
                  {fullName(request) || "Student"} · {request.studentNumber}
                </h3>
                <p className="text-sm">{request.requestTypeName}</p>
                <p className="text-sm text-muted-foreground">
                  {request.referenceNumber || request.id} ·{" "}
                  {request.academicYear || "Academic year not provided"} ·{" "}
                  {request.submittedAt ? new Date(request.submittedAt).toLocaleString() : "-"}
                </p>
                <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                  {request.purpose || "No reason provided"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-muted px-3 py-1 text-xs capitalize">
                  {request.status.replace("_", " ")}
                </span>
                <Button size="sm" variant="outline" onClick={() => void openRequest(request)}>
                  Review full request
                </Button>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
