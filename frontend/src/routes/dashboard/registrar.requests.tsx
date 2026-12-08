import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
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

function RegistrarRequests() {
  const [types, setTypes] = useState<StudentRequestType[]>([]);
  const [requests, setRequests] = useState<StudentRequest[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [requestTypeId, setRequestTypeId] = useState("");
  const [selected, setSelected] = useState<StudentRequest | null>(null);
  const [remarks, setRemarks] = useState("");

  const load = () =>
    fetchStudentRequests({ search, status, requestTypeId })
      .then(setRequests)
      .catch(() => setRequests([]));

  useEffect(() => {
    fetchStudentRequestTypes()
      .then(setTypes)
      .catch(() => setTypes([]));
  }, []);

  useEffect(() => {
    load();
  }, [search, status, requestTypeId]);

  const updateStatus = async (nextStatus: StudentRequest["status"]) => {
    if (!selected) return;
    if ((nextStatus === "under_review" || nextStatus === "rejected") && !remarks.trim()) {
      return toast.error("Remarks are required");
    }
    try {
      await updateStudentRequestStatus(selected.id, { status: nextStatus, remarks });
      toast.success("Request status updated");
      setSelected(null);
      setRemarks("");
      load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update request");
    }
  };

  return (
    <div className="space-y-6">
      <RegistrarBreadcrumb current="Student Requests" />
      <h1 className="font-heading text-xl font-bold">Student Request Forms</h1>
      <div className="grid gap-3 md:grid-cols-3">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search student or request"
        />
        <select
          className="rounded-md border bg-background px-3 py-2 text-sm"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="">All statuses</option>
          {["pending", "under_review", "approved", "rejected", "completed"].map((value) => (
            <option key={value} value={value}>
              {value.replace("_", " ")}
            </option>
          ))}
        </select>
        <select
          className="rounded-md border bg-background px-3 py-2 text-sm"
          value={requestTypeId}
          onChange={(event) => setRequestTypeId(event.target.value)}
        >
          <option value="">All types</option>
          {types.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </select>
      </div>
      {selected && (
        <div className="rounded-lg border bg-card p-5">
          <h2 className="font-semibold">{selected.requestTypeName}</h2>
          <p className="mt-2 text-sm">
            <strong>Purpose:</strong> {selected.purpose || "-"}
          </p>
          <p className="text-sm">
            <strong>Details:</strong> {selected.details || "-"}
          </p>
          <textarea
            className="mt-3 min-h-20 w-full rounded-md border px-3 py-2 text-sm"
            value={remarks}
            onChange={(event) => setRemarks(event.target.value)}
            placeholder="Registrar remarks"
          />
          <div className="mt-3 flex gap-2">
            <Button variant="outline" onClick={() => updateStatus("under_review")}>
              Under Review
            </Button>
            <Button onClick={() => updateStatus("approved")}>Approve</Button>
            <Button variant="destructive" onClick={() => updateStatus("rejected")}>
              Reject
            </Button>
            <Button variant="outline" onClick={() => updateStatus("completed")}>
              Complete
            </Button>
          </div>
        </div>
      )}
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-primary text-left text-primary-foreground">
            <tr>
              <th className="px-4 py-3">Student</th>
              <th className="px-4 py-3">Request</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => (
              <tr key={request.id} className="border-t">
                <td className="px-4 py-3">
                  {request.studentNumber} - {request.firstName} {request.lastName}
                </td>
                <td className="px-4 py-3">{request.requestTypeName}</td>
                <td className="px-4 py-3 capitalize">{request.status.replace("_", " ")}</td>
                <td className="px-4 py-3">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSelected(request);
                      setRemarks(request.remarks || "");
                    }}
                  >
                    Review
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
