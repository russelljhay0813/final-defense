import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowRight, BookOpen, Users, Calendar, MapPin, GraduationCap } from "lucide-react";
import { FacultyBreadcrumb } from "@/components/FacultyBreadcrumb";
import { useEffect, useState, useCallback } from "react";
import {
  fetchFacultyOfferings,
  getStoredFacultyTermFilters,
  fetchEnrollments,
  type StudentEnrollment,
  type SubjectOffering,
} from "@/lib/api";

export const Route = createFileRoute("/dashboard/faculty/subjects")({
  component: FacultyMySubjects,
});

function FacultyMySubjects() {
  const [facultyOfferings, setFacultyOfferings] = useState<SubjectOffering[]>([]);
  const [enrollments, setEnrollments] = useState<StudentEnrollment[]>([]);
  const [loading, setLoading] = useState(true);

  const loadFacultyOfferings = useCallback(async () => {
    setLoading(true);
    try {
      setFacultyOfferings(await fetchFacultyOfferings(getStoredFacultyTermFilters()));
    } catch {
      setFacultyOfferings([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFacultyOfferings();
  }, [loadFacultyOfferings]);

  useEffect(() => {
    const loadEnrollments = async () => {
      try {
        const allEnrollments = await fetchEnrollments({ status: "enrolled" });
        setEnrollments(allEnrollments);
      } catch {
        setEnrollments([]);
      }
    };
    loadEnrollments();
  }, []);

  const getStudentCount = (offeringId: string) => {
    return enrollments.filter((e) => e.subjectOfferingId === offeringId && e.status === "enrolled")
      .length;
  };

  return (
    <div className="space-y-6">
      <FacultyBreadcrumb current="Subject Offerings" />
      <div>
        <h1 className="font-heading text-xl font-bold text-foreground">My Subjects</h1>
        <p className="text-sm text-muted-foreground">
          Subject offerings assigned by the Registrar for this academic year
        </p>
      </div>

      {loading ? (
        <div className="rounded-xl border bg-card p-8 text-center">
          <p className="text-sm text-muted-foreground">Loading subjects...</p>
        </div>
      ) : facultyOfferings.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center">
          <BookOpen className="mx-auto h-12 w-12 text-muted-foreground/30" />
          <p className="mt-3 text-sm text-muted-foreground">
            No subject offerings assigned yet. Offerings are created by the Registrar.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {facultyOfferings.map((offering, i) => (
            <motion.div
              key={offering.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
            >
              <Link
                to="/dashboard/faculty/subject-details"
                search={{ offeringId: offering.id }}
                className="block rounded-xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1">
                    <h3 className="font-heading text-base font-bold text-foreground">
                      {offering.subjectCode}
                    </h3>
                    <p className="text-sm text-foreground mt-1">{offering.subjectTitle}</p>
                  </div>
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent/10">
                    <BookOpen className="h-5 w-5 text-accent" />
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <GraduationCap className="h-3.5 w-3.5" />
                    <span>{offering.programName || "General"}</span>
                    <span>·</span>
                    <span>{offering.yearLevel || "All Years"}</span>
                    <span>·</span>
                    <span>{offering.sectionName || "Section"}</span>
                  </div>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Calendar className="h-3.5 w-3.5" />
                    <span>{offering.schedule || "TBA"}</span>
                  </div>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" />
                    <span>{offering.room || "TBA"}</span>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-border/50 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs">
                    <Users className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-foreground font-medium">
                      {getStudentCount(offering.id)} students
                    </span>
                  </div>
                  <span className="flex items-center gap-2">
                    <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                      {offering.units ?? 0} Units
                    </span>
                    <span className="flex items-center text-xs font-medium text-primary">
                      View Details <ArrowRight className="ml-1 h-3.5 w-3.5" />
                    </span>
                  </span>
                </div>
              </Link>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
