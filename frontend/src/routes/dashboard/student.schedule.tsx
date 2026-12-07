import { createFileRoute } from "@tanstack/react-router";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, MapPin, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StudentBreadcrumb } from "@/components/StudentBreadcrumb";
import { useAuth } from "@/lib/auth-context";
import { useEnrollments } from "@/lib/enrollment-store";
import { useMemo, useState } from "react";

export const Route = createFileRoute("/dashboard/student/schedule")({
  component: StudentSchedule,
});

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const DAY_KEYS: Record<string, (typeof DAYS)[number]> = {
  M: "Mon",
  MON: "Mon",
  MONDAY: "Mon",
  T: "Tue",
  TU: "Tue",
  TUE: "Tue",
  TUESDAY: "Tue",
  W: "Wed",
  WED: "Wed",
  WEDNESDAY: "Wed",
  TH: "Thu",
  THU: "Thu",
  THURSDAY: "Thu",
  F: "Fri",
  FRI: "Fri",
  FRIDAY: "Fri",
  S: "Sat",
  SAT: "Sat",
  SATURDAY: "Sat",
};

function parseDays(schedule: string): (typeof DAYS)[number][] {
  const head =
    schedule
      .split(/[\d]/)[0]
      ?.toUpperCase()
      .replace(/[^A-Z]/g, "") ?? "";
  const found = new Set<(typeof DAYS)[number]>();
  const combinations: Array<[string, (typeof DAYS)[number][]]> = [
    ["MWF", ["Mon", "Wed", "Fri"]],
    ["TTH", ["Tue", "Thu"]],
    ["MW", ["Mon", "Wed"]],
    ["TF", ["Tue", "Fri"]],
    ["MTH", ["Mon", "Thu"]],
  ];
  for (const [token, days] of combinations) {
    if (head.includes(token)) days.forEach((day) => found.add(day));
  }
  for (const [token, day] of Object.entries(DAY_KEYS)) {
    if (token.length > 1 && head.includes(token) && day) found.add(day);
  }
  if (found.size === 0) {
    if (head.includes("MON")) found.add("Mon");
    if (head.includes("TUE")) found.add("Tue");
    if (head.includes("WED")) found.add("Wed");
    if (head.includes("THU")) found.add("Thu");
    if (head.includes("FRI")) found.add("Fri");
    if (head.includes("SAT")) found.add("Sat");
    if (head.includes("SUN")) found.add("Sun");
  }
  return DAYS.filter((day) => found.has(day));
}

function parseTime(schedule: string): string {
  const m = schedule.match(/\d{1,2}(:\d{2})?\s*(AM|PM)?\s*[-–]\s*\d{1,2}(:\d{2})?\s*(AM|PM)?/i);
  return m ? m[0] : schedule;
}

function parseClockMinutes(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2})(:\d{2})?\s*(AM|PM)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minutes = match[2] ? Number(match[2].slice(1)) : 0;
  const meridiem = match[3]?.toUpperCase();
  if (meridiem) {
    if (hour === 12) hour = meridiem === "AM" ? 0 : 12;
    else if (meridiem === "PM") hour += 12;
  }
  return hour * 60 + minutes;
}

function parseMeeting(schedule: string): { start: number; end: number } | null {
  const match = schedule.match(
    /(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)\s*[-–]\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)/i,
  );
  if (!match) return null;
  const start = parseClockMinutes(match[1]);
  let end = parseClockMinutes(match[2]);
  if (start !== null && end !== null) {
    if (end <= start && /AM|PM/i.test(match[2]) === false) end += 12 * 60;
    return { start, end };
  }
  return null;
}

function formatClock(minutes: number): string {
  const hour24 = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function weekDateLabel(offset: number) {
  const now = new Date();
  const monday = new Date(now);
  monday.setHours(12, 0, 0, 0);
  const day = monday.getDay();
  monday.setDate(monday.getDate() - ((day + 6) % 7) + offset * 7);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return `${monday.toLocaleDateString("en-PH", { month: "short", day: "numeric" })} – ${sunday.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}`;
}

function StudentSchedule() {
  const { user } = useAuth();
  const allEnrollments = useEnrollments(user?.studentId ?? "");
  const [weekOffset, setWeekOffset] = useState(0);
  const enrollments = useMemo(
    () =>
      Array.from(
        new Map(
          allEnrollments
            .filter((enrollment) => enrollment.status !== "dropped")
            .map((enrollment) => [enrollment.subjectOfferingId, enrollment]),
        ).values(),
      ),
    [allEnrollments],
  );

  const byDay = useMemo(() => {
    const result: Record<(typeof DAYS)[number], typeof enrollments> = {
      Mon: [],
      Tue: [],
      Wed: [],
      Thu: [],
      Fri: [],
      Sat: [],
      Sun: [],
    };
    enrollments.forEach((enrollment) => {
      const days = parseDays(enrollment.schedule || "");
      const meeting = parseMeeting(enrollment.schedule || "");
      if (days.length === 0 || !meeting) return;
      days.forEach((day) => result[day].push(enrollment));
    });
    return result;
  }, [enrollments]);

  const activeDays = DAYS.filter((day) => byDay[day].length > 0);
  const startHour = 7;
  const endHour = 19;
  const totalMinutes = (endHour - startHour) * 60;
  const calendarHeight = 720;
  const hourSlots = Array.from(
    { length: endHour - startHour + 1 },
    (_, index) => startHour + index,
  );

  const layoutDay = (day: (typeof DAYS)[number]) =>
    (() => {
      const sorted = byDay[day]
        .map((enrollment) => {
          const meeting = parseMeeting(enrollment.schedule || "");
          return meeting ? { enrollment, meeting } : null;
        })
        .filter(
          (
            item,
          ): item is {
            enrollment: (typeof enrollments)[number];
            meeting: { start: number; end: number };
          } => Boolean(item),
        )
        .sort((a, b) => a.meeting.start - b.meeting.start);
      const laneEnds: number[] = [];
      const laidOut = sorted.map((item) => {
        let lane = laneEnds.findIndex((end) => end <= item.meeting.start);
        if (lane === -1) lane = laneEnds.length;
        laneEnds[lane] = item.meeting.end;
        return { ...item, lane };
      });
      return laidOut.map((item) => ({
        ...item,
        laneCount: Math.max(1, laneEnds.length),
      }));
    })();

  return (
    <div className="space-y-6">
      <StudentBreadcrumb current="Class Schedule" />
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Class Schedule</h1>
        <p className="text-sm text-muted-foreground">
          Recurring weekly timetable from your actual enrolled subject offerings.
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid grid-cols-2 gap-x-5 gap-y-1 text-xs sm:flex sm:items-center sm:gap-5">
          <span>
            <strong className="text-sm text-foreground">{enrollments.length}</strong> Subjects
          </span>
          <span>
            <strong className="text-sm text-foreground">{activeDays.length}</strong> Active Days
          </span>
          <span>
            <strong className="text-sm text-foreground">
              {enrollments[0]?.academicYearCode || enrollments[0]?.academicYear || "—"}
            </strong>
          </span>
          <span>
            <strong className="text-sm text-foreground">
              {enrollments[0]?.semesterName || enrollments[0]?.semester || "—"}
            </strong>
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setWeekOffset((value) => value - 1)}
            aria-label="Previous week"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWeekOffset(0)}>
            Current Week
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setWeekOffset((value) => value + 1)}
            aria-label="Next week"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {weekDateLabel(weekOffset)} · Recurring schedule
      </p>

      {enrollments.length === 0 ? (
        <div className="rounded-xl border bg-card p-5 shadow-sm">
          <div className="flex flex-col items-center gap-2 rounded-lg bg-muted/50 px-4 py-10 text-center">
            <Sparkles className="h-6 w-6 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              No classes scheduled yet. Offerings will appear once enrolled.
            </p>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
          <div className="min-w-[980px]">
            <div className="grid grid-cols-[72px_repeat(7,minmax(128px,1fr))] border-b bg-muted/30">
              <div className="border-r px-2 py-3 text-xs text-muted-foreground">Time</div>
              {DAYS.map((day) => (
                <div key={day} className="border-r px-3 py-3 text-center last:border-r-0">
                  <div className="flex items-center justify-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 text-accent" />
                    <span className="text-sm font-semibold text-foreground">{day}</span>
                  </div>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    {byDay[day].length} {byDay[day].length === 1 ? "class" : "classes"}
                  </span>
                </div>
              ))}
            </div>
            <div
              className="grid grid-cols-[72px_repeat(7,minmax(128px,1fr))]"
              style={{ height: calendarHeight }}
            >
              <div className="relative border-r bg-muted/20">
                {hourSlots.map((hour) => (
                  <div
                    key={hour}
                    className="absolute right-2 text-[11px] text-muted-foreground"
                    style={{
                      top: ((hour * 60 - startHour * 60) / totalMinutes) * calendarHeight - 6,
                    }}
                  >
                    {formatClock(hour * 60)}
                  </div>
                ))}
              </div>
              {DAYS.map((day) => (
                <div key={day} className="relative border-r last:border-r-0">
                  {hourSlots.slice(0, -1).map((hour) => (
                    <div
                      key={hour}
                      className="absolute left-0 right-0 border-t border-border/60"
                      style={{
                        top: ((hour * 60 - startHour * 60) / totalMinutes) * calendarHeight,
                      }}
                    />
                  ))}
                  {layoutDay(day).map((item) => {
                    const clippedStart = Math.max(item.meeting.start, startHour * 60);
                    const clippedEnd = Math.min(item.meeting.end, endHour * 60);
                    if (clippedEnd <= clippedStart) return null;
                    const laneCount = item.laneCount;
                    const top = ((clippedStart - startHour * 60) / totalMinutes) * calendarHeight;
                    const height = ((clippedEnd - clippedStart) / totalMinutes) * calendarHeight;
                    const width = 100 / laneCount;
                    return (
                      <div
                        key={`${item.enrollment.id}-${day}`}
                        className="absolute overflow-hidden rounded-md border border-accent/40 border-l-4 border-l-accent bg-accent/10 px-2 py-1.5 shadow-sm"
                        style={{
                          top,
                          height: Math.max(height - 4, 46),
                          left: `calc(${item.lane * width}% + 3px)`,
                          width: `calc(${width}% - 6px)`,
                        }}
                        title={`${item.enrollment.subjectCode} — ${item.enrollment.subjectTitle}`}
                      >
                        <p className="truncate text-xs font-bold text-foreground">
                          {item.enrollment.subjectCode}
                        </p>
                        <p className="truncate text-[11px] text-foreground">
                          {item.enrollment.subjectTitle}
                        </p>
                        <p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                          <Clock className="h-3 w-3" />
                          {formatClock(clippedStart)}–{formatClock(clippedEnd)}
                        </p>
                        <p className="flex items-center gap-1 truncate text-[10px] text-muted-foreground">
                          <MapPin className="h-3 w-3" />
                          {item.enrollment.room || "TBA"} · {item.enrollment.units ?? 0} Units
                        </p>
                      </div>
                    );
                  })}
                  {byDay[day].length === 0 && (
                    <p className="absolute inset-x-3 top-3 rounded-md bg-muted/40 px-2 py-3 text-center text-xs text-muted-foreground">
                      No classes
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
