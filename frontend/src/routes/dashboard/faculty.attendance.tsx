import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { motion } from "framer-motion";
import {
  UserCheck,
  CheckCircle2,
  XCircle,
  Clock,
  AlertCircle,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { FacultyBreadcrumb } from "@/components/FacultyBreadcrumb";
import {
  fetchFacultyOfferings,
  getStoredFacultyTermFilters,
  fetchFacultyOfferingStudents,
  fetchAttendanceRecords,
  saveAttendanceRecord,
  type FacultyRosterStudent,
  type SubjectOffering,
} from "@/lib/api";

export const Route = createFileRoute("/dashboard/faculty/attendance")({
  component: FacultyAttendance,
});

type AttendanceStatus = "present" | "absent" | "late" | "excused";

type StudentWithAttendance = FacultyRosterStudent & {
  status: AttendanceStatus;
};

function FacultyAttendance() {
  const [facultyOfferings, setFacultyOfferings] = useState<SubjectOffering[]>([]);
  const [selectedOfferingId, setSelectedOfferingId] = useState<string | null>(null);
  const [students, setStudents] = useState<StudentWithAttendance[]>([]);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, AttendanceStatus>>({});
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(false);
  const [savingCount, setSavingCount] = useState(0);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState("");
  const [canUndoBulk, setCanUndoBulk] = useState(false);
  const undoBulkMap = useRef<Record<string, AttendanceStatus>>({});

  const loadFacultyOfferings = useCallback(async () => {
    try {
      setFacultyOfferings(await fetchFacultyOfferings(getStoredFacultyTermFilters()));
    } catch {
      setFacultyOfferings([]);
    }
  }, []);

  useEffect(() => {
    loadFacultyOfferings();
  }, [loadFacultyOfferings]);

  const loadStudents = useCallback(async () => {
    if (!selectedOfferingId) {
      setStudents([]);
      return;
    }

    try {
      setLoading(true);
      const offeringStudents = await fetchFacultyOfferingStudents(selectedOfferingId);
      setStudents(offeringStudents.map((s) => ({ ...s, status: "present" })));
    } catch {
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, [selectedOfferingId]);

  const loadAttendance = useCallback(async () => {
    if (!selectedOfferingId) {
      setAttendanceMap({});
      return;
    }

    try {
      const records = await fetchAttendanceRecords({
        offeringId: selectedOfferingId,
        date: selectedDate,
      });
      const map = records.reduce(
        (acc, record) => {
          acc[record.studentId] = record.status as AttendanceStatus;
          return acc;
        },
        {} as Record<string, AttendanceStatus>,
      );
      setAttendanceMap(map);
    } catch {
      setAttendanceMap({});
    }
  }, [selectedOfferingId, selectedDate]);

  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  useEffect(() => {
    loadAttendance();
  }, [loadAttendance]);

  const markStudent = useCallback(
    async (student: FacultyRosterStudent, status: AttendanceStatus) => {
      if (!selectedOfferingId || !selectedDate) return;
      setSaveStatus("saving");
      setSaveError("");
      try {
        await saveAttendanceRecord({
          studentId: student.studentId,
          offeringId: selectedOfferingId,
          date: selectedDate,
          status,
        });
        setAttendanceMap((prev) => ({ ...prev, [student.id]: status }));
        setSaveStatus("saved");
        toast.success(`Attendance saved: ${status}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to save attendance";
        setSaveStatus("error");
        setSaveError(message);
        toast.error(message);
      }
    },
    [selectedOfferingId, selectedDate],
  );

  const studentList = useMemo(
    () =>
      students.map((student) => ({
        ...student,
        status: attendanceMap[student.id] ?? "present",
      })),
    [attendanceMap, students],
  );

  const counts = useMemo(() => {
    const p = studentList.filter((s) => s.status === "present").length;
    const a = studentList.filter((s) => s.status === "absent").length;
    const l = studentList.filter((s) => s.status === "late").length;
    const e = studentList.filter((s) => s.status === "excused").length;
    return { present: p, absent: a, late: l, excused: e, total: studentList.length };
  }, [studentList]);

  const selectedOffering = facultyOfferings.find((o) => o.id === selectedOfferingId);

  const markAllPresent = useCallback(async () => {
    if (!selectedOfferingId || studentList.length === 0) return;
    if (!window.confirm(`Mark all ${studentList.length} displayed students present?`)) return;

    undoBulkMap.current = { ...attendanceMap };
    setSavingCount(studentList.length);
    setSaveStatus("saving");
    setSaveError("");
    setCanUndoBulk(false);
    const results = await Promise.allSettled(
      studentList.map((student) =>
        saveAttendanceRecord({
          studentId: student.studentId,
          offeringId: selectedOfferingId,
          date: selectedDate,
          status: "present",
        }),
      ),
    );

    const failed = results.filter((result) => result.status === "rejected");
    setAttendanceMap((previous) => {
      const next = { ...previous };
      results.forEach((result, index) => {
        if (result.status === "fulfilled") {
          next[studentList[index].id] = "present";
        }
      });
      return next;
    });
    if (failed.length === 0) {
      setSaveStatus("saved");
      setCanUndoBulk(true);
      toast.success(`All ${studentList.length} students marked present`);
    } else {
      setSaveStatus("error");
      setSaveError(
        `${failed.length} attendance record${failed.length === 1 ? "" : "s"} failed to save`,
      );
      toast.error(
        `${failed.length} attendance record${failed.length === 1 ? "" : "s"} failed to save`,
      );
    }
    setSavingCount(0);
  }, [attendanceMap, selectedDate, selectedOfferingId, studentList]);

  const undoMarkAll = useCallback(async () => {
    if (!selectedOfferingId || savingCount > 0) return;
    const previousMap = undoBulkMap.current;
    setSavingCount(studentList.length);
    setSaveStatus("saving");
    setSaveError("");
    const results = await Promise.allSettled(
      studentList.map((student) => {
        const status = previousMap[student.id] ?? "present";
        return saveAttendanceRecord({
          studentId: student.studentId,
          offeringId: selectedOfferingId,
          date: selectedDate,
          status,
        });
      }),
    );
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length === 0) {
      setAttendanceMap(previousMap);
      setSaveStatus("saved");
      setCanUndoBulk(false);
      toast.success("Bulk attendance change undone");
    } else {
      setSaveStatus("error");
      setSaveError(
        `${failed.length} attendance record${failed.length === 1 ? "" : "s"} failed to restore`,
      );
      toast.error("Could not undo every attendance change");
    }
    setSavingCount(0);
  }, [selectedDate, selectedOfferingId, savingCount, studentList]);

  return (
    <div className="space-y-6">
      <FacultyBreadcrumb current="Attendance" />
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Attendance</h1>
        <p className="text-sm text-muted-foreground">
          Record attendance for your assigned subjects -{" "}
          {new Date(selectedDate).toLocaleDateString("en-PH", {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          })}
        </p>
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <div className="flex items-center gap-2">
          <label htmlFor="attendance-date" className="text-xs text-muted-foreground">
            Select Date
          </label>
          <input
            id="attendance-date"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="rounded-lg border bg-background px-3 py-1.5 text-xs"
          />
        </div>
      </div>

      {facultyOfferings.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No subject offerings assigned yet. Offerings are created by the Registrar.
        </p>
      ) : (
        <div className="w-full max-w-xl">
          <label
            htmlFor="attendance-offering"
            className="mb-1.5 block text-xs font-medium text-muted-foreground"
          >
            Subject Offering
          </label>
          <select
            id="attendance-offering"
            value={selectedOfferingId ?? ""}
            onChange={(e) => {
              setSelectedOfferingId(e.target.value);
              setCanUndoBulk(false);
              setSaveStatus("idle");
              setSaveError("");
            }}
            className="w-full rounded-lg border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          >
            <option value="">Choose a subject</option>
            {facultyOfferings.map((o) => (
              <option key={o.id} value={o.id}>
                {o.subjectCode} - {o.subjectTitle} - {o.sectionName || "Section"}
              </option>
            ))}
          </select>
        </div>
      )}

      {selectedOffering && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-4"
        >
          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-accent" />
              <h2 className="font-heading text-sm font-semibold text-card-foreground">
                {selectedOffering.subjectCode} — {selectedOffering.subjectTitle}
              </h2>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
              {(
                [
                  ["Present", counts.present, "text-green-700", CheckCircle2],
                  ["Late", counts.late, "text-amber-700", Clock],
                  ["Absent", counts.absent, "text-red-700", XCircle],
                  ["Excused", counts.excused, "text-blue-700", AlertCircle],
                  ["Total", counts.total, "text-foreground", UserCheck],
                ] as Array<[string, number, string, LucideIcon]>
              ).map(([label, count, color, Icon]) => (
                <div key={String(label)} className="rounded-lg border bg-background px-3 py-2">
                  <span className={`flex items-center gap-1.5 font-medium ${String(color)}`}>
                    <Icon className="h-3.5 w-3.5" />
                    {label}: {count}
                  </span>
                </div>
              ))}
            </div>
            <div className="mb-4 flex items-center justify-between gap-3">
              <div role="status" aria-live="polite" className="text-xs">
                {saveStatus === "saving" && (
                  <span className="text-muted-foreground">Saving...</span>
                )}
                {saveStatus === "saved" && (
                  <span className="font-medium text-green-700">Attendance Saved</span>
                )}
                {saveStatus === "error" && (
                  <span className="text-red-700">
                    {saveError || "Attendance could not be saved."}
                  </span>
                )}
                {saveStatus === "idle" && (
                  <span className="text-muted-foreground">Unsaved changes save automatically</span>
                )}
              </div>
              <div className="flex gap-2">
                {canUndoBulk && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={undoMarkAll}
                    disabled={savingCount > 0}
                  >
                    Undo Mark All
                  </Button>
                )}
                {saveStatus === "error" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSaveStatus("idle");
                      void loadAttendance();
                    }}
                  >
                    Retry
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={markAllPresent}
                  disabled={studentList.length === 0 || savingCount > 0}
                  className="gap-2"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {savingCount > 0 ? "Saving..." : "Mark All Present"}
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading attendance snapshot...</p>
              ) : studentList.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No students enrolled in this subject offering.
                </p>
              ) : (
                studentList.map((student) => (
                  <div
                    key={student.id}
                    className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent/20 text-xs font-bold text-accent">
                        {student.firstName
                          .split(" ")
                          .map((n) => n[0])
                          .join("")}
                      </div>
                      <span className="text-sm font-medium text-foreground">
                        {student.firstName} {student.lastName}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {(["present", "late", "absent", "excused"] as const).map((s) => {
                        const isActive = student.status === s;
                        const StatusIcon =
                          s === "present"
                            ? CheckCircle2
                            : s === "late"
                              ? Clock
                              : s === "absent"
                                ? XCircle
                                : AlertCircle;
                        return (
                          <Button
                            key={s}
                            size="sm"
                            variant={isActive ? "default" : "outline"}
                            onClick={() => markStudent(student, s)}
                            className={`h-8 gap-1 px-2 text-[11px] ${
                              isActive
                                ? s === "present"
                                  ? "bg-green-700 text-white ring-2 ring-green-300"
                                  : s === "late"
                                    ? "bg-amber-600 text-white ring-2 ring-amber-300"
                                    : s === "absent"
                                      ? "bg-red-700 text-white ring-2 ring-red-300"
                                      : "bg-blue-700 text-white ring-2 ring-blue-300"
                                : "bg-background opacity-90 hover:opacity-100"
                            }`}
                            aria-label={`Mark ${student.firstName} ${student.lastName} ${s}`}
                            title={s}
                          >
                            <StatusIcon className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">
                              {s.charAt(0).toUpperCase() + s.slice(1)}
                            </span>
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </motion.div>
      )}
    </div>
  );
}
