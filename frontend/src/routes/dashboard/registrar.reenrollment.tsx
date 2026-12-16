import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Search, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import {
  fetchEligibleReenrollments,
  reenrollStudent,
  bulkReenrollStudents,
  type EligibleReenrollment,
  type StudentRegistration,
} from "@/lib/api";
import { getApprovedStudents, REGISTRATIONS_EVENT } from "@/lib/registrations-store";
import { toast } from "sonner";

export const Route = createFileRoute("/dashboard/registrar/reenrollment")({
  component: RegistrarReenrollment,
});

function RegistrarReenrollment() {
  const [students, setStudents] = useState<StudentRegistration[]>([]);
  const [eligible, setEligible] = useState<EligibleReenrollment[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<Awaited<
    ReturnType<typeof bulkReenrollStudents>
  > | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const loadEligible = async () => {
    try {
      const data = await fetchEligibleReenrollments();
      setEligible(data);
      setLoadError(null);
    } catch (error) {
      console.error("Failed to load eligible re-enrollments.", error);
      setLoadError("Unable to load eligible students. Please try again later.");
    }
  };

  const loadStudents = async () => {
    try {
      const data = await getApprovedStudents();
      setStudents(data);
    } catch (error) {
      console.error("Failed to load approved students.", error);
      setLoadError("Unable to load student records. Please try again later.");
    }
  };

  useEffect(() => {
    loadEligible();
    loadStudents();
    const onChange = () => {
      loadEligible();
      loadStudents();
    };
    window.addEventListener(REGISTRATIONS_EVENT, onChange);
    return () => window.removeEventListener(REGISTRATIONS_EVENT, onChange);
  }, []);

  useEffect(() => {
    setSelectedIds(new Set());
    setBulkResult(null);
    setPage(1);
  }, [search]);

  const filteredEligible = eligible.filter((s) => {
    const q = search.toLowerCase();
    return (
      `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
      s.studentId.toLowerCase().includes(q) ||
      (s.program && s.program.toLowerCase().includes(q))
    );
  });
  const totalPages = Math.max(1, Math.ceil(filteredEligible.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedEligible = filteredEligible.slice((safePage - 1) * pageSize, safePage * pageSize);
  const visibleIds = paginatedEligible
    .filter((student) => student.canProcess !== false)
    .map((student) => student.studentId);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((studentId) => selectedIds.has(studentId));

  const toggleVisibleSelection = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) visibleIds.forEach((studentId) => next.delete(studentId));
      else visibleIds.forEach((studentId) => next.add(studentId));
      return next;
    });
  };

  const eligibleCount = eligible.filter((student) => student.canProcess === true).length;
  const awaitingCount = eligible.filter(
    (student) => student.eligibilityStatus === "eligible",
  ).length;

  const handleBulkReenroll = async () => {
    const selected = filteredEligible.filter((student) => selectedIds.has(student.studentId));
    if (selected.length === 0 || loading) return;
    if (!window.confirm(`Approve re-enrollment for ${selected.length} selected students?`)) return;

    setLoading(true);
    setBulkResult(null);
    try {
      const result = await bulkReenrollStudents(selected.map((student) => student.studentId));
      setBulkResult(result);
      setSelectedIds(
        new Set(
          [...result.partial, ...result.rejected, ...result.skipped, ...result.failed].map(
            (item) => item.studentId,
          ),
        ),
      );
      if (result.successful.length > 0 || result.partial.length > 0) {
        toast.success(
          `${result.successful.length} fully enrolled, ${result.partial.length} partially enrolled.`,
        );
      }
      if (result.rejected.length + result.skipped.length + result.failed.length > 0) {
        toast.error("Some students were rejected, skipped, or failed processing.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Bulk processing failed");
    }
    await Promise.all([loadEligible(), loadStudents()]);
    setLoading(false);
  };

  const handleApproveAllEligible = async () => {
    const eligibleIds = eligible
      .filter((student) => student.canProcess === true)
      .map((student) => student.studentId);
    if (eligibleIds.length === 0 || loading) return;
    if (!window.confirm(`Approve all ${eligibleIds.length} eligible students?`)) return;
    setLoading(true);
    setBulkResult(null);
    try {
      const result = await bulkReenrollStudents(eligibleIds);
      setBulkResult(result);
      setSelectedIds(
        new Set(
          [...result.partial, ...result.rejected, ...result.skipped, ...result.failed].map(
            (item) => item.studentId,
          ),
        ),
      );
      toast.success(
        `${result.successful.length} fully enrolled, ${result.partial.length} partially enrolled.`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Bulk approval failed");
    }
    await Promise.all([loadEligible(), loadStudents()]);
    setLoading(false);
  };

  const handleReenroll = async (student: EligibleReenrollment) => {
    if (!confirm(`Approve re-enrollment for ${student.firstName} ${student.lastName}?`)) return;
    setLoading(true);
    try {
      const result = await reenrollStudent(student.studentId, {});
      toast.success(
        result.enrollmentStatus === "partial"
          ? "Partial re-enrollment recorded; some subjects need review or lack active offerings."
          : "Re-enrollment approved for the next academic term.",
      );
      loadEligible();
      loadStudents();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to process re-enrollment");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Re-enrollment</h1>
        <p className="text-sm text-muted-foreground">
          Approve re-enrollment for students with finalized grades
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">Eligible Students</p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground">{eligibleCount}</p>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">Total Active Students</p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground">{students.length}</p>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">Awaiting Re-enrollment</p>
          <p className="mt-1 font-heading text-2xl font-bold text-warning">{awaitingCount}</p>
        </div>
      </div>

      {loadError && (
        <p className="text-sm text-destructive" role="alert">
          {loadError}
        </p>
      )}

      <div className="rounded-xl border bg-card p-3 shadow-sm">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="relative w-full max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, ID, or program..."
              className="w-full rounded-lg border bg-background py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-sm text-muted-foreground">{selectedIds.size} selected</span>
            <button
              type="button"
              onClick={handleApproveAllEligible}
              disabled={loading || eligibleCount === 0}
              className="rounded-lg bg-success px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {loading ? "Approving..." : "Approve All Eligible"}
            </button>
            <button
              type="button"
              onClick={handleBulkReenroll}
              disabled={loading || selectedIds.size === 0}
              className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {loading ? "Approving..." : "Approve Selected"}
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              disabled={selectedIds.size === 0 || loading}
              className="rounded-lg border px-3 py-2 text-sm font-medium text-foreground disabled:opacity-50"
            >
              Clear Selection
            </button>
          </div>
        </div>
      </div>

      {bulkResult && (
        <div className="rounded-lg border bg-card p-3 text-sm" role="status">
          <p>
            {bulkResult.counts.fullyEnrolled} fully enrolled, {bulkResult.counts.partiallyEnrolled}{" "}
            partially enrolled, {bulkResult.counts.skipped} skipped, {bulkResult.counts.failed}{" "}
            rejected or failed.
          </p>
          {bulkResult.partial.length > 0 && (
            <ul className="mt-2 list-inside list-disc text-amber-700">
              {bulkResult.partial.map((item) => (
                <li key={item.studentId}>
                  {item.studentId}: partial - {item.enrollmentsCreated} added of{" "}
                  {item.eligibleOfferingCount} eligible; {item.reviewSubjectCount} require review,{" "}
                  {item.unavailableSubjectCount} have no active offering.
                </li>
              ))}
            </ul>
          )}
          {bulkResult.failed.length > 0 && (
            <ul className="mt-2 list-inside list-disc text-destructive">
              {bulkResult.failed.map((failure) => (
                <li key={failure.studentId}>
                  {failure.studentId}: {failure.message}
                </li>
              ))}
            </ul>
          )}
          {bulkResult.rejected.length > 0 && (
            <ul className="mt-2 list-inside list-disc text-amber-700">
              {bulkResult.rejected.map((item) => (
                <li key={item.studentId}>
                  {item.studentId}: rejected - {item.message}
                </li>
              ))}
            </ul>
          )}
          {bulkResult.skipped.length > 0 && (
            <ul className="mt-2 list-inside list-disc text-muted-foreground">
              {bulkResult.skipped.map((item) => (
                <li key={item.studentId}>
                  {item.studentId}: skipped - {item.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="max-h-[calc(100vh-22rem)] overflow-auto rounded-xl border bg-card shadow-sm">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur">
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left">
                <input
                  type="checkbox"
                  aria-label="Select all eligible students on this page"
                  checked={allVisibleSelected}
                  onChange={toggleVisibleSelection}
                  disabled={visibleIds.length === 0 || loading}
                />
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Student ID</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Program</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Current Year
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                Current Semester
              </th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
              <th className="px-4 py-3 text-left font-medium text-muted-foreground">Action</th>
            </tr>
          </thead>
          <tbody>
            {paginatedEligible.map((s, i) => (
              <motion.tr
                key={s.studentId}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: i * 0.04 }}
                className="border-b last:border-0 hover:bg-muted/30 transition-colors"
              >
                <td className="px-4 py-3">
                  <input
                    type="checkbox"
                    aria-label={`Select ${s.firstName} ${s.lastName}`}
                    checked={selectedIds.has(s.studentId)}
                    disabled={s.canProcess === false || loading}
                    onChange={() =>
                      setSelectedIds((current) => {
                        const next = new Set(current);
                        if (next.has(s.studentId)) next.delete(s.studentId);
                        else next.add(s.studentId);
                        return next;
                      })
                    }
                  />
                </td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{s.studentId}</td>
                <td className="px-4 py-3 font-medium text-foreground">
                  {s.firstName} {s.lastName}
                </td>
                <td className="px-4 py-3 text-muted-foreground">{s.program}</td>
                <td className="px-4 py-3 text-muted-foreground">{s.yearLevel}</td>
                <td className="px-4 py-3 text-muted-foreground">{s.semester}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      s.eligibilityStatus === "eligible"
                        ? "bg-success/10 text-success"
                        : s.eligibilityStatus === "processed"
                          ? "bg-muted text-muted-foreground"
                          : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {s.eligibilityStatus?.replace("_", " ") || "Eligible"}
                  </span>
                  {s.eligibilityReason && (
                    <p className="mt-1 max-w-52 text-xs text-muted-foreground">
                      {s.eligibilityReason}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <button
                    onClick={() => handleReenroll(s)}
                    disabled={loading || s.canProcess === false}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  >
                    <ArrowRight className="h-3.5 w-3.5" /> Approve Re-enrollment
                  </button>
                </td>
              </motion.tr>
            ))}
            {paginatedEligible.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                  No eligible students for re-enrollment
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:justify-between">
        <p className="text-muted-foreground">
          Showing {filteredEligible.length === 0 ? 0 : (safePage - 1) * pageSize + 1}-
          {Math.min(safePage * pageSize, filteredEligible.length)} of {filteredEligible.length}{" "}
          students
        </p>
        <div className="flex items-center gap-2">
          <label className="text-muted-foreground" htmlFor="reenrollment-page-size">
            Rows
          </label>
          <select
            id="reenrollment-page-size"
            value={pageSize}
            onChange={(event) => {
              setPageSize(Number(event.target.value));
              setPage(1);
            }}
            className="rounded-lg border bg-card px-2 py-1.5 text-foreground"
          >
            <option value={10}>10</option>
            <option value={25}>25</option>
            <option value={50}>50</option>
          </select>
          <button
            type="button"
            aria-label="Previous page"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={safePage <= 1}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 disabled:opacity-50"
          >
            <ChevronLeft className="h-4 w-4" />
            Previous
          </button>
          <span className="min-w-20 text-center text-muted-foreground">
            Page {safePage} of {totalPages}
          </span>
          <button
            type="button"
            aria-label="Next page"
            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            disabled={safePage >= totalPages}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 disabled:opacity-50"
          >
            Next
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
