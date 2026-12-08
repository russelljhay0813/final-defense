import { createFileRoute } from "@tanstack/react-router";
import { BarChart3, TrendingUp, TrendingDown, Users, BookOpen, AlertCircle } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useEffect, useState, useCallback, useMemo } from "react";
import { FacultyBreadcrumb } from "@/components/FacultyBreadcrumb";
import {
  fetchFacultyOfferingStudents,
  fetchFacultyOfferings,
  getStoredFacultyTermFilters,
  fetchGrades,
  type GradeEntry,
  type SubjectOffering,
} from "@/lib/api";

export const Route = createFileRoute("/dashboard/faculty/performance")({
  component: FacultyPerformance,
});

function FacultyPerformance() {
  const [facultyOfferings, setFacultyOfferings] = useState<SubjectOffering[]>([]);
  const [selectedOfferingId, setSelectedOfferingId] = useState<string>("");
  const [grades, setGrades] = useState<GradeEntry[]>([]);
  const [students, setStudents] = useState<Array<{ id: string; studentId: string }>>([]);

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

  useEffect(() => {
    if (!selectedOfferingId) {
      setGrades([]);
      setStudents([]);
      return;
    }

    const loadData = async () => {
      try {
        const allGrades = await fetchGrades({ offeringId: selectedOfferingId });
        setGrades(allGrades.filter((g) => g.type === "overall"));

        setStudents(await fetchFacultyOfferingStudents(selectedOfferingId));
      } catch {
        setGrades([]);
        setStudents([]);
      }
    };
    loadData();
  }, [selectedOfferingId]);

  const analytics = useMemo(() => {
    const validGrades = grades.filter(
      (grade) =>
        (grade.status === "submitted" || grade.status === "finalized") &&
        Number.isFinite(Number(grade.grade)),
    );
    if (validGrades.length === 0) return null;

    const average = (values: number[]) =>
      values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;

    const periodGradeForStudent = (
      studentUuid: string,
      period: "prelim" | "midterm" | "final",
    ): number | null => {
      const periodOverall = validGrades.find(
        (grade) =>
          grade.studentId === studentUuid && grade.period === period && grade.type === "overall",
      );
      if (periodOverall) return Number(periodOverall.grade);

      const components = validGrades.filter(
        (grade) => grade.studentId === studentUuid && grade.period === period,
      );
      const activities = components
        .filter((grade) => grade.type === "activity")
        .map((grade) => Number(grade.grade));
      const quizzes = components
        .filter((grade) => grade.type === "quiz")
        .map((grade) => Number(grade.grade));
      const exams = components
        .filter((grade) => grade.type === "exam")
        .map((grade) => Number(grade.grade));
      const activityAverage = average(activities);
      const quizAverage = average(quizzes);
      const examAverage = average(exams);
      let weighted = 0;
      let weight = 0;
      if (activityAverage !== null) {
        weighted += activityAverage * 0.3;
        weight += 0.3;
      }
      if (quizAverage !== null) {
        weighted += quizAverage * 0.3;
        weight += 0.3;
      }
      if (examAverage !== null) {
        weighted += examAverage * 0.4;
        weight += 0.4;
      }
      return weight > 0 ? Math.round((weighted / weight) * 100) / 100 : null;
    };

    const overallGradeForStudent = (studentUuid: string): number | null => {
      const overall = validGrades.find(
        (grade) => grade.studentId === studentUuid && grade.period === "overall",
      );
      if (overall) return Number(overall.grade);

      const periodValues: Array<[number, number]> = [];
      const prelim = periodGradeForStudent(studentUuid, "prelim");
      const midterm = periodGradeForStudent(studentUuid, "midterm");
      const final = periodGradeForStudent(studentUuid, "final");
      if (prelim !== null) periodValues.push([prelim, 0.3]);
      if (midterm !== null) periodValues.push([midterm, 0.3]);
      if (final !== null) periodValues.push([final, 0.4]);
      if (periodValues.length === 0) return null;
      const weight = periodValues.reduce((sum, [, periodWeight]) => sum + periodWeight, 0);
      return (
        Math.round(
          (periodValues.reduce((sum, [value, periodWeight]) => sum + value * periodWeight, 0) /
            weight) *
            100,
        ) / 100
      );
    };

    const studentValues = students
      .map((student) => overallGradeForStudent(student.id))
      .filter((value): value is number => value !== null);
    const prelimValues = students
      .map((student) => periodGradeForStudent(student.id, "prelim"))
      .filter((value): value is number => value !== null);
    const midtermValues = students
      .map((student) => periodGradeForStudent(student.id, "midterm"))
      .filter((value): value is number => value !== null);
    const finalValues = students
      .map((student) => periodGradeForStudent(student.id, "final"))
      .filter((value): value is number => value !== null);

    if (studentValues.length === 0) return null;

    const passingThreshold = 75;
    const passingCount = studentValues.filter((grade) => grade >= passingThreshold).length;
    const failedCount = studentValues.length - passingCount;
    const passingRate = (passingCount / studentValues.length) * 100;
    const gradeDistribution = [
      { name: "90-100", count: studentValues.filter((grade) => grade >= 90).length },
      {
        name: "85-89",
        count: studentValues.filter((grade) => grade >= 85 && grade < 90).length,
      },
      {
        name: "80-84",
        count: studentValues.filter((grade) => grade >= 80 && grade < 85).length,
      },
      {
        name: "75-79",
        count: studentValues.filter((grade) => grade >= 75 && grade < 80).length,
      },
      { name: "Below 75", count: studentValues.filter((grade) => grade < 75).length },
    ];

    return {
      averageGrade: average(studentValues),
      highestGrade: studentValues.length ? Math.max(...studentValues) : null,
      lowestGrade: studentValues.length ? Math.min(...studentValues) : null,
      passingRate,
      passingCount,
      failedStudents: failedCount,
      totalStudents: studentValues.length,
      prelimAverage: average(prelimValues),
      midtermAverage: average(midtermValues),
      finalAverage: average(finalValues),
      gradeDistribution,
    };
  }, [grades, students]);

  const selectedOffering = facultyOfferings.find((o) => o.id === selectedOfferingId);

  return (
    <div className="space-y-6">
      <FacultyBreadcrumb current="Student Performance" />
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">Student Performance</h1>
        <p className="text-sm text-muted-foreground">
          View analytics and performance metrics for your subjects
        </p>
      </div>

      <div className="rounded-xl border bg-card p-5 shadow-sm">
        <h2 className="font-heading text-sm font-semibold text-card-foreground mb-4">
          Select Subject Offering
        </h2>

        {facultyOfferings.length === 0 ? (
          <p className="text-sm text-muted-foreground">No subject offerings assigned yet.</p>
        ) : (
          <select
            value={selectedOfferingId}
            onChange={(e) => setSelectedOfferingId(e.target.value)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm shadow-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
          >
            <option value="">Choose a subject</option>
            {facultyOfferings.map((o) => (
              <option key={o.id} value={o.id}>
                {o.subjectCode} - {o.subjectTitle}
              </option>
            ))}
          </select>
        )}
      </div>

      {selectedOffering && analytics && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <BarChart3 className="h-4 w-4 text-accent" />
                <span className="text-xs text-muted-foreground">Class Average</span>
              </div>
              <p className="text-2xl font-bold text-foreground">
                {analytics.averageGrade === null ? "N/A" : analytics.averageGrade.toFixed(2)}
              </p>
            </div>
            <div className="rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <TrendingUp className="h-4 w-4 text-green-600" />
                <span className="text-xs text-muted-foreground">Highest Grade</span>
              </div>
              <p className="text-2xl font-bold text-green-600">
                {analytics.highestGrade === null ? "N/A" : analytics.highestGrade.toFixed(2)}
              </p>
            </div>
            <div className="rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <TrendingDown className="h-4 w-4 text-red-600" />
                <span className="text-xs text-muted-foreground">Lowest Grade</span>
              </div>
              <p className="text-2xl font-bold text-red-600">
                {analytics.lowestGrade === null ? "N/A" : analytics.lowestGrade.toFixed(2)}
              </p>
            </div>
            <div className="rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <Users className="h-4 w-4 text-blue-600" />
                <span className="text-xs text-muted-foreground">Total Students</span>
              </div>
              <p className="text-2xl font-bold text-foreground">{analytics.totalStudents}</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-2">
            <div className="rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 mb-3">
                <BookOpen className="h-4 w-4 text-accent" />
                <span className="text-xs text-muted-foreground">Period Averages</span>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Prelim Average</span>
                  <span className="font-medium text-foreground">
                    {analytics.prelimAverage === null ? "N/A" : analytics.prelimAverage.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Midterm Average</span>
                  <span className="font-medium text-foreground">
                    {analytics.midtermAverage === null
                      ? "N/A"
                      : analytics.midtermAverage.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Final Average</span>
                  <span className="font-medium text-foreground">
                    {analytics.finalAverage === null ? "N/A" : analytics.finalAverage.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 mb-3">
                <AlertCircle className="h-4 w-4 text-yellow-600" />
                <span className="text-xs text-muted-foreground">Passing Statistics</span>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Passing Rate</span>
                  <span className="font-medium text-green-600">
                    {analytics.passingRate.toFixed(1)}%
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Failed Students</span>
                  <span className="font-medium text-red-600">{analytics.failedStudents}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {analytics.failedStudents} of {analytics.totalStudents} students
                  {analytics.failedStudents === 1 ? " failed" : " failed"}
                </p>
                <div
                  className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-label="Failed student rate"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={100 - analytics.passingRate}
                >
                  <div
                    className="h-full bg-red-500"
                    style={{ width: `${100 - analytics.passingRate}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="mb-1 text-sm font-semibold text-card-foreground">Grade Distribution</h2>
            <p className="mb-4 text-xs text-muted-foreground">
              Students by final or overall eligible grade
            </p>
            <div className="h-72 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.gradeDistribution}
                  margin={{ top: 12, right: 12, bottom: 8, left: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis
                    allowDecimals={false}
                    label={{ value: "Number of Students", angle: -90, position: "insideLeft" }}
                  />
                  <Tooltip />
                  <Bar dataKey="count" name="Students" fill="#8b1538">
                    <LabelList dataKey="count" position="top" />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {selectedOffering && !analytics && (
        <div className="rounded-xl border bg-card p-8 text-center">
          <p className="text-sm text-muted-foreground">
            No grade data available for this subject offering yet.
          </p>
        </div>
      )}
    </div>
  );
}
