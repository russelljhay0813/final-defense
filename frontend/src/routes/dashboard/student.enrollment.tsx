import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { BookOpen, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useEnrollments } from "@/lib/enrollment-store";
import { useGrades } from "@/lib/grades-store";
import {
  fetchCurriculum,
  fetchEligibleFacultyEvaluations,
  fetchReenrollmentOfferings,
  reenrollStudent,
  type EligibleFacultyEvaluation,
  type ReenrollmentResult,
  type ReenrollmentOffering,
} from "@/lib/api";
import { StudentBreadcrumb } from "@/components/StudentBreadcrumb";
import { Fragment, useState, useEffect } from "react";
import {
  groupStudentEnrollments,
  studentEnrollmentTermLabel,
} from "@/lib/student-enrollment-terms";

export const Route = createFileRoute("/dashboard/student/enrollment")({
  component: StudentEnrollment,
});

function StudentEnrollment() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const enrollments = useEnrollments(user?.studentId ?? "");
  const grades = useGrades();
  const [showReenrollModal, setShowReenrollModal] = useState(false);
  const [canReenroll, setCanReenroll] = useState(false);
  const [nextSemesterInfo, setNextSemesterInfo] = useState<{
    yearLevel: string;
    semester: string;
  } | null>(null);
  const [curriculumSubjects, setCurriculumSubjects] = useState<
    { code: string; title: string; units: number }[]
  >([]);
  const [availableOfferings, setAvailableOfferings] = useState<ReenrollmentOffering[]>([]);
  const [reenrollmentAvailability, setReenrollmentAvailability] = useState<{
    enrollmentStatus: "complete" | "partial";
    reviewSubjectCount: number;
    unavailableSubjectCount: number;
  } | null>(null);
  const [reenrollmentTarget, setReenrollmentTarget] = useState<ReenrollmentResult["target"] | null>(
    null,
  );
  const [offeringsLoading, setOfferingsLoading] = useState(false);
  const [selectedOfferingIds, setSelectedOfferingIds] = useState<Set<string>>(new Set());
  const [evaluationAssignments, setEvaluationAssignments] = useState<EligibleFacultyEvaluation[]>(
    [],
  );
  const [evaluationError, setEvaluationError] = useState(false);

  const program = user?.program || "";
  const terms = groupStudentEnrollments(enrollments);
  const distinctSections = new Set(
    terms.flatMap((term) =>
      term.enrollments
        .map((enrollment) => enrollment.sectionName)
        .filter((section): section is string => Boolean(section)),
    ),
  );
  const showSectionColumn = distinctSections.size > 1;

  useEffect(() => {
    let active = true;
    fetchEligibleFacultyEvaluations()
      .then((assignments) => {
        if (active) setEvaluationAssignments(assignments);
      })
      .catch(() => {
        if (active) setEvaluationError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const getEvaluationStatus = (subjectOfferingId: string) => {
    if (evaluationError) return { label: "Unavailable", className: "bg-red-50 text-red-700" };
    const assignment = evaluationAssignments.find(
      (item) => item.subjectOfferingId === subjectOfferingId,
    );
    if (!assignment) return { label: "Not Open Yet", className: "bg-slate-100 text-slate-600" };
    if (assignment.completed)
      return { label: "Completed", className: "bg-green-50 text-green-700" };
    if (assignment.canSubmit)
      return { label: "Available", className: "bg-green-100 text-green-700" };
    return { label: "Not Open Yet", className: "bg-slate-100 text-slate-600" };
  };

  // Check reenrollment eligibility: all enrolled offerings have finalized grades
  useEffect(() => {
    const activeEnrollments = enrollments.filter((enrollment) => enrollment.status !== "dropped");
    if (!user?.studentId || activeEnrollments.length === 0) {
      setCanReenroll(false);
      return;
    }

    const allGradesSubmitted = activeEnrollments.every((enrollment) => {
      const grade = grades.find(
        (g) =>
          g.studentId === user.studentId && g.subjectOfferingId === enrollment.subjectOfferingId,
      );
      return grade && grade.status !== "draft";
    });

    if (allGradesSubmitted) {
      setCanReenroll(true);
      // Determine next semester/year from the latest enrollment (or from student profile)
      const currentSemester = user?.semester || "1st Semester";
      const currentYear = user?.yearLevel || "1st Year";
      const semesters = ["1st Semester", "2nd Semester", "Summer"];
      const yearLevels = ["1st Year", "2nd Year", "3rd Year", "4th Year"];

      let nextSem = currentSemester;
      let nextYear = currentYear;
      const semIdx = semesters.indexOf(currentSemester);
      if (semIdx < semesters.length - 1) {
        nextSem = semesters[semIdx + 1];
      } else {
        // Last semester → move to next year
        nextSem = semesters[0];
        const yearIdx = yearLevels.indexOf(currentYear);
        if (yearIdx < yearLevels.length - 1) {
          nextYear = yearLevels[yearIdx + 1];
        }
      }
      setNextSemesterInfo({ yearLevel: nextYear, semester: nextSem });
    }
  }, [user?.studentId, user?.semester, user?.yearLevel, enrollments, grades]);

  useEffect(() => {
    const loadCurriculum = async () => {
      if (!nextSemesterInfo || !user?.program) {
        setCurriculumSubjects([]);
        return;
      }
      try {
        const items = await fetchCurriculum({
          program: user.program,
          yearLevel: nextSemesterInfo.yearLevel,
          semester: nextSemesterInfo.semester,
        });
        setCurriculumSubjects(
          items.map((item) => ({
            code: item.subjectCode ?? "",
            title: item.subjectTitle ?? "",
            units: item.units ?? 0,
          })),
        );
      } catch {
        setCurriculumSubjects([]);
      }
    };
    loadCurriculum();
  }, [user?.program, nextSemesterInfo]);

  useEffect(() => {
    if (!showReenrollModal || !user?.studentId) return;
    let active = true;
    setOfferingsLoading(true);
    fetchReenrollmentOfferings(user.studentId)
      .then((data) => {
        if (!active) return;
        setAvailableOfferings(data.offerings);
        setReenrollmentTarget(data.target);
        setReenrollmentAvailability({
          enrollmentStatus: data.enrollmentStatus,
          reviewSubjectCount: data.reviewSubjectCount,
          unavailableSubjectCount: data.unavailableSubjectCount,
        });
      })
      .catch((error: unknown) => {
        if (active) {
          setAvailableOfferings([]);
          setReenrollmentTarget(null);
          setReenrollmentAvailability(null);
          import("sonner").then(({ toast }) => {
            toast.error(
              error instanceof Error ? error.message : "Could not load eligible offerings.",
            );
          });
        }
      })
      .finally(() => {
        if (active) setOfferingsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showReenrollModal, user?.studentId]);

  const handleReenroll = async () => {
    if (!nextSemesterInfo || !user?.studentId) return;
    const target = reenrollmentTarget;
    if (!target) return;
    if (availableOfferings.length > 0 && selectedOfferingIds.size === 0) {
      import("sonner").then(({ toast }) => {
        toast.error("Select at least one subject offering.");
      });
      return;
    }
    try {
      const result = await reenrollStudent(user.studentId, {
        nextAcademicYear: target.academicYear,
        nextYear: target.yearLevel,
        nextSemester: target.semester,
        offeringIds: selectedOfferingIds.size > 0 ? Array.from(selectedOfferingIds) : undefined,
      });
      setShowReenrollModal(false);
      import("sonner").then(({ toast }) => {
        toast.success(
          result.enrollmentStatus === "partial"
            ? "Partial re-enrollment recorded. Remaining subjects require another selection or registrar review."
            : "Re-enrollment submitted successfully.",
        );
      });
    } catch (err: unknown) {
      import("sonner").then(({ toast }) => {
        toast.error(err instanceof Error ? err.message : "Failed to submit re-enrollment request.");
      });
    }
  };

  return (
    <div className="space-y-6">
      <StudentBreadcrumb current="Enrollment" />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-heading text-xl font-bold text-foreground">Enrollment</h1>
          <p className="text-sm text-muted-foreground">
            Your enrolled subjects and academic term details
          </p>
        </div>
        <div className="flex flex-wrap justify-start gap-2 sm:justify-end">
          {canReenroll && (
            <button
              onClick={() => {
                setSelectedOfferingIds(new Set());
                setReenrollmentAvailability(null);
                setReenrollmentTarget(null);
                setShowReenrollModal(true);
              }}
              className="inline-flex items-center gap-2 rounded-lg border bg-background px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
            >
              <RefreshCw className="h-4 w-4" /> Apply for Re-enrollment
            </button>
          )}
          <button
            onClick={() => navigate({ to: "/dashboard/student/grades" })}
            className="rounded-lg border border-primary/20 bg-background px-4 py-2 text-sm font-semibold text-primary hover:bg-muted"
          >
            Student&apos;s Grade
          </button>
        </div>
      </div>

      {terms.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {terms.map((term) => (
            <div
              key={term.key}
              className="flex items-center justify-between rounded-lg border bg-card px-4 py-3 shadow-sm"
            >
              <span className="text-xs text-muted-foreground">
                {term.semester} · {term.academicYear}
              </span>
              <span className="rounded-full bg-primary/10 px-3 py-1 text-sm font-bold text-primary">
                {term.totalUnits} Total Enrolled Units
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="max-h-[520px] overflow-auto">
          <table className="w-full min-w-[980px] border-collapse text-xs">
            <thead className="sticky top-0 z-20 bg-primary/90 text-left text-[13px] font-semibold text-primary-foreground shadow-sm">
              <tr>
                <th className="px-4 py-3">Units</th>
                <th className="px-4 py-3">Subject Code</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3">Classification</th>
                {showSectionColumn && <th className="px-4 py-3">Section</th>}
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Room</th>
                <th className="px-4 py-3">Instructor</th>
                <th className="px-4 py-3 text-center">Evaluation Form</th>
                <th className="px-4 py-3 text-center">Remarks</th>
              </tr>
            </thead>
            <tbody>
              {terms.length === 0 ? (
                <tr>
                  <td
                    colSpan={showSectionColumn ? 10 : 9}
                    className="px-4 py-12 text-center text-sm text-muted-foreground"
                  >
                    No subject offerings enrolled yet. Contact your faculty or registrar for
                    enrollment.
                  </td>
                </tr>
              ) : (
                terms.map((term) => (
                  <Fragment key={term.key}>
                    <tr className="bg-primary/10 text-primary">
                      <td colSpan={showSectionColumn ? 10 : 9} className="px-4 py-2 font-medium">
                        {studentEnrollmentTermLabel(term)}
                      </td>
                    </tr>
                    {term.enrollments.map((enrollment, index) => (
                      <tr
                        key={enrollment.id}
                        className={`border-b border-slate-200 text-sm ${index % 2 === 0 ? "bg-background" : "bg-slate-50/70"} hover:bg-primary/5`}
                      >
                        <td className="px-4 py-3 text-center">{enrollment.units ?? 0}</td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {enrollment.subjectCode || "—"}
                        </td>
                        <td className="max-w-[260px] truncate px-4 py-3">
                          {enrollment.subjectTitle || "—"}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-1 text-[11px] font-semibold ${
                              enrollment.classification === "Major"
                                ? "bg-primary/10 text-primary"
                                : enrollment.classification === "Minor"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {enrollment.classification || "Unclassified"}
                          </span>
                        </td>
                        {showSectionColumn && (
                          <td className="px-4 py-3">{enrollment.sectionName || "—"}</td>
                        )}
                        <td className="px-4 py-3">{enrollment.schedule || "TBA"}</td>
                        <td className="px-4 py-3">{enrollment.room || "TBA"}</td>
                        <td className="px-4 py-3">{enrollment.facultyName || "TBA"}</td>
                        <td className="px-4 py-3 text-center">
                          {(() => {
                            const status = getEvaluationStatus(enrollment.subjectOfferingId);
                            return (
                              <span
                                className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ${status.className}`}
                              >
                                {status.label}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3 text-center font-semibold text-emerald-500">
                          {enrollment.status === "completed" ? "Completed" : "Confirmed"}
                        </td>
                      </tr>
                    ))}
                    <tr>
                      <td
                        colSpan={showSectionColumn ? 10 : 9}
                        className="bg-primary/5 px-4 py-3 text-right font-semibold text-slate-900"
                      >
                        Total Enrolled Units: {term.totalUnits}
                      </td>
                    </tr>
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Re-enrollment Modal */}
      {showReenrollModal && nextSemesterInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-2xl rounded-xl bg-card p-6 shadow-lg"
          >
            <h2 className="font-heading text-lg font-bold text-foreground mb-4">
              Re-enrollment Confirmation
            </h2>
            <div className="space-y-4">
              <div className="rounded-lg bg-muted/50 p-4 space-y-2">
                <p className="text-sm font-medium text-foreground">Next Semester:</p>
                <p className="text-sm text-muted-foreground">
                  {reenrollmentTarget
                    ? `${reenrollmentTarget.academicYear} · ${reenrollmentTarget.yearLevel} · ${reenrollmentTarget.semester}`
                    : "Loading target term..."}
                </p>
                <p className="text-xs text-muted-foreground mt-2">
                  Select the offerings you intend to take. Selecting fewer than all eligible
                  offerings records a partial enrollment.
                </p>
              </div>
              {reenrollmentAvailability?.enrollmentStatus === "partial" && (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground">
                  {reenrollmentAvailability.reviewSubjectCount} subject(s) require registrar review;{" "}
                  {reenrollmentAvailability.unavailableSubjectCount} curriculum subject(s) have no
                  active offering.
                </p>
              )}
              {offeringsLoading ? (
                <p className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                  Loading eligible subject offerings...
                </p>
              ) : availableOfferings.length > 0 ? (
                <div className="max-h-64 overflow-y-auto rounded-lg border bg-muted/30 p-3">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">
                    Select subject offerings:
                  </p>
                  <div className="space-y-2">
                    {availableOfferings.map((offering) => (
                      <label
                        key={offering.id}
                        className="flex cursor-pointer items-start gap-2 rounded-md border bg-background p-3 text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={selectedOfferingIds.has(offering.id)}
                          onChange={() =>
                            setSelectedOfferingIds((current) => {
                              const next = new Set(current);
                              if (next.has(offering.id)) next.delete(offering.id);
                              else next.add(offering.id);
                              return next;
                            })
                          }
                        />
                        <span className="flex-1">
                          <strong>{offering.subjectCode}</strong> - {offering.subjectTitle} (
                          {offering.units} units)
                          <span
                            className={`ml-2 rounded-full px-2 py-1 text-[11px] font-semibold ${
                              offering.classification === "Major"
                                ? "bg-primary/10 text-primary"
                                : offering.classification === "Minor"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {offering.classification || "Unclassified"}
                          </span>
                          <span className="block text-muted-foreground">
                            {offering.academicYear} · {offering.semester} ·{" "}
                            {offering.schedule || "TBA"} · {offering.sectionName || "—"} ·{" "}
                            {offering.facultyName || "TBA"}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <p className="mt-3 text-right text-xs font-semibold">
                    Selected units:{" "}
                    {availableOfferings
                      .filter((offering) => selectedOfferingIds.has(offering.id))
                      .reduce((sum, offering) => sum + Number(offering.units || 0), 0)}
                  </p>
                </div>
              ) : (
                <p className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                  No active subject offerings are available for this target term.
                </p>
              )}
              <div className="flex justify-end gap-2 pt-4">
                <button
                  onClick={() => setShowReenrollModal(false)}
                  className="rounded-lg border px-4 py-2 text-sm text-foreground hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  onClick={handleReenroll}
                  disabled={offeringsLoading || availableOfferings.length === 0}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                >
                  Confirm Re-enrollment
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
