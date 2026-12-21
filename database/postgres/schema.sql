-- Prepared schema only. This file has not been applied to any PostgreSQL database.
-- It preserves SQLite table and column spelling with quoted identifiers in public.
BEGIN;
SET LOCAL search_path = public, pg_catalog;

CREATE TABLE public."users" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL UNIQUE,
  "username" TEXT NOT NULL UNIQUE,
  "email" TEXT NOT NULL UNIQUE,
  "password" TEXT NOT NULL,
  "firstName" TEXT NOT NULL,
  "lastName" TEXT NOT NULL,
  "middleName" TEXT,
  "role" TEXT NOT NULL CHECK ("role" IN ('admin', 'faculty', 'registrar', 'student')),
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'inactive')),
  "createdAt" BIGINT NOT NULL,
  "temporaryPassword" TEXT,
  "firstLoginAt" BIGINT,
  "lastLoginAt" BIGINT
);

CREATE TABLE public."programs" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL UNIQUE,
  "description" TEXT,
  "durationYears" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'archived')),
  "createdAt" BIGINT NOT NULL
);

CREATE TABLE public."academicYears" (
  "id" TEXT PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "startDate" TEXT,
  "endDate" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'inactive')),
  "createdAt" BIGINT NOT NULL
);

CREATE TABLE public."subjects" (
  "id" TEXT PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "title" TEXT NOT NULL,
  "units" INTEGER NOT NULL,
  "description" TEXT
);

CREATE TABLE public."evaluation_criteria" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL UNIQUE,
  "description" TEXT,
  "displayOrder" INTEGER NOT NULL DEFAULT 0,
  "isActive" SMALLINT NOT NULL DEFAULT 1 CHECK ("isActive" IN (0, 1))
);

CREATE TABLE public."settings" (
  "id" TEXT PRIMARY KEY,
  "key" TEXT NOT NULL UNIQUE,
  "value" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'string',
  "updatedAt" BIGINT NOT NULL
);

CREATE TABLE public."announcements" (
  "id" TEXT PRIMARY KEY,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "category" TEXT CHECK ("category" IN ('general', 'academic', 'event', 'urgent')),
  "audience" TEXT CHECK ("audience" IN ('all', 'student', 'faculty')),
  "subjectId" TEXT,
  "pinned" SMALLINT DEFAULT 0 CHECK ("pinned" IN (0, 1)),
  "authorName" TEXT,
  "authorRole" TEXT,
  "createdAt" BIGINT NOT NULL,
  "datePosted" TEXT,
  "status" TEXT DEFAULT 'published',
  "publishAt" BIGINT,
  "archivedAt" BIGINT
);

CREATE TABLE public."studentCreationBatches" (
  "idempotencyKey" TEXT PRIMARY KEY,
  "payloadHash" TEXT NOT NULL,
  "studentIds" TEXT NOT NULL,
  "sectionDistribution" TEXT NOT NULL,
  "recordCount" INTEGER NOT NULL,
  "createdAt" BIGINT NOT NULL,
  "credentialKeyFingerprint" TEXT,
  "encryptedCredentials" TEXT
);

CREATE TABLE public."semesters" (
  "id" TEXT PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "academicYearId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'inactive')),
  "createdAt" BIGINT NOT NULL,
  FOREIGN KEY ("academicYearId") REFERENCES public."academicYears" ("id") ON DELETE SET NULL
);

CREATE TABLE public."sections" (
  "id" TEXT PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "programId" TEXT,
  "yearLevel" TEXT,
  "semesterId" TEXT,
  "academicYearId" TEXT,
  "capacity" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'inactive')),
  "createdAt" BIGINT NOT NULL,
  FOREIGN KEY ("programId") REFERENCES public."programs" ("id") ON DELETE SET NULL,
  FOREIGN KEY ("semesterId") REFERENCES public."semesters" ("id") ON DELETE SET NULL,
  FOREIGN KEY ("academicYearId") REFERENCES public."academicYears" ("id") ON DELETE SET NULL
);

CREATE TABLE public."students" (
  "id" TEXT PRIMARY KEY,
  "studentId" TEXT NOT NULL UNIQUE,
  "userId" TEXT UNIQUE,
  "firstName" TEXT NOT NULL,
  "lastName" TEXT NOT NULL,
  "middleName" TEXT,
  "suffix" TEXT,
  "email" TEXT UNIQUE,
  "password" TEXT NOT NULL,
  "gender" TEXT CHECK ("gender" IN ('Male', 'Female', 'Other')),
  "dob" TEXT,
  "civilStatus" TEXT,
  "nationality" TEXT,
  "religion" TEXT,
  "educationLevel" TEXT NOT NULL,
  "yearLevel" TEXT,
  "previousSchool" TEXT,
  "lastGrade" TEXT,
  "contactNumber" TEXT,
  "address" TEXT,
  "city" TEXT,
  "province" TEXT,
  "zip" TEXT,
  "fatherName" TEXT,
  "fatherOccupation" TEXT,
  "fatherContact" TEXT,
  "motherName" TEXT,
  "motherOccupation" TEXT,
  "motherContact" TEXT,
  "guardianName" TEXT,
  "guardianOccupation" TEXT,
  "guardianContact" TEXT,
  "guardianRelation" TEXT,
  "parentName" TEXT,
  "parentContact" TEXT,
  "parentAddress" TEXT,
  "emergencyName" TEXT,
  "emergencyContact" TEXT,
  "emergencyAddress" TEXT,
  "emergencyRelation" TEXT,
  "placeOfBirth" TEXT,
  "barangay" TEXT,
  "parentRelationship" TEXT,
  "status" TEXT CHECK ("status" IN ('active', 'inactive', 'graduated', 'transferred', 'pending', 'approved', 'rejected')),
  "submittedAt" BIGINT,
  "reviewedAt" BIGINT,
  "reviewNote" TEXT,
  "firstLoginAt" BIGINT,
  "lastLoginAt" BIGINT,
  "region" TEXT,
  FOREIGN KEY ("userId") REFERENCES public."users" ("id") ON DELETE SET NULL
);

CREATE TABLE public."studentRegistrationApplications" (
  "studentId" TEXT PRIMARY KEY,
  "programId" TEXT NOT NULL,
  "yearLevel" TEXT NOT NULL,
  "semesterId" TEXT NOT NULL,
  "academicYearId" TEXT NOT NULL,
  "submittedAt" BIGINT NOT NULL,
  "eligibilityStatus" TEXT,
  "eligibilityReason" TEXT,
  "decidedAt" BIGINT,
  "decidedBy" TEXT,
  FOREIGN KEY ("studentId") REFERENCES public."students" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("programId") REFERENCES public."programs" ("id") ON DELETE NO ACTION,
  FOREIGN KEY ("semesterId") REFERENCES public."semesters" ("id") ON DELETE NO ACTION,
  FOREIGN KEY ("academicYearId") REFERENCES public."academicYears" ("id") ON DELETE NO ACTION
);

CREATE TABLE public."faculty" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL UNIQUE,
  "employeeId" TEXT UNIQUE,
  "firstName" TEXT NOT NULL,
  "lastName" TEXT NOT NULL,
  "middleName" TEXT,
  "email" TEXT NOT NULL UNIQUE,
  "department" TEXT,
  "designation" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'inactive')),
  "createdAt" BIGINT NOT NULL,
  FOREIGN KEY ("userId") REFERENCES public."users" ("id") ON DELETE CASCADE
);

CREATE TABLE public."curriculum" (
  "id" TEXT PRIMARY KEY,
  "programId" TEXT NOT NULL,
  "yearLevel" TEXT NOT NULL,
  "semester" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "classification" TEXT,
  FOREIGN KEY ("programId") REFERENCES public."programs" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("subjectId") REFERENCES public."subjects" ("id") ON DELETE CASCADE,
  UNIQUE ("programId", "yearLevel", "semester", "subjectId")
);

CREATE TABLE public."subjectOfferings" (
  "id" TEXT PRIMARY KEY,
  "subjectId" TEXT NOT NULL,
  "academicYearId" TEXT NOT NULL,
  "semesterId" TEXT NOT NULL,
  "sectionId" TEXT NOT NULL,
  "facultyId" TEXT,
  "schedule" TEXT,
  "room" TEXT,
  "capacity" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'inactive', 'closed')),
  "createdAt" BIGINT NOT NULL,
  FOREIGN KEY ("subjectId") REFERENCES public."subjects" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("academicYearId") REFERENCES public."academicYears" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("semesterId") REFERENCES public."semesters" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("sectionId") REFERENCES public."sections" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("facultyId") REFERENCES public."faculty" ("id") ON DELETE SET NULL,
  UNIQUE ("subjectId", "academicYearId", "semesterId", "sectionId")
);

CREATE TABLE public."enrollments" (
  "id" TEXT PRIMARY KEY,
  "studentId" TEXT NOT NULL,
  "subjectOfferingId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'enrolled' CHECK ("status" IN ('enrolled', 'dropped', 'completed')),
  "enrolledAt" BIGINT NOT NULL,
  "classification" TEXT,
  FOREIGN KEY ("studentId") REFERENCES public."students" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("subjectOfferingId") REFERENCES public."subjectOfferings" ("id") ON DELETE CASCADE,
  UNIQUE ("studentId", "subjectOfferingId")
);

CREATE TABLE public."grades" (
  "id" TEXT PRIMARY KEY,
  "studentId" TEXT NOT NULL,
  "subjectOfferingId" TEXT NOT NULL,
  "grade" DOUBLE PRECISION,
  "remarks" TEXT,
  "period" TEXT CHECK ("period" IN ('prelim', 'midterm', 'final', 'overall')),
  "type" TEXT CHECK ("type" IN ('activity', 'quiz', 'exam', 'overall')),
  "component" TEXT,
  "maxPoints" DOUBLE PRECISION NOT NULL DEFAULT 100,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'submitted', 'finalized')),
  "submittedAt" BIGINT NOT NULL,
  "syntheticMarker" TEXT,
  FOREIGN KEY ("studentId") REFERENCES public."students" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("subjectOfferingId") REFERENCES public."subjectOfferings" ("id") ON DELETE CASCADE,
  CONSTRAINT "idx_grades_component_unique"
    UNIQUE ("studentId", "subjectOfferingId", "period", "type", "component")
);

CREATE TABLE public."attendance" (
  "id" TEXT PRIMARY KEY,
  "studentId" TEXT NOT NULL,
  "subjectOfferingId" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "time" TEXT,
  "status" TEXT NOT NULL CHECK ("status" IN ('present', 'absent', 'late', 'excused')),
  "updatedAt" BIGINT NOT NULL,
  FOREIGN KEY ("studentId") REFERENCES public."students" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("subjectOfferingId") REFERENCES public."subjectOfferings" ("id") ON DELETE CASCADE,
  UNIQUE ("studentId", "subjectOfferingId", "date")
);

CREATE TABLE public."academicRecords" (
  "id" TEXT PRIMARY KEY,
  "studentId" TEXT NOT NULL,
  "subjectOfferingId" TEXT,
  "academicYearId" TEXT,
  "semesterId" TEXT,
  "recordType" TEXT NOT NULL DEFAULT 'summary' CHECK ("recordType" IN ('summary', 'transcript', 'certificate')),
  "summary" TEXT,
  "createdAt" BIGINT NOT NULL,
  FOREIGN KEY ("studentId") REFERENCES public."students" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("subjectOfferingId") REFERENCES public."subjectOfferings" ("id") ON DELETE SET NULL,
  FOREIGN KEY ("academicYearId") REFERENCES public."academicYears" ("id") ON DELETE SET NULL,
  FOREIGN KEY ("semesterId") REFERENCES public."semesters" ("id") ON DELETE SET NULL
);

CREATE TABLE public."notifications" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "read" SMALLINT NOT NULL DEFAULT 0 CHECK ("read" IN (0, 1)),
  "createdAt" BIGINT NOT NULL,
  "relatedId" TEXT,
  FOREIGN KEY ("userId") REFERENCES public."users" ("id") ON DELETE CASCADE
);

CREATE TABLE public."activityLogs" (
  "id" TEXT PRIMARY KEY,
  "actorId" TEXT NOT NULL,
  "actorName" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "details" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL,
  FOREIGN KEY ("actorId") REFERENCES public."users" ("id") ON DELETE CASCADE
);

CREATE TABLE public."faculty_evaluations" (
  "id" TEXT PRIMARY KEY,
  "title" TEXT NOT NULL,
  "academicYearId" TEXT NOT NULL,
  "semesterId" TEXT NOT NULL,
  "startDate" TEXT NOT NULL,
  "endDate" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'active', 'closed')),
  "createdBy" TEXT NOT NULL,
  "createdAt" BIGINT NOT NULL,
  "ratingScale" TEXT NOT NULL DEFAULT '[{"value":1,"label":"Poor"},{"value":2,"label":"Fair"},{"value":3,"label":"Satisfactory"},{"value":4,"label":"Very Satisfactory"},{"value":5,"label":"Excellent"}]',
  "questionnaireVersion" INTEGER NOT NULL DEFAULT 0,
  "questionnaireDraftSaved" INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY ("academicYearId") REFERENCES public."academicYears" ("id") ON DELETE RESTRICT,
  FOREIGN KEY ("semesterId") REFERENCES public."semesters" ("id") ON DELETE RESTRICT,
  FOREIGN KEY ("createdBy") REFERENCES public."users" ("id") ON DELETE RESTRICT
);

CREATE TABLE public."evaluation_questions" (
  "id" TEXT PRIMARY KEY,
  "criteriaId" TEXT NOT NULL,
  "questionText" TEXT NOT NULL,
  "isRequired" SMALLINT NOT NULL DEFAULT 1 CHECK ("isRequired" IN (0, 1)),
  "displayOrder" INTEGER NOT NULL DEFAULT 0,
  "isActive" SMALLINT NOT NULL DEFAULT 1 CHECK ("isActive" IN (0, 1)),
  FOREIGN KEY ("criteriaId") REFERENCES public."evaluation_criteria" ("id") ON DELETE RESTRICT,
  UNIQUE ("criteriaId", "questionText")
);

CREATE TABLE public."evaluation_period_categories" (
  "evaluationId" TEXT NOT NULL,
  "criteriaId" TEXT NOT NULL,
  "categoryName" TEXT NOT NULL,
  "description" TEXT,
  "categoryOrder" INTEGER NOT NULL,
  PRIMARY KEY ("evaluationId", "criteriaId"),
  FOREIGN KEY ("evaluationId") REFERENCES public."faculty_evaluations" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("criteriaId") REFERENCES public."evaluation_criteria" ("id") ON DELETE RESTRICT
);

CREATE TABLE public."evaluation_period_questions" (
  "evaluationId" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "criteriaId" TEXT NOT NULL,
  "categoryName" TEXT NOT NULL,
  "categoryOrder" INTEGER NOT NULL,
  "questionText" TEXT NOT NULL,
  "questionOrder" INTEGER NOT NULL,
  "isRequired" SMALLINT NOT NULL CHECK ("isRequired" IN (0, 1)),
  "questionType" TEXT NOT NULL DEFAULT 'rating' CHECK ("questionType" IN ('rating')),
  PRIMARY KEY ("evaluationId", "questionId"),
  FOREIGN KEY ("evaluationId") REFERENCES public."faculty_evaluations" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("questionId") REFERENCES public."evaluation_questions" ("id") ON DELETE RESTRICT,
  FOREIGN KEY ("criteriaId") REFERENCES public."evaluation_criteria" ("id") ON DELETE RESTRICT
);

CREATE TABLE public."evaluation_questionnaire_versions" (
  "id" TEXT PRIMARY KEY,
  "evaluationId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "questionnaireJson" TEXT NOT NULL,
  "publishedAt" BIGINT NOT NULL,
  FOREIGN KEY ("evaluationId") REFERENCES public."faculty_evaluations" ("id") ON DELETE CASCADE,
  UNIQUE ("evaluationId", "version")
);

CREATE TABLE public."evaluation_participation" (
  "id" TEXT PRIMARY KEY,
  "evaluationId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "subjectOfferingId" TEXT NOT NULL,
  "completedAt" BIGINT NOT NULL,
  FOREIGN KEY ("evaluationId") REFERENCES public."faculty_evaluations" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("studentId") REFERENCES public."students" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("subjectOfferingId") REFERENCES public."subjectOfferings" ("id") ON DELETE RESTRICT,
  UNIQUE ("evaluationId", "studentId", "subjectOfferingId")
);

CREATE TABLE public."evaluation_responses" (
  "id" TEXT PRIMARY KEY,
  "evaluationId" TEXT NOT NULL,
  "facultyId" TEXT NOT NULL,
  "subjectOfferingId" TEXT NOT NULL,
  "feedback" TEXT,
  "facultyStrengths" TEXT,
  "areasForImprovement" TEXT,
  "additionalComments" TEXT,
  FOREIGN KEY ("evaluationId") REFERENCES public."faculty_evaluations" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("facultyId") REFERENCES public."faculty" ("id") ON DELETE RESTRICT,
  FOREIGN KEY ("subjectOfferingId") REFERENCES public."subjectOfferings" ("id") ON DELETE RESTRICT
);

CREATE TABLE public."evaluation_answers" (
  "id" TEXT PRIMARY KEY,
  "responseId" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "rating" INTEGER NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
  "comment" TEXT,
  FOREIGN KEY ("responseId") REFERENCES public."evaluation_responses" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("questionId") REFERENCES public."evaluation_questions" ("id") ON DELETE RESTRICT,
  UNIQUE ("responseId", "questionId")
);

CREATE INDEX "idx_academicRecords_offeringId" ON public."academicRecords" ("subjectOfferingId");
CREATE INDEX "idx_academicRecords_studentId" ON public."academicRecords" ("studentId");
CREATE INDEX "idx_activityLogs_actorId" ON public."activityLogs" ("actorId");
CREATE INDEX "idx_attendance_date" ON public."attendance" ("date");
CREATE INDEX "idx_attendance_offeringId" ON public."attendance" ("subjectOfferingId");
CREATE INDEX "idx_attendance_studentId" ON public."attendance" ("studentId");
CREATE INDEX "idx_curriculum_programId" ON public."curriculum" ("programId");
CREATE INDEX "idx_curriculum_subjectId" ON public."curriculum" ("subjectId");
CREATE INDEX "idx_enrollments_offeringId" ON public."enrollments" ("subjectOfferingId");
CREATE INDEX "idx_enrollments_studentId" ON public."enrollments" ("studentId");
CREATE INDEX "idx_evaluation_answers_question" ON public."evaluation_answers" ("questionId", "responseId");
CREATE INDEX "idx_evaluation_answers_response" ON public."evaluation_answers" ("responseId");
CREATE INDEX "idx_evaluation_participation_student" ON public."evaluation_participation" ("evaluationId", "studentId");
CREATE INDEX "idx_evaluation_responses_offering" ON public."evaluation_responses" ("evaluationId", "subjectOfferingId", "facultyId");
CREATE INDEX "idx_evaluation_responses_period_offering" ON public."evaluation_responses" ("evaluationId", "subjectOfferingId", "facultyId");
CREATE INDEX "idx_questionnaire_versions_evaluation" ON public."evaluation_questionnaire_versions" ("evaluationId", "version");
CREATE INDEX "idx_faculty_userId" ON public."faculty" ("userId");
CREATE INDEX "idx_grades_offeringId" ON public."grades" ("subjectOfferingId");
CREATE INDEX "idx_grades_studentId" ON public."grades" ("studentId");
CREATE INDEX "idx_notifications_userId" ON public."notifications" ("userId");
CREATE INDEX "idx_sections_academicYearId" ON public."sections" ("academicYearId");
CREATE INDEX "idx_sections_programId" ON public."sections" ("programId");
CREATE INDEX "idx_sections_semesterId" ON public."sections" ("semesterId");
CREATE INDEX "idx_semesters_academicYearId" ON public."semesters" ("academicYearId");
CREATE INDEX "idx_students_userId" ON public."students" ("userId");
CREATE INDEX "idx_subjectOfferings_academicYearId" ON public."subjectOfferings" ("academicYearId");
CREATE INDEX "idx_subjectOfferings_facultyId" ON public."subjectOfferings" ("facultyId");
CREATE INDEX "idx_subjectOfferings_sectionId" ON public."subjectOfferings" ("sectionId");
CREATE INDEX "idx_subjectOfferings_semesterId" ON public."subjectOfferings" ("semesterId");
CREATE INDEX "idx_subjectOfferings_subjectId" ON public."subjectOfferings" ("subjectId");
CREATE UNIQUE INDEX "idx_faculty_evaluations_year_semester"
  ON public."faculty_evaluations" ("academicYearId", "semesterId");

CREATE TABLE public."studentRequestTypes" (
  "id" TEXT PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'inactive')),
  "createdAt" BIGINT NOT NULL
);

CREATE TABLE public."studentRequests" (
  "id" TEXT PRIMARY KEY,
  "studentId" TEXT NOT NULL,
  "requestTypeId" TEXT NOT NULL,
  "details" TEXT,
  "purpose" TEXT,
  "referenceNumber" TEXT,
  "subject" TEXT,
  "academicYear" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending'
    CHECK ("status" IN ('pending', 'under_review', 'approved', 'rejected', 'completed')),
  "remarks" TEXT,
  "submittedAt" BIGINT NOT NULL,
  "updatedAt" BIGINT NOT NULL,
  "reviewedAt" BIGINT,
  "reviewedBy" TEXT,
  FOREIGN KEY ("studentId") REFERENCES public."students" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("requestTypeId") REFERENCES public."studentRequestTypes" ("id") ON DELETE RESTRICT,
  FOREIGN KEY ("reviewedBy") REFERENCES public."users" ("id") ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_studentRequests_referenceNumber"
  ON public."studentRequests" ("referenceNumber");

CREATE TABLE public."studentRequestHistory" (
  "id" TEXT PRIMARY KEY,
  "requestId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "remarks" TEXT,
  "changedBy" TEXT,
  "changedAt" BIGINT NOT NULL,
  FOREIGN KEY ("requestId") REFERENCES public."studentRequests" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("changedBy") REFERENCES public."users" ("id") ON DELETE SET NULL
);

COMMIT;
