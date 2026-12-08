import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import {
  createStudentRequest,
  fetchStudentRequests,
  fetchStudentRequestTypes,
  type StudentRequest,
  type StudentRequestType,
} from "@/lib/api";
import { StudentBreadcrumb } from "@/components/StudentBreadcrumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

export const Route = createFileRoute("/dashboard/student/requests")({
  component: StudentRequests,
});

function StudentRequests() {
  const [types, setTypes] = useState<StudentRequestType[]>([]);
  const [requests, setRequests] = useState<StudentRequest[]>([]);
  const [requestTypeId, setRequestTypeId] = useState("");
  const [purpose, setPurpose] = useState("");
  const [details, setDetails] = useState("");
  const [open, setOpen] = useState(false);

  const load = () =>
    fetchStudentRequests()
      .then(setRequests)
      .catch(() => setRequests([]));
  useEffect(() => {
    fetchStudentRequestTypes()
      .then((items) => {
        setTypes(items);
        setRequestTypeId(items[0]?.id || "");
      })
      .catch(() => setTypes([]));
    load();
  }, []);

  const submit = async () => {
    if (!requestTypeId) return toast.error("Select a request type");
    if (!purpose.trim()) return toast.error("Purpose is required");
    try {
      await createStudentRequest({ requestTypeId, purpose, details });
      toast.success("Request submitted");
      setOpen(false);
      setPurpose("");
      setDetails("");
      load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit request");
    }
  };

  return (
    <div className="space-y-6">
      <StudentBreadcrumb current="Request Forms" />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-xl font-bold">Student Request Forms</h1>
          <p className="text-sm text-muted-foreground">Submit and track requests</p>
        </div>
        <Button onClick={() => setOpen((value) => !value)}>
          <Plus className="mr-2 h-4 w-4" />
          New Request
        </Button>
      </div>
      {open && (
        <div className="grid gap-4 rounded-lg border bg-card p-5 md:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Request type</span>
            <select
              className="w-full rounded-md border px-3 py-2"
              value={requestTypeId}
              onChange={(event) => setRequestTypeId(event.target.value)}
            >
              {types.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Purpose</span>
            <Input value={purpose} onChange={(event) => setPurpose(event.target.value)} />
          </label>
          <label className="space-y-1 text-sm md:col-span-2">
            <span className="font-medium">Supporting details</span>
            <textarea
              className="min-h-24 w-full rounded-md border px-3 py-2 text-sm"
              value={details}
              onChange={(event) => setDetails(event.target.value)}
            />
          </label>
          <div className="md:col-span-2 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submit}>Submit Request</Button>
          </div>
        </div>
      )}
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-primary text-left text-primary-foreground">
            <tr>
              <th className="px-4 py-3">Request</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Submitted</th>
              <th className="px-4 py-3">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => (
              <tr key={request.id} className="border-t">
                <td className="px-4 py-3">{request.requestTypeName}</td>
                <td className="px-4 py-3 capitalize">{request.status.replace("_", " ")}</td>
                <td className="px-4 py-3">
                  {request.submittedAt ? new Date(request.submittedAt).toLocaleString() : "-"}
                </td>
                <td className="px-4 py-3">{request.remarks || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
