import { createFileRoute, Link } from "@tanstack/react-router";
import { StatCard } from "@/components/StatCard";
import { BookOpen, Users, CheckCircle, Calendar, BarChart3, Megaphone, Clock } from "lucide-react";
import { motion } from "framer-motion";
import { useAuth } from "@/lib/auth-context";
import { useMemo, useEffect, useState, useCallback } from "react";
import {
  fetchFacultyOfferings,
  type SubjectOffering,
  fetchEnrollments,
  fetchGrades,
  fetchAttendanceRecords,
  fetchNotifications,
  type NotificationItem,
  fetchAnnouncements,
  type StudentEnrollment,
} from "@/lib/api";
import { SEMESTERS } from "@/lib/subjects-store";

export const Route = createFileRoute("/dashboard/faculty/")({
  component: FacultyDashboard,
});

type RecentGrade = {
  studentId: string;
  studentName: string;
  subjectCode: string;
  subjectTitle: string;
  grade: number;
  period?: string;
  createdAt: number;
};

type RecentAttendance = {
  studentId: string;
  studentName: string;
  subjectCode: string;
  date: string;
  status: string;
  createdAt: number;
};

type AnnouncementItem = {
  id: string;
  title: string;
  body: string;
  authorName: string;
  createdAt: number;
};

function scheduleMatchesToday(schedule: string | undefined): boolean {
  if (!schedule) return false;
  const normalized = schedule.toUpperCase().replace(/[^A-Z]/g, " ");
  const tokens: string[] =
    normalized.match(
      /\b(?:MON(?:DAY)?|TUE(?:SDAY)?|WED(?:NESDAY)?|THU(?:RSDAY)?|FRI(?:DAY)?|SAT(?:URDAY)?|SUN(?:DAY)?|M|T|W|TH|F|S)\b/g,
    ) ?? [];
  const day = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][new Date().getDay()];
  const compact = schedule.toUpperCase().replace(/\s+/g, "");
  if (compact.includes("MWF") || compact.includes("MTWTHF")) {
    if (["MON", "WED", "FRI"].includes(day)) return true;
  }
  if (compact.includes("TTH")) {
    if (["TUE", "THU"].includes(day)) return true;
  }
  if (compact.includes("MW")) {
    if (["MON", "WED"].includes(day)) return true;
  }
  if (compact.includes("TF")) {
    if (["TUE", "FRI"].includes(day)) return true;
  }
  const aliases: Record<string, string[]> = {
    MON: ["MON", "MONDAY", "M"],
    TUE: ["TUE", "TUESDAY", "T"],
    WED: ["WED", "WEDNESDAY", "W"],
    THU: ["THU", "THURSDAY", "TH"],
    FRI: ["FRI", "FRIDAY", "F"],
    SAT: ["SAT", "SATURDAY", "S"],
    SUN: ["SUN", "SUNDAY"],
  };
  return ((aliases as Record<string, string[]>)[day] ?? []).some((token) => tokens.includes(token));
}

function scheduleTime(schedule: string | undefined): string {
  return schedule?.match(/\b\d{1,2}:\d{2}\b/)?.[0] ?? "23:59";
}

function FacultyDashboard() {
  const { user } = useAuth();
  const [facultyOfferings, setFacultyOfferings] = useState<SubjectOffering[]>([]);
  const [enrollments, setEnrollments] = useState<StudentEnrollment[]>([]);
  const [recentGrades, setRecentGrades] = useState<RecentGrade[]>([]);
  const [recentAttendance, setRecentAttendance] = useState<RecentAttendance[]>([]);
  const [recentAnnouncements, setRecentAnnouncements] = useState<AnnouncementItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [todayAttendanceCount, setTodayAttendanceCount] = useState(0);
  const [pendingGradesCount, setPendingGradesCount] = useState(0);
  const [completedGradesCount, setCompletedGradesCount] = useState(0);
  const [currentSemester, setCurrentSemester] = useState("—");
  const [currentAcademicYear, setCurrentAcademicYear] = useState("—");

  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  const loadFacultyData = useCallback(async () => {
    if (!user?.id) return;
    const academicYear =
      typeof window === "undefined"
        ? undefined
        : localStorage.getItem("piat:faculty-academic-year") || undefined;
    const semester =
      typeof window === "undefined"
        ? undefined
        : localStorage.getItem("piat:faculty-semester") || undefined;
    const results = await Promise.allSettled([
      fetchFacultyOfferings({ academicYear, semester }),
      fetchEnrollments({ status: "enrolled" }),
      fetchGrades(),
      fetchNotifications(user.id),
      fetchAnnouncements(),
    ]);
    const facultyOnly = results[0].status === "fulfilled" ? results[0].value : [];
    const allEnrollments = results[1].status === "fulfilled" ? results[1].value : [];
    const allGrades = results[2].status === "fulfilled" ? results[2].value : [];
    const notificationData = results[3].status === "fulfilled" ? results[3].value : [];
    const announcementData = results[4].status === "fulfilled" ? results[4].value : [];

    const offeringIds = facultyOnly.map((o) => o.id);
    setFacultyOfferings(facultyOnly);
    setEnrollments(allEnrollments);
    setRecentGrades(
      allGrades
        .filter((g) => offeringIds.includes(g.subjectOfferingId))
        .sort((a, b) => b.submittedAt - a.submittedAt)
        .slice(0, 5)
        .map((g) => ({
          studentId: g.studentId,
          studentName:
            g.studentName ||
            `${g.studentFirstName ?? ""} ${g.studentLastName ?? ""}`.trim() ||
            g.studentId,
          subjectCode: g.subjectCode || "",
          subjectTitle: g.subjectTitle || "",
          grade: g.grade,
          period: g.period,
          createdAt: g.submittedAt,
        })),
    );
    setPendingGradesCount(
      allGrades.filter((g) => offeringIds.includes(g.subjectOfferingId) && g.status === "draft")
        .length,
    );
    setCompletedGradesCount(
      allGrades.filter(
        (g) =>
          offeringIds.includes(g.subjectOfferingId) &&
          (g.status === "submitted" || g.status === "finalized"),
      ).length,
    );
    const now = new Date();
    const currentMonth = now.getMonth();
    const computedSemester = currentMonth >= 6 ? SEMESTERS[0] : SEMESTERS[1];
    const currentAcademicYearCode = `${now.getFullYear()}-${now.getFullYear() + 1}`;
    const currentOffering = facultyOnly.find(
      (offering) =>
        offering.academicYearCode === currentAcademicYearCode &&
        offering.semesterName === computedSemester,
    );
    const fallbackOffering = facultyOnly[0];
    setCurrentSemester(user.semester || currentOffering?.semesterName || computedSemester);
    setCurrentAcademicYear(
      user.academicYear ||
        currentOffering?.academicYearCode ||
        fallbackOffering?.academicYearCode ||
        "—",
    );
    setNotifications(notificationData.slice(0, 5));
    setRecentAnnouncements(
      announcementData
        .filter((a) => a.audience === "faculty" || a.audience === "all")
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
        .slice(0, 3)
        .map((a) => ({
          id: a.id,
          title: a.title,
          body: a.body,
          authorName: a.authorName || "PIAT",
          createdAt: a.createdAt ?? Date.now(),
        })),
    );
  }, [user?.id, user?.semester, user?.academicYear]);

  useEffect(() => {
    loadFacultyData();
    const onTermChanged = () => loadFacultyData();
    window.addEventListener("piat:faculty-term-changed", onTermChanged);
    return () => window.removeEventListener("piat:faculty-term-changed", onTermChanged);
  }, [loadFacultyData]);

  const todayClasses = useMemo(
    () =>
      facultyOfferings
        .filter((o) => scheduleMatchesToday(o.schedule))
        .sort((a, b) => scheduleTime(a.schedule).localeCompare(scheduleTime(b.schedule))),
    [facultyOfferings],
  );

  const totalStudents = useMemo(() => {
    const offeringIds = facultyOfferings.map((o) => o.id);
    return enrollments.filter((e) => offeringIds.includes(e.subjectOfferingId)).length;
  }, [facultyOfferings, enrollments]);

  useEffect(() => {
    const loadTodayAttendance = async () => {
      try {
        const offeringIds = facultyOfferings.map((o) => o.id);
        const promises = offeringIds.map((oid) =>
          fetchAttendanceRecords({ offeringId: oid, date: today }),
        );
        const results = await Promise.all(promises);
        const allRecords = results.flat();
        setTodayAttendanceCount(allRecords.length);
        setRecentAttendance(
          allRecords
            .map((r) => ({
              studentId: r.studentId,
              studentName: r.studentId,
              subjectCode: "",
              date: r.date,
              status: r.status,
              createdAt: r.updatedAt,
            }))
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, 5),
        );
      } catch {
        setTodayAttendanceCount(0);
        setRecentAttendance([]);
      }
    };
    if (facultyOfferings.length > 0) loadTodayAttendance();
  }, [facultyOfferings, today]);

  const getGradeStatus = (grade: number) => {
    if (grade <= 1.25) return { label: "Excellent", color: "text-green-600" };
    if (grade <= 1.75) return { label: "Very Good", color: "text-blue-600" };
    if (grade <= 2.25) return { label: "Good", color: "text-cyan-600" };
    if (grade <= 3.0) return { label: "Passed", color: "text-yellow-600" };
    return { label: "Failed", color: "text-red-600" };
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Faculty Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Manage your classes and academic responsibilities - Staff ID:{" "}
          <span className="font-mono text-foreground">{user?.userId || "—"}</span>
        </p>
      </div>
      <div className="rounded-xl border bg-card p-4 shadow-sm">
        <h2 className="mb-3 font-heading text-sm font-semibold text-card-foreground">
          Quick Actions
        </h2>
        <div className="grid gap-2 sm:grid-cols-3">
          <Link
            to="/dashboard/faculty/attendance"
            className="flex items-center gap-2 rounded-lg border px-4 py-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <CheckCircle className="h-4 w-4 text-accent" /> Take Attendance
          </Link>
          <Link
            to="/dashboard/faculty/grades"
            className="flex items-center gap-2 rounded-lg border px-4 py-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <BarChart3 className="h-4 w-4 text-accent" /> Enter Grades
          </Link>
          <Link
            to="/dashboard/faculty/classes"
            className="flex items-center gap-2 rounded-lg border px-4 py-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Users className="h-4 w-4 text-accent" /> View Class Lists
          </Link>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          {
            title: "Total Assigned Subjects",
            value: String(facultyOfferings.length),
            subtitle: "Registrar-assigned classes",
            icon: BookOpen,
          },
          {
            title: "Total Enrolled Students",
            value: String(totalStudents),
            subtitle: "Across all assigned subjects",
            icon: Users,
          },
          {
            title: "Subjects with Pending Grades",
            value: String(pendingGradesCount),
            subtitle: "Draft grade entries",
            icon: Clock,
          },
          {
            title: "Subjects with Completed Grades",
            value: String(completedGradesCount),
            subtitle: "Submitted or finalized",
            icon: CheckCircle,
          },
          {
            title: "Current Semester",
            value: currentSemester,
            subtitle: "Academic term",
            icon: Calendar,
          },
          {
            title: "Current Academic Year",
            value: currentAcademicYear,
            subtitle: "Institution year",
            icon: BarChart3,
          },
        ].map((stat, i) => (
          <motion.div
            key={stat.title}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1 }}
          >
            <StatCard {...stat} />
          </motion.div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="font-heading text-sm font-semibold text-card-foreground mb-4">
            Pending Grade Submissions
          </h2>
          <div className="flex items-center justify-between">
            <div>
              {pendingGradesCount === 0 ? (
                <>
                  <p className="flex items-center gap-2 text-lg font-bold text-green-700">
                    <CheckCircle className="h-5 w-5" /> All caught up!
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    No draft grades require finalization
                  </p>
                </>
              ) : (
                <>
                  <p className="text-3xl font-bold text-foreground">{pendingGradesCount}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Draft grades requiring finalization
                  </p>
                </>
              )}
            </div>
            <div className="h-12 w-12 rounded-lg bg-muted/50 flex items-center justify-center">
              <BarChart3 className="h-6 w-6 text-muted-foreground" />
            </div>
          </div>
        </div>

        <div className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="font-heading text-sm font-semibold text-card-foreground mb-4">
            Today's Schedule
          </h2>
          {todayClasses.length === 0 ? (
            <p className="rounded-lg bg-muted/50 px-4 py-6 text-center text-sm text-muted-foreground">
              No classes scheduled for today.
            </p>
          ) : (
            <div className="space-y-3">
              {todayClasses.map((o) => (
                <div
                  key={o.id}
                  className="flex items-center gap-4 rounded-lg bg-muted/50 px-4 py-3"
                >
                  <div className="flex-1">
                    <span className="font-heading text-sm font-bold text-foreground">
                      {o.subjectCode}
                    </span>
                    <span className="ml-2 text-sm text-foreground">{o.subjectTitle}</span>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {o.schedule} · {o.room}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {o.programName} · {o.yearLevel} · {o.semesterName}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="font-heading text-sm font-semibold text-card-foreground mb-4">
            Recently Updated Grades
          </h2>
          {recentGrades.length === 0 ? (
            <p className="text-sm text-muted-foreground">No grades updated recently</p>
          ) : (
            <div className="space-y-2">
              {recentGrades.map((g, i) => (
                <div key={i} className="flex items-center justify-between text-xs">
                  <div>
                    <span className="font-medium text-foreground">{g.subjectCode}</span>
                    <span className="text-muted-foreground"> - {g.studentName}</span>
                  </div>
                  <span className={`font-medium ${getGradeStatus(g.grade).color}`}>
                    {g.grade.toFixed(2)} ({g.period})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="font-heading text-sm font-semibold text-card-foreground mb-4">
            Recent Notifications
          </h2>
          {notifications.length === 0 ? (
            <p className="text-sm text-muted-foreground">No notifications available</p>
          ) : (
            <div className="space-y-2">
              {notifications.map((notification) => (
                <div
                  key={notification.id}
                  className="rounded-lg border border-border/60 bg-muted/30 p-3 text-xs"
                >
                  <p className="font-medium text-foreground">{notification.title}</p>
                  <p className="mt-1 text-muted-foreground">{notification.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="font-heading text-sm font-semibold text-card-foreground mb-4">
            Latest Announcements
          </h2>
          {recentAnnouncements.length === 0 ? (
            <p className="text-sm text-muted-foreground">No announcements available</p>
          ) : (
            <div className="space-y-2">
              {recentAnnouncements.map((a, i) => (
                <div key={i} className="text-xs">
                  <p className="font-medium text-foreground line-clamp-1">{a.title}</p>
                  <p className="text-muted-foreground line-clamp-2">{a.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
