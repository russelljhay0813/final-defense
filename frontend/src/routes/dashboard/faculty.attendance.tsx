import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo, useEffect, useCallback } from "react";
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

  const loadFacultyOfferings = useCallback(async () => {
    try {
      setFacultyOfferings(await fetchFacultyOfferings());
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
      try {
        await saveAttendanceRecord({
          studentId: student.studentId,
          offeringId: selectedOfferingId,
          date: selectedDate,
          status,
        });
        setAttendanceMap((prev) => ({ ...prev, [student.id]: status }));
        toast.success(`Attendance marked as ${status}`);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to save attendance");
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

    setSavingCount(studentList.length);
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
      toast.success(`All ${studentList.length} students marked present`);
    } else {
      toast.error(
        `${failed.length} attendance record${failed.length === 1 ? "" : "s"} failed to save`,
      );
    }
    setSavingCount(0);
  }, [selectedDate, selectedOfferingId, studentList]);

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

      <div className="max-w-full overflow-x-auto pb-1">
        <div className="flex min-w-max gap-2">
          {facultyOfferings.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No subject offerings assigned yet. Offerings are created by the Registrar.
            </p>
          ) : (
            facultyOfferings.map((o) => (
              <Button
                key={o.id}
                variant={selectedOfferingId === o.id ? "default" : "outline"}
                size="sm"
                className={selectedOfferingId === o.id ? "border-l-4 border-yellow-300" : ""}
                onClick={() => setSelectedOfferingId(o.id)}
              >
                {o.subjectCode} - {o.subjectTitle}
              </Button>
            ))
          )}
        </div>
      </div>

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
              <p className="text-xs text-muted-foreground">
                {savingCount > 0
                  ? `Saving ${savingCount} attendance changes...`
                  : "Changes save automatically"}
              </p>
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
                            className={`h-8 gap-1 px-2 text-[11px] ${isActive ? "ring-2 ring-primary/30" : "opacity-80 hover:opacity-100"}`}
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
