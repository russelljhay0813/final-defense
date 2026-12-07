import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Search,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  exportStudentApplicationsCsv,
  fetchStudentApplications,
  processStudentApplication,
  processStudentApplicationsBulk,
  type StudentApplication,
  type StudentApplicationFilters,
  type StudentApplicationList,
  type StudentApplicationPageSize,
} from "@/lib/api";

export const Route = createFileRoute("/dashboard/registrar/registrations")({
  component: RegistrarRegistrations,
});

const initialList: StudentApplicationList = {
  data: [],
  total: 0,
  page: 1,
  pageSize: 10,
  totalPages: 1,
  statusCounts: {},
  filterOptions: { programs: [], yearLevels: [], academicYears: [], semesters: [] },
};

const pageSizes: StudentApplicationPageSize[] = [10, 25, 50, 100, "all"];

function applicationName(application: StudentApplication) {
  return [application.firstName, application.middleName, application.lastName, application.suffix]
    .filter(Boolean)
    .join(" ");
}

function formatDate(timestamp: number | null | undefined) {
  if (!timestamp || !Number.isFinite(Number(timestamp))) return "Date not recorded";
  return new Date(timestamp).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function MissingValue({ value }: { value: string | null | undefined }) {
  if (value?.trim()) return <>{value}</>;
  return <span className="font-medium text-amber-700 dark:text-amber-400">Not yet provided</span>;
}

function statusLabel(status: string | null | undefined) {
  switch (status?.toLowerCase()) {
    case "pending":
      return "Pending review";
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    default:
      return "Status not set";
  }
}

function applicationStatusClass(status: string | null | undefined) {
  switch (status?.toLowerCase()) {
    case "approved":
      return "bg-success/10 text-success";
    case "rejected":
      return "bg-destructive/10 text-destructive";
    case "pending":
      return "bg-warning/10 text-warning";
    default:
      return "bg-muted text-muted-foreground";
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function RegistrarRegistrations() {
  const [list, setList] = useState(initialList);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("pending");
  const [programId, setProgramId] = useState("");
  const [yearLevel, setYearLevel] = useState("");
  const [academicYearId, setAcademicYearId] = useState("");
  const [semesterId, setSemesterId] = useState("");
  const [submittedFrom, setSubmittedFrom] = useState("");
  const [submittedTo, setSubmittedTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<StudentApplicationPageSize>(10);
  const [sortBy, setSortBy] = useState<StudentApplicationFilters["sortBy"]>();
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedApplication, setSelectedApplication] = useState<StudentApplication | null>(null);
  const [rejectingApplication, setRejectingApplication] = useState<StudentApplication | null>(null);
  const [bulkRejecting, setBulkRejecting] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const [submittingRejection, setSubmittingRejection] = useState(false);
  const [bulkResult, setBulkResult] = useState<{
    successful: { id: string; studentId: string; status: string }[];
    failed: { id: string; error: string; details?: string[] }[];
  } | null>(null);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);

  const filters = useMemo<StudentApplicationFilters>(
    () => ({
      search,
      status,
      programId,
      yearLevel,
      academicYearId,
      semesterId,
      submittedFrom,
      submittedTo,
      sortBy,
      sortDirection,
    }),
    [
      search,
      status,
      programId,
      yearLevel,
      academicYearId,
      semesterId,
      submittedFrom,
      submittedTo,
      sortBy,
      sortDirection,
    ],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    fetchStudentApplications(filters, page, pageSize)
      .then((result) => {
        if (active) {
          setList(result);
          if (result.page !== page) setPage(result.page);
        }
      })
      .catch((error: unknown) => {
        if (active) setLoadError(errorMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, page, pageSize, reloadKey]);

  const changeFilters = (update: () => void) => {
    update();
    setPage(1);
    setBulkResult(null);
  };

  const refresh = () => setReloadKey((key) => key + 1);
  const visiblePendingIds = list.data
    .filter((application) => application.status?.toLowerCase() === "pending")
    .map((application) => application.id);
  const allVisibleSelected =
    visiblePendingIds.length > 0 && visiblePendingIds.every((id) => selectedIds.has(id));

  const togglePageSelection = () => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (allVisibleSelected) visiblePendingIds.forEach((id) => next.delete(id));
      else visiblePendingIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const sortColumn = (column: NonNullable<StudentApplicationFilters["sortBy"]>) => {
    const direction = sortBy === column && sortDirection === "asc" ? "desc" : "asc";
    setSortBy(column);
    setSortDirection(direction);
    setPage(1);
  };

  const clearFilters = () => {
    setSearch("");
    setStatus("all");
    setProgramId("");
    setYearLevel("");
    setAcademicYearId("");
    setSemesterId("");
    setSubmittedFrom("");
    setSubmittedTo("");
    setPage(1);
    setSelectedIds(new Set<string>());
    setBulkResult(null);
  };

  const notifyChanged = () => {
    window.dispatchEvent(new Event("bwest:registrations-changed"));
    refresh();
  };

  const approveOne = async (application: StudentApplication) => {
    if (
      !window.confirm(
        `Approve ${applicationName(application)} and create the registration enrollment?`,
      )
    ) {
      return;
    }
    try {
      const result = await processStudentApplication(application.id, "approve");
      toast.success(result.message);
      setSelectedIds((previous) => {
        const next = new Set(previous);
        next.delete(application.id);
        return next;
      });
      notifyChanged();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const openRejectDialog = (application?: StudentApplication) => {
    setRejectingApplication(application || null);
    setBulkRejecting(!application);
    setRejectionReason("");
  };

  const rejectApplications = async () => {
    const reason = rejectionReason.trim();
    if (!reason) {
      toast.error("Enter a rejection reason.");
      return;
    }
    setSubmittingRejection(true);
    try {
      if (bulkRejecting) {
        const result = await processStudentApplicationsBulk(
          Array.from(selectedIds),
          "reject",
          reason,
        );
        setBulkResult(result);
        if (result.failed.length === 0) {
          toast.success(`${result.successful.length} applications rejected.`);
        } else {
          toast.warning(`${result.successful.length} rejected; ${result.failed.length} failed.`);
        }
        setSelectedIds(new Set(result.failed.map((item) => item.id)));
      } else if (rejectingApplication) {
        const result = await processStudentApplication(rejectingApplication.id, "reject", reason);
        toast.success(result.message);
        setSelectedIds((previous) => {
          const next = new Set(previous);
          next.delete(rejectingApplication.id);
          return next;
        });
      }
      setRejectingApplication(null);
      setBulkRejecting(false);
      setRejectionReason("");
      notifyChanged();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSubmittingRejection(false);
    }
  };

  const approveSelected = async () => {
    if (
      !window.confirm(
        `Approve ${selectedIds.size} selected applications? Each application will be validated and enrolled separately.`,
      )
    ) {
      return;
    }
    try {
      const result = await processStudentApplicationsBulk(Array.from(selectedIds), "approve");
      setBulkResult(result);
      if (result.failed.length === 0) {
        toast.success(`${result.successful.length} applications approved.`);
      } else {
        toast.warning(`${result.successful.length} approved; ${result.failed.length} failed.`);
      }
      setSelectedIds(new Set(result.failed.map((item) => item.id)));
      notifyChanged();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const exportFiltered = async () => {
    try {
      const blob = await exportStudentApplicationsCsv(filters);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "student-applications.csv";
      link.click();
      URL.revokeObjectURL(url);
      toast.success("Filtered applications exported.");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const pageIndicator =
    list.total === 0 ? "0 applications" : `Page ${list.page} of ${list.totalPages}`;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-bold text-foreground">Student Applications</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Review submitted registrations and process them through the student enrollment workflow.
          </p>
        </div>
        <button
          type="button"
          onClick={exportFiltered}
          className="inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
        >
          <Download className="h-4 w-4" />
          Export CSV
        </button>
      </header>

      <section className="grid gap-3 sm:grid-cols-3" aria-label="Application status totals">
        {[
          {
            label: "Pending",
            count: list.statusCounts.pending || 0,
            icon: Clock,
            tone: "text-warning",
          },
          {
            label: "Approved",
            count: list.statusCounts.approved || 0,
            icon: CheckCircle2,
            tone: "text-success",
          },
          {
            label: "Rejected",
            count: list.statusCounts.rejected || 0,
            icon: XCircle,
            tone: "text-destructive",
          },
        ].map((item) => (
          <div
            key={item.label}
            className="flex items-center gap-3 rounded-xl border bg-card p-4 shadow-sm"
          >
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-lg bg-muted ${item.tone}`}
            >
              <item.icon className="h-5 w-5" />
            </div>
            <div>
              <p className={`font-heading text-2xl font-bold ${item.tone}`}>{item.count}</p>
              <p className="text-xs text-muted-foreground">{item.label} applications</p>
            </div>
          </div>
        ))}
      </section>

      <section
        className="space-y-3 rounded-xl border bg-card p-4 shadow-sm"
        aria-label="Application filters"
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => changeFilters(() => setSearch(event.target.value))}
              placeholder="Search name, email, program, or student ID"
              aria-label="Search applications"
              className="w-full rounded-lg border bg-background py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
          <select
            value={status}
            onChange={(event) => changeFilters(() => setStatus(event.target.value))}
            aria-label="Filter by application status"
            className="rounded-lg border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">All statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
          <select
            value={programId}
            onChange={(event) => changeFilters(() => setProgramId(event.target.value))}
            aria-label="Filter by program"
            className="max-w-60 rounded-lg border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="">All programs</option>
            {list.filterOptions.programs.map((program) => (
              <option key={program.id} value={program.id}>
                {program.name}
              </option>
            ))}
          </select>
          <select
            value={yearLevel}
            onChange={(event) => changeFilters(() => setYearLevel(event.target.value))}
            aria-label="Filter by year level"
            className="rounded-lg border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="">All year levels</option>
            {list.filterOptions.yearLevels.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Academic year
            <select
              value={academicYearId}
              onChange={(event) => changeFilters(() => setAcademicYearId(event.target.value))}
              className="rounded-lg border bg-background px-3 py-2 text-sm text-foreground"
            >
              <option value="">All academic years</option>
              {list.filterOptions.academicYears.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.code}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Semester
            <select
              value={semesterId}
              onChange={(event) => changeFilters(() => setSemesterId(event.target.value))}
              className="rounded-lg border bg-background px-3 py-2 text-sm text-foreground"
            >
              <option value="">All semesters</option>
              {list.filterOptions.semesters.map((semester) => (
                <option key={semester.id} value={semester.id}>
                  {semester.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={clearFilters}
            className="rounded-lg border px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            Clear filters
          </button>
        </div>
        <div>
          <button
            type="button"
            aria-expanded={advancedFiltersOpen}
            onClick={() => setAdvancedFiltersOpen((open) => !open)}
            className="text-sm font-medium text-accent hover:underline"
          >
            {advancedFiltersOpen ? "Hide advanced filters" : "Advanced filters"}
            {(submittedFrom || submittedTo) && " · Date range active"}
          </button>
          {advancedFiltersOpen && (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-xs text-muted-foreground">
                Submitted from
                <input
                  type="date"
                  value={submittedFrom}
                  onChange={(event) => changeFilters(() => setSubmittedFrom(event.target.value))}
                  className="rounded-lg border bg-background px-3 py-2 text-sm text-foreground"
                />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                Submitted through
                <input
                  type="date"
                  value={submittedTo}
                  onChange={(event) => changeFilters(() => setSubmittedTo(event.target.value))}
                  className="rounded-lg border bg-background px-3 py-2 text-sm text-foreground"
                />
              </label>
            </div>
          )}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {list.total > 0 && (
            <span className="text-sm font-medium text-foreground">{list.total} results</span>
          )}
          {selectedIds.size > 0 && (
            <>
              <span className="text-sm text-muted-foreground">{selectedIds.size} selected</span>
              <button
                type="button"
                onClick={approveSelected}
                className="rounded-lg bg-success px-3 py-2 text-sm font-semibold text-success-foreground hover:opacity-90"
              >
                Bulk approve
              </button>
              <button
                type="button"
                onClick={() => openRejectDialog()}
                className="rounded-lg bg-destructive px-3 py-2 text-sm font-semibold text-destructive-foreground hover:opacity-90"
              >
                Bulk reject
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="rounded-lg border px-3 py-2 text-sm text-muted-foreground hover:bg-muted"
              >
                Clear selection
              </button>
            </>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Rows per page
          <select
            value={pageSize}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "all") setPageSize("all");
              else if (value === "25") setPageSize(25);
              else if (value === "50") setPageSize(50);
              else if (value === "100") setPageSize(100);
              else setPageSize(10);
              setPage(1);
            }}
            className="rounded-lg border bg-background px-2 py-1.5 text-sm text-foreground"
          >
            {pageSizes.map((size) => (
              <option key={size} value={size}>
                {size === "all" ? "All" : size}
              </option>
            ))}
          </select>
        </label>
      </div>

      {bulkResult && (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-4 text-sm">
          <p className="font-semibold text-foreground">
            Bulk processing: {bulkResult.successful.length} succeeded, {bulkResult.failed.length}{" "}
            failed.
          </p>
          {bulkResult.failed.length > 0 && (
            <ul className="max-h-48 space-y-1 overflow-y-auto text-destructive">
              {bulkResult.failed.map((failure) => (
                <li key={failure.id}>
                  {failure.id}: {failure.error}
                  {failure.details?.length ? ` (${failure.details.join(", ")})` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>Could not load applications: {loadError}</span>
          <button type="button" onClick={refresh} className="ml-auto underline">
            Retry
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-[1450px] w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="w-10 px-3 py-3 text-left">
                  <input
                    type="checkbox"
                    aria-label="Select all pending applications on this page"
                    checked={allVisibleSelected}
                    disabled={visiblePendingIds.length === 0}
                    onChange={togglePageSelection}
                  />
                </th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">
                  <SortButton
                    label="Student Name"
                    column="studentName"
                    sortBy={sortBy}
                    direction={sortDirection}
                    onSort={sortColumn}
                  />
                </th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">
                  Student ID
                </th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">Email</th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">
                  <SortButton
                    label="Program"
                    column="program"
                    sortBy={sortBy}
                    direction={sortDirection}
                    onSort={sortColumn}
                  />
                </th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">
                  <SortButton
                    label="Year Level"
                    column="yearLevel"
                    sortBy={sortBy}
                    direction={sortDirection}
                    onSort={sortColumn}
                  />
                </th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">
                  Academic Year
                </th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">Semester</th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">
                  <SortButton
                    label="Submission Date"
                    column="submittedAt"
                    sortBy={sortBy}
                    direction={sortDirection}
                    onSort={sortColumn}
                  />
                </th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">
                  <SortButton
                    label="Status"
                    column="status"
                    sortBy={sortBy}
                    direction={sortDirection}
                    onSort={sortColumn}
                  />
                </th>
                <th className="px-3 py-3 text-left font-medium text-muted-foreground">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-muted-foreground">
                    Loading student applications...
                  </td>
                </tr>
              )}
              {!loading &&
                list.data.map((application) => {
                  const pending = application.status?.toLowerCase() === "pending";
                  const canApprove = pending && application.isComplete;
                  return (
                    <tr
                      key={application.id}
                      className="border-b last:border-0 transition-colors hover:bg-muted/30"
                    >
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select application for ${applicationName(application)}`}
                          checked={selectedIds.has(application.id)}
                          disabled={!pending}
                          onChange={() => toggleSelection(application.id)}
                        />
                      </td>
                      <td className="px-3 py-3 font-medium text-foreground">
                        <MissingValue value={applicationName(application)} />
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-muted-foreground">
                        <MissingValue value={application.studentId} />
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">
                        <MissingValue value={application.email} />
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">
                        <MissingValue value={application.program} />
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">
                        <MissingValue value={application.yearLevel} />
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">
                        <MissingValue value={application.academicYear} />
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">
                        <MissingValue value={application.semester || application.semesterCode} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">
                        {formatDate(application.submittedAt)}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`rounded-full px-2 py-1 text-xs font-medium ${applicationStatusClass(application.status)}`}
                        >
                          {statusLabel(application.status)}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedApplication(application)}
                            className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                            aria-label={`View application for ${applicationName(application)}`}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </button>
                          {pending && (
                            <>
                              <button
                                type="button"
                                disabled={!canApprove}
                                title={
                                  canApprove
                                    ? "Approve and enroll"
                                    : `Missing required information: ${application.missingFields.join(", ")}`
                                }
                                onClick={() => approveOne(application)}
                                className="inline-flex items-center gap-1 rounded-lg bg-success px-2 py-1.5 text-xs font-semibold text-success-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => openRejectDialog(application)}
                                className="inline-flex items-center gap-1 rounded-lg bg-destructive/10 px-2 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive/20"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              {!loading && list.data.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center">
                    <p className="font-medium text-foreground">No applications found</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {list.total === 0 && !search && status === "pending"
                        ? "There are no pending student registration applications."
                        : "Try changing the search or filters."}
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{pageIndicator}</p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={list.page <= 1 || loading || pageSize === "all"}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ChevronLeft className="h-4 w-4" />
            Previous
          </button>
          <button
            type="button"
            disabled={list.page >= list.totalPages || loading || pageSize === "all"}
            onClick={() => setPage((current) => Math.min(list.totalPages, current + 1))}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            Next
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </footer>

      {selectedApplication && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setSelectedApplication(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="application-details-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-card p-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h2
              id="application-details-title"
              className="font-heading text-lg font-bold text-foreground"
            >
              Application Details
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Detail
                label="Student"
                value={applicationName(selectedApplication) || "Not yet provided"}
              />
              <Detail
                label="Student ID"
                value={selectedApplication.studentId || "Not yet provided"}
              />
              <Detail label="Email" value={selectedApplication.email || "Not yet provided"} />
              <Detail
                label="Contact"
                value={selectedApplication.contactNumber || "Not yet provided"}
              />
              <Detail label="Program" value={selectedApplication.program || "Not yet provided"} />
              <Detail
                label="Year Level"
                value={selectedApplication.yearLevel || "Not yet provided"}
              />
              <Detail
                label="Academic Year"
                value={selectedApplication.academicYear || "Not yet provided"}
              />
              <Detail
                label="Semester"
                value={
                  selectedApplication.semester ||
                  selectedApplication.semesterCode ||
                  "Not yet provided"
                }
              />
              <Detail label="Submission Date" value={formatDate(selectedApplication.submittedAt)} />
              <Detail label="Application Status" value={statusLabel(selectedApplication.status)} />
              <div className="sm:col-span-2">
                <Detail label="Address" value={selectedApplication.address || "Not yet provided"} />
              </div>
              {selectedApplication.reviewNote && (
                <div className="sm:col-span-2">
                  <Detail label="Review note" value={selectedApplication.reviewNote} />
                </div>
              )}
              {!selectedApplication.isComplete && (
                <div className="sm:col-span-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
                  <p className="font-semibold text-foreground">Required information is missing</p>
                  <p className="mt-1 text-muted-foreground">
                    {selectedApplication.missingFields.join(", ")}
                  </p>
                </div>
              )}
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedApplication(null)}
                className="rounded-lg border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                Close
              </button>
            </div>
          </section>
        </div>
      )}

      {(rejectingApplication || bulkRejecting) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!submittingRejection) {
              setRejectingApplication(null);
              setBulkRejecting(false);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="reject-application-title"
            className="w-full max-w-md rounded-xl bg-card p-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h2
              id="reject-application-title"
              className="font-heading text-lg font-bold text-foreground"
            >
              {bulkRejecting ? `Reject ${selectedIds.size} Applications` : "Reject Application"}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {bulkRejecting
                ? "The reason will be recorded for each selected application."
                : `Provide a reason for rejecting ${rejectingApplication ? applicationName(rejectingApplication) : "this application"}.`}
            </p>
            <label
              htmlFor="application-rejection-reason"
              className="mt-4 block text-sm font-medium text-foreground"
            >
              Rejection reason <span className="text-destructive">*</span>
            </label>
            <textarea
              id="application-rejection-reason"
              required
              value={rejectionReason}
              onChange={(event) => setRejectionReason(event.target.value)}
              maxLength={1000}
              rows={4}
              placeholder="Enter the reason..."
              className="mt-2 w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-accent"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={submittingRejection}
                onClick={() => {
                  setRejectingApplication(null);
                  setBulkRejecting(false);
                }}
                className="rounded-lg border px-4 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingRejection || !rejectionReason.trim()}
                onClick={rejectApplications}
                className="rounded-lg bg-destructive px-4 py-2 text-sm font-semibold text-destructive-foreground hover:opacity-90 disabled:opacity-50"
              >
                {submittingRejection ? "Processing..." : "Confirm rejection"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function SortButton({
  label,
  column,
  sortBy,
  direction,
  onSort,
}: {
  label: string;
  column: NonNullable<StudentApplicationFilters["sortBy"]>;
  sortBy: StudentApplicationFilters["sortBy"];
  direction: "asc" | "desc";
  onSort: (column: NonNullable<StudentApplicationFilters["sortBy"]>) => void;
}) {
  const active = sortBy === column;
  const Icon = active ? (direction === "asc" ? ArrowUp : ArrowDown) : ArrowDown;
  return (
    <button
      type="button"
      onClick={() => onSort(column)}
      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
      aria-label={`Sort by ${label}${active ? ` ${direction}ending` : ""}`}
    >
      {label}
      <Icon className={`h-3.5 w-3.5 ${active ? "text-foreground" : "text-muted-foreground/60"}`} />
    </button>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="break-words font-medium text-foreground">{value}</p>
    </div>
  );
}
