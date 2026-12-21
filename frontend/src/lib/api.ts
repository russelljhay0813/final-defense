const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const REQUEST_TIMEOUT = 15000;
const MAX_CONCURRENT_PAGE_REQUESTS = 4;

export class ApiRequestError extends Error {
  details?: Record<string, string>;

  constructor(message: string, details?: Record<string, string>) {
    super(message);
    this.name = "ApiRequestError";
    this.details = details;
  }
}

async function request<T>(path: string, opts: RequestInit = {}, authToken?: string): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    const storedSession =
      typeof window !== "undefined" ? window.localStorage.getItem("piat-auth-user") : null;
    const authUser = storedSession ? JSON.parse(storedSession) : null;
    let headers: HeadersInit = { "Content-Type": "application/json" };
    if (opts.headers) {
      if (opts.headers instanceof Headers) {
        opts.headers.forEach((value, key) => {
          (headers as Record<string, string>)[key] = value;
        });
      } else if (Array.isArray(opts.headers)) {
        for (const [key, value] of opts.headers) {
          (headers as Record<string, string>)[key] = value;
        }
      } else {
        headers = {
          ...(headers as Record<string, string>),
          ...(opts.headers as Record<string, string>),
        };
      }
    }

    const token = authToken ?? authUser?.token;
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    if (authUser?.role) {
      headers["x-user-role"] = authUser.role;
    }
    if (authUser?.id) {
      headers["x-user-id"] = authUser.id;
    }
    if (authUser?.studentId) {
      headers["x-user-student-id"] = authUser.studentId;
    }

    const response = await fetch(`${API_BASE}${path}`, {
      headers,
      ...opts,
      signal: controller.signal,
    });

    if (!response.ok) {
      let payload: { error?: string; details?: Record<string, string> } | null = null;
      try {
        payload = await response.json();
      } catch {
        // ignore parse errors
      }
      throw new ApiRequestError(payload?.error ?? response.statusText, payload?.details);
    }

    if (response.status === 204) {
      return undefined as unknown as T;
    }

    return response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

async function requestAllPages<T>(path: string, params: URLSearchParams): Promise<T[]> {
  params.set("page", "1");
  params.set("limit", "100");
  const firstPage = await request<{ data: T[]; totalPages: number }>(`${path}?${params}`);
  if (firstPage.totalPages <= 1) return firstPage.data;

  const pages = [firstPage.data];
  for (let firstPageNumber = 2; firstPageNumber <= firstPage.totalPages;) {
    const pageNumbers = Array.from(
      {
        length: Math.min(MAX_CONCURRENT_PAGE_REQUESTS, firstPage.totalPages - firstPageNumber + 1),
      },
      (_, index) => firstPageNumber + index,
    );
    const remainingPages = await Promise.all(
      pageNumbers.map((pageNumber) => {
        const pageParams = new URLSearchParams(params);
        pageParams.set("page", String(pageNumber));
        return request<{ data: T[] }>(`${path}?${pageParams}`);
      }),
    );
    pages.push(...remainingPages.map((page) => page.data));
    firstPageNumber += pageNumbers.length;
  }
  return pages.flat();
}

// ---------- NEW: Subject Offerings ----------
export interface SubjectOffering {
  id: string;
  subjectId: string;
  academicYearId: string;
  semesterId: string;
  sectionId: string;
  facultyId?: string | null;
  schedule?: string;
  room?: string;
  capacity?: number | null;
  status: "active" | "inactive" | "closed";
  createdAt: number;
  // joined fields (from API)
  subjectCode?: string;
  subjectTitle?: string;
  units?: number;
  academicYearCode?: string;
  academicYearName?: string;
  semesterName?: string;
  semesterSequence?: number;
  sectionName?: string;
  yearLevel?: string;
  programName?: string | null;
  facultyName?: string;
  enrolledStudentCount?: number;
}

export async function fetchSubjectOfferings(filters?: {
  academicYear?: string;
  semester?: string;
  programName?: string;
  yearLevel?: string;
  sectionId?: string;
  facultyId?: string;
  subjectId?: string;
}): Promise<SubjectOffering[]> {
  const params = new URLSearchParams();
  if (filters?.academicYear) params.set("academicYear", filters.academicYear);
  if (filters?.semester) params.set("semester", filters.semester);
  if (filters?.programName) params.set("programName", filters.programName);
  if (filters?.yearLevel) params.set("yearLevel", filters.yearLevel);
  if (filters?.sectionId) params.set("sectionId", filters.sectionId);
  if (filters?.facultyId) params.set("facultyId", filters.facultyId);
  if (filters?.subjectId) params.set("subjectId", filters.subjectId);
  return requestAllPages<SubjectOffering>("/api/subject-offerings", params);
}

export async function fetchFacultyOfferings(filters?: {
  academicYear?: string;
  semester?: string;
}): Promise<SubjectOffering[]> {
  const params = new URLSearchParams();
  if (filters?.academicYear) params.set("academicYear", filters.academicYear);
  if (filters?.semester) params.set("semester", filters.semester);
  const query = params.toString() ? `?${params}` : "";
  return request<SubjectOffering[]>(`/api/faculty/offerings${query}`);
}

export async function fetchSubjectOffering(offeringId: string): Promise<SubjectOffering> {
  return request<SubjectOffering>(`/api/subject-offerings/${encodeURIComponent(offeringId)}`);
}

export function getStoredFacultyTermFilters(): {
  academicYear?: string;
  semester?: string;
} {
  if (typeof window === "undefined") return {};
  return {
    academicYear: localStorage.getItem("piat:faculty-academic-year") || undefined,
    semester: localStorage.getItem("piat:faculty-semester") || undefined,
  };
}

export interface FacultyRosterStudent {
  id: string;
  studentId: string;
  firstName: string;
  lastName: string;
}

export async function fetchFacultyOfferingStudents(
  offeringId: string,
  includeCompleted = false,
): Promise<FacultyRosterStudent[]> {
  const params = includeCompleted ? "?includeCompleted=true" : "";
  return request<FacultyRosterStudent[]>(
    `/api/faculty/subjects/${encodeURIComponent(offeringId)}/students${params}`,
  );
}

export async function createSubjectOffering(offering: {
  subjectId: string;
  academicYearId: string;
  semesterId: string;
  sectionId?: string | null;
  facultyId?: string;
  schedule?: string;
  room?: string;
  capacity?: number;
}): Promise<SubjectOffering> {
  return request<SubjectOffering>("/api/subject-offerings", {
    method: "POST",
    body: JSON.stringify(offering),
  });
}

export async function updateSubjectOffering(
  id: string,
  patch: Partial<{
    facultyId: string | null;
    schedule: string | null;
    room: string | null;
    capacity: number | null;
    status: string;
  }>,
): Promise<SubjectOffering> {
  return request<SubjectOffering>(`/api/subject-offerings/${id}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export async function assignSubjectOfferings(
  facultyId: string,
  offeringIds: string[],
): Promise<{
  assignedCount: number;
  alreadyAssignedCount: number;
  skippedCount: number;
  totalAssigned: number;
}> {
  return request<{
    assignedCount: number;
    alreadyAssignedCount: number;
    skippedCount: number;
    totalAssigned: number;
  }>("/api/subject-offerings/assign", {
    method: "POST",
    body: JSON.stringify({ facultyId, offeringIds }),
  });
}

export async function deleteSubjectOffering(id: string): Promise<void> {
  return request<void>(`/api/subject-offerings/${id}`, {
    method: "DELETE",
  });
}

// ---------- SUBJECTS (global) ----------
export interface Subject {
  id: string;
  code: string;
  title: string;
  units: number;
  description?: string | null;
}

export async function fetchSubjects(): Promise<Subject[]> {
  return requestAllPages<Subject>("/api/subjects", new URLSearchParams());
}

export async function createSubject(subject: {
  code: string;
  title: string;
  units: number;
  description?: string;
}): Promise<Subject> {
  return request<Subject>("/api/subjects", {
    method: "POST",
    body: JSON.stringify(subject),
  });
}

export async function updateSubjectApi(id: string, patch: Partial<Subject>): Promise<Subject> {
  return request<Subject>(`/api/subjects/${id}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export async function deleteSubjectApi(id: string): Promise<void> {
  return request<void>(`/api/subjects/${id}`, {
    method: "DELETE",
  });
}

// ---------- STUDENTS ----------
export interface StudentRegistration {
  id: string;
  studentId: string;
  firstName: string;
  middleName?: string | null;
  suffix?: string | null;
  lastName: string;
  email: string;
  password?: string;
  gender?: string | null;
  dob?: string | null;
  civilStatus?: string | null;
  nationality?: string | null;
  religion?: string | null;
  educationLevel: "JHS" | "SHS" | "College";
  previousSchool?: string | null;
  lastGrade?: string | null;
  contactNumber?: string | null;
  address?: string | null;
  region?: string | null;
  city?: string | null;
  province?: string | null;
  zip?: string | null;
  fatherName?: string | null;
  fatherOccupation?: string | null;
  fatherContact?: string | null;
  motherName?: string | null;
  motherOccupation?: string | null;
  motherContact?: string | null;
  guardianName?: string | null;
  guardianOccupation?: string | null;
  guardianContact?: string | null;
  guardianRelation?: string | null;
  parentName?: string | null;
  parentContact?: string | null;
  parentAddress?: string | null;
  emergencyName?: string | null;
  emergencyContact?: string | null;
  emergencyAddress?: string | null;
  emergencyRelation?: string | null;
  placeOfBirth?: string | null;
  barangay?: string | null;
  parentRelationship?: string | null;
  program?: string;
  yearLevel?: string;
  studentYearLevel?: string | null;
  semester?: string;
  academicYear?: string;
  section?: string;
  sectionId?: string;
  enrollmentStatus?: string;
  status:
    | "not_started"
    | "in_progress"
    | "submitted"
    | "under_review"
    | "pending"
    | "approved"
    | "rejected"
    | "active"
    | "inactive"
    | "graduated"
    | "transferred";
  hasRegistrationApplication?: boolean;
  submittedAt: number;
  reviewedAt?: number | null;
  reviewNote?: string | null;
  firstLoginAt?: number | null;
  lastLoginAt?: number | null;
}

export type StudentProfileUpdate = Partial<
  Pick<
    StudentRegistration,
    | "firstName"
    | "middleName"
    | "lastName"
    | "suffix"
    | "gender"
    | "dob"
    | "civilStatus"
    | "nationality"
    | "religion"
    | "placeOfBirth"
    | "email"
    | "contactNumber"
    | "address"
    | "barangay"
    | "city"
    | "province"
    | "region"
    | "zip"
    | "fatherName"
    | "fatherOccupation"
    | "fatherContact"
    | "motherName"
    | "motherOccupation"
    | "motherContact"
    | "guardianName"
    | "guardianOccupation"
    | "guardianContact"
    | "guardianRelation"
  >
>;

export type Student = StudentRegistration;

export interface StudentRegistrationPayload {
  firstName: string;
  middleName?: string | null;
  suffix?: string | null;
  lastName: string;
  email: string;
  password: string;
  gender?: string | null;
  dob?: string | null;
  civilStatus?: string | null;
  nationality?: string | null;
  religion?: string | null;
  educationLevel: "JHS" | "SHS" | "College";
  previousSchool?: string | null;
  lastGrade?: string | null;
  contactNumber?: string | null;
  address?: string | null;
  region?: string | null;
  city?: string | null;
  province?: string | null;
  zip?: string | null;
  fatherName?: string | null;
  fatherOccupation?: string | null;
  fatherContact?: string | null;
  motherName?: string | null;
  motherOccupation?: string | null;
  motherContact?: string | null;
  guardianName?: string | null;
  guardianOccupation?: string | null;
  guardianContact?: string | null;
  guardianRelation?: string | null;
  parentName?: string | null;
  parentContact?: string | null;
  parentAddress?: string | null;
  emergencyName?: string | null;
  emergencyContact?: string | null;
  emergencyAddress?: string | null;
  emergencyRelation?: string | null;
  placeOfBirth?: string | null;
  barangay?: string | null;
  parentRelationship?: string | null;
  status?: string;
  // For auto-enrollment (these are not stored on student, but used to enroll)
  program?: string;
  yearLevel?: string;
  semester?: string;
  academicYear?: string;
}

export async function fetchStudents(status?: string): Promise<StudentRegistration[]> {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  return requestAllPages<StudentRegistration>("/api/students", params);
}

export interface StudentApplication extends Omit<
  StudentRegistration,
  "program" | "yearLevel" | "semester" | "academicYear" | "status" | "submittedAt"
> {
  programId: string | null;
  program: string | null;
  yearLevel: string | null;
  semesterId: string | null;
  semester: string | null;
  semesterCode: string | null;
  academicYearId: string | null;
  academicYear: string | null;
  submittedAt: number | null;
  status: string | null;
  reviewNote: string | null;
  isComplete: boolean;
  missingFields: string[];
}

export type StudentApplicationPageSize = 10 | 25 | 50 | 100 | "all";

export interface StudentApplicationFilters {
  search?: string;
  status?: string;
  programId?: string;
  yearLevel?: string;
  academicYearId?: string;
  semesterId?: string;
  submittedFrom?: string;
  submittedTo?: string;
  sortBy?: "studentName" | "submittedAt" | "program" | "yearLevel" | "status";
  sortDirection?: "asc" | "desc";
}

export interface StudentApplicationList {
  data: StudentApplication[];
  total: number;
  page: number;
  pageSize: number | "all";
  totalPages: number;
  statusCounts: Record<string, number>;
  filterOptions: {
    programs: { id: string; name: string }[];
    yearLevels: string[];
    academicYears: { id: string; code: string }[];
    semesters: { id: string; name: string }[];
  };
}

export interface StudentApplicationCounts {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

export async function fetchStudentApplications(
  filters: StudentApplicationFilters,
  page: number,
  pageSize: StudentApplicationPageSize,
): Promise<StudentApplicationList> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  return request<StudentApplicationList>(`/api/registrar/applications?${params}`);
}

export async function fetchRegistrarApplicationCounts(): Promise<StudentApplicationCounts> {
  return request<StudentApplicationCounts>("/api/registrar/applications/counts");
}

export async function processStudentApplication(
  applicationId: string,
  action: "approve" | "reject",
  reason?: string,
  note?: string,
): Promise<{ application: StudentApplication; message: string }> {
  return request<{ application: StudentApplication; message: string }>(
    `/api/registrar/applications/${encodeURIComponent(applicationId)}/action`,
    {
      method: "POST",
      body: JSON.stringify({ action, reason, note }),
    },
  );
}

export async function processStudentApplicationsBulk(
  applicationIds: string[],
  action: "approve" | "reject",
  reason?: string,
): Promise<{
  successful: { id: string; studentId: string; status: string }[];
  failed: { id: string; error: string; details?: string[] }[];
}> {
  return request<{
    successful: { id: string; studentId: string; status: string }[];
    failed: { id: string; error: string; details?: string[] }[];
  }>("/api/registrar/applications/bulk", {
    method: "POST",
    body: JSON.stringify({ applicationIds, action, reason }),
  });
}

export async function exportStudentApplicationsCsv(
  filters: StudentApplicationFilters,
): Promise<Blob> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const storedSession =
    typeof window !== "undefined" ? window.localStorage.getItem("piat-auth-user") : null;
  const authUser = storedSession ? JSON.parse(storedSession) : null;
  const response = await fetch(`${API_BASE}/api/registrar/applications/export?${params}`, {
    headers: authUser?.token ? { Authorization: `Bearer ${authUser.token}` } : {},
  });
  if (!response.ok) {
    let payload: { error?: string } | null = null;
    try {
      payload = await response.json();
    } catch {
      // The response may not contain JSON.
    }
    throw new ApiRequestError(payload?.error ?? response.statusText);
  }
  return response.blob();
}

export async function fetchStudentById(
  studentId: string,
  authToken?: string,
): Promise<StudentRegistration> {
  return request<StudentRegistration>(
    `/api/students/${encodeURIComponent(studentId)}`,
    {},
    authToken,
  );
}

export async function updateMyStudentProfile(
  profile: StudentProfileUpdate,
): Promise<StudentRegistration> {
  return request<StudentRegistration>("/api/students/me/profile", {
    method: "PUT",
    body: JSON.stringify(profile),
  });
}

export async function createStudent(
  student: StudentRegistrationPayload,
): Promise<StudentRegistration> {
  return request<StudentRegistration>("/api/students", {
    method: "POST",
    body: JSON.stringify(student),
  });
}

export async function submitStudentRegistration(
  registration: Omit<StudentRegistrationPayload, "password" | "educationLevel" | "status">,
): Promise<StudentRegistration> {
  return request<StudentRegistration>("/api/students/me/registration", {
    method: "POST",
    body: JSON.stringify(registration),
  });
}

export async function updateStudent(
  studentId: string,
  patch: Partial<
    StudentRegistrationPayload & { status?: string; reviewedAt?: string; reviewNote?: string }
  >,
): Promise<StudentRegistration> {
  return request<StudentRegistration>(`/api/students/${encodeURIComponent(studentId)}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export type StudentLoginResponse = StudentRegistration & { token?: string };

export async function loginStudent(email: string, password: string): Promise<StudentLoginResponse> {
  return request<StudentLoginResponse>("/api/students/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

// ---------- USERS ----------
export interface UserAccount {
  id: string;
  facultyId?: string;
  userId: string;
  staffId?: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  role: "admin" | "faculty" | "registrar" | "student";
  status: "active" | "inactive";
  createdAt: number;
  temporaryPassword?: string;
  studentId?: string;
  token?: string;
  program?: string | null;
  yearLevel?: string | null;
  semester?: string | null;
  academicYear?: string | null;
  section?: string | null;
  firstLoginAt?: number | null;
  lastLoginAt?: number | null;
}

export async function fetchUsers(role?: string): Promise<UserAccount[]> {
  const params = new URLSearchParams({ limit: "all" });
  if (role) params.set("role", role);
  const query = `?${params}`;
  const response = await request<{ data: UserAccount[] }>(`/api/users${query}`);
  return response.data;
}

export async function createUser(user: {
  role: string;
  firstName: string;
  middleName?: string | null;
  lastName: string;
  suffix?: string | null;
  gender?: string | null;
  email?: string;
  password?: string;
  program?: string;
  yearLevel?: string;
  semester?: string;
  academicYear?: string;
}): Promise<UserAccount> {
  return request<UserAccount>("/api/users", {
    method: "POST",
    body: JSON.stringify(user),
  });
}

export async function loginUser(email: string, password: string): Promise<UserAccount | null> {
  try {
    return await request<UserAccount>("/api/users/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  } catch {
    return null;
  }
}

// ---------- ENROLLMENTS (now using subjectOfferingId) ----------
export interface StudentEnrollment {
  id: string;
  studentId: string; // UUID (internal)
  subjectOfferingId: string;
  status: "enrolled" | "dropped" | "completed";
  enrolledAt: number;
  // Denormalized fields for convenience (from offering)
  subjectId?: string;
  subjectCode?: string;
  subjectTitle?: string;
  classification?: "Major" | "Minor" | null;
  units?: number;
  academicYear?: string;
  academicYearId?: string;
  academicYearCode?: string;
  semester?: string;
  semesterId?: string;
  semesterName?: string;
  programName?: string;
  yearLevel?: string;
  sectionName?: string;
  facultyName?: string;
  schedule?: string;
  room?: string;
}

export interface AcademicHistoryEntry extends StudentEnrollment {
  grade: number | null;
  gradeStatus: "draft" | "submitted" | "finalized" | null;
  gradePeriod: "prelim" | "midterm" | "final" | "overall" | null;
  remarks: string | null;
  provenanceMarker: string | null;
}

export interface AcademicHistoryData {
  student: {
    studentId: string;
    name: string;
  };
  enrollments: AcademicHistoryEntry[];
}

export async function fetchEnrollments(
  studentIdOrFilters?: string | { studentId?: string; offeringId?: string; status?: string },
  offeringId?: string,
  status?: string,
): Promise<StudentEnrollment[]> {
  const params = new URLSearchParams();
  const studentId =
    typeof studentIdOrFilters === "string"
      ? studentIdOrFilters
      : (studentIdOrFilters?.studentId ?? undefined);
  const resolvedOfferingId =
    typeof studentIdOrFilters === "string"
      ? offeringId
      : (studentIdOrFilters?.offeringId ?? offeringId);
  const resolvedStatus =
    typeof studentIdOrFilters === "string" ? status : (studentIdOrFilters?.status ?? status);

  if (studentId) params.set("studentId", studentId);
  if (resolvedOfferingId) params.set("offeringId", resolvedOfferingId);
  if (resolvedStatus) params.set("status", resolvedStatus);
  return requestAllPages<StudentEnrollment>("/api/enrollments", params);
}

export async function fetchAcademicHistory(studentId: string): Promise<AcademicHistoryData> {
  return request<AcademicHistoryData>(`/api/academic-history/${encodeURIComponent(studentId)}`);
}

export async function createEnrollments(data: {
  studentId: string; // human-readable studentId
  offeringIds: string[]; // array of subjectOffering UUIDs
  academicYear?: string;
  semester?: string;
  programName?: string;
  yearLevel?: string;
}): Promise<StudentEnrollment[]> {
  return request<StudentEnrollment[]>("/api/enrollments", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ---------- GRADES (using subjectOfferingId) ----------
export interface GradeEntry {
  id: string;
  studentId: string; // UUID
  subjectOfferingId: string;
  grade: number | null;
  maxPoints?: number;
  remarks?: string;
  submittedAt: number;
  period?: "prelim" | "midterm" | "final" | "overall";
  type?: "activity" | "quiz" | "exam" | "overall";
  component?: string;
  status?: "draft" | "submitted" | "finalized";
  // Denormalized
  subjectCode?: string;
  subjectTitle?: string;
  studentFirstName?: string;
  studentLastName?: string;
  studentName?: string;
}

export async function fetchGrades(
  offeringIdOrFilters?: string | { offeringId?: string; studentId?: string },
  studentId?: string,
): Promise<GradeEntry[]> {
  const params = new URLSearchParams();
  const offeringId =
    typeof offeringIdOrFilters === "string" ? offeringIdOrFilters : offeringIdOrFilters?.offeringId;
  const resolvedStudentId =
    typeof offeringIdOrFilters === "string"
      ? studentId
      : (offeringIdOrFilters?.studentId ?? studentId);

  if (offeringId) params.set("subjectOfferingId", offeringId);
  if (resolvedStudentId) params.set("studentId", resolvedStudentId);
  return requestAllPages<GradeEntry>("/api/grades", params);
}

export async function saveGrade(grade: {
  studentId: string; // human-readable studentId
  subjectOfferingId: string;
  grade: number;
  maxPoints?: number;
  remarks?: string;
  period?: "prelim" | "midterm" | "final" | "overall";
  type?: "activity" | "quiz" | "exam" | "overall";
  component?: string;
  status?: "draft" | "submitted" | "finalized";
}): Promise<GradeEntry> {
  return request<GradeEntry>("/api/grades", {
    method: "POST",
    body: JSON.stringify(grade),
  });
}

export async function deleteGradeApi(studentId: string, offeringId: string): Promise<void> {
  return request<void>(
    `/api/grades?studentId=${encodeURIComponent(studentId)}&subjectOfferingId=${encodeURIComponent(offeringId)}`,
    { method: "DELETE" },
  );
}

export interface GradebookExportData {
  offering: {
    id: string;
    subjectCode: string;
    subjectTitle: string;
    units: number;
    academicYear: string;
    semester: string;
    sectionName: string;
    programName?: string | null;
    yearLevel?: string | null;
    facultyName?: string | null;
  };
  generatedAt: number;
  passingThreshold: number;
  rows: Array<{
    studentId: string;
    name: string;
    programName?: string | null;
    yearLevel?: string | null;
    periodResults: Record<string, number | null>;
    components: Record<string, Array<{ grade: number; maxPoints: number; component: string }>>;
    finalGrade: number | null;
    remarks: string;
    finalized: boolean;
  }>;
}

export async function fetchGradebookExport(offeringId: string): Promise<GradebookExportData> {
  return request<GradebookExportData>(`/api/gradebook/${encodeURIComponent(offeringId)}/export`);
}

// ---------- ATTENDANCE (using subjectOfferingId) ----------
export interface AttendanceRecord {
  id: string;
  studentId: string; // UUID
  subjectOfferingId: string;
  date: string;
  time?: string;
  status: "present" | "absent" | "late" | "excused";
  updatedAt: number;
}

export async function fetchAttendanceRecords(filters?: {
  offeringId?: string;
  date?: string;
  studentId?: string;
}): Promise<AttendanceRecord[]> {
  const params = new URLSearchParams();
  if (filters?.offeringId) params.set("subjectOfferingId", filters.offeringId);
  if (filters?.date) params.set("date", filters.date);
  if (filters?.studentId) params.set("studentId", filters.studentId);
  const query = params.toString() ? `?${params.toString()}` : "";
  return request<AttendanceRecord[]>(`/api/attendance${query}`);
}

export async function saveAttendance(attendance: {
  studentId: string; // human-readable
  subjectOfferingId: string;
  date: string;
  status: "present" | "absent" | "late" | "excused";
  time?: string;
}): Promise<AttendanceRecord> {
  return request<AttendanceRecord>("/api/attendance", {
    method: "POST",
    body: JSON.stringify(attendance),
  });
}

export async function saveAttendanceRecord(attendance: {
  studentId: string;
  offeringId: string;
  date: string;
  status: "present" | "absent" | "late" | "excused";
  time?: string;
}): Promise<AttendanceRecord> {
  return saveAttendance({
    studentId: attendance.studentId,
    subjectOfferingId: attendance.offeringId,
    date: attendance.date,
    status: attendance.status,
    time: attendance.time,
  });
}

export async function enrollStudent(
  studentId: string,
  offeringIds: string[],
  context?: {
    academicYear?: string;
    semester?: string;
    programName?: string;
    yearLevel?: string;
  },
): Promise<StudentEnrollment[]> {
  return createEnrollments({ studentId, offeringIds, ...context });
}

export async function addOrUpdateGrade(
  studentId: string,
  subjectOfferingId: string,
  grade: number,
  remarks?: string,
  period?: "prelim" | "midterm" | "final" | "overall",
  type?: "activity" | "quiz" | "exam" | "overall",
  component?: string,
  status?: GradeEntry["status"],
  maxPoints?: number,
): Promise<GradeEntry> {
  return saveGrade({
    studentId,
    subjectOfferingId,
    grade,
    maxPoints,
    remarks,
    period,
    type,
    component,
    status,
  });
}

// ---------- ACADEMIC STRUCTURE ----------
export interface AcademicStructure {
  academicYears: string[];
  yearLevels: string[];
  semesters: string[];
}

export interface AcademicMetadata {
  years: Array<{ id: string; code: string; name: string; status: string }>;
  semesters: Array<{
    id: string;
    code: string;
    name: string;
    sequence: number;
    academicYearId: string;
    status: string;
  }>;
  programs: Array<{ id: string; name: string }>;
  currentContext: {
    academicYearId: string;
    academicYear: string;
    semesterId: string;
    semester: string;
  } | null;
}

export async function fetchAcademicMetadata(): Promise<AcademicMetadata> {
  return request<AcademicMetadata>("/api/meta/academic-structure");
}

export async function fetchAcademicStructure(): Promise<AcademicStructure> {
  const response = await request<{
    years?: Array<{ code?: string; name?: string }>;
    academicYears?: string[];
    yearLevels?: string[];
    semesters?: Array<{ name?: string }> | string[];
  }>("/api/meta/academic-structure");

  return {
    academicYears:
      response.academicYears ??
      (response.years ?? []).map((year) => year.code || year.name || "").filter(Boolean),
    yearLevels: response.yearLevels ?? [],
    semesters: [
      ...new Set(
        (response.semesters ?? [])
          .map((semester) => (typeof semester === "string" ? semester : semester.name || ""))
          .filter(Boolean),
      ),
    ],
  };
}

// ---------- PROGRAMS ----------
export interface Program {
  id: string;
  name: string;
  description: string | null;
  durationYears: number | null;
  status: string;
  createdAt: string;
}

export async function fetchPrograms(): Promise<string[]> {
  return request<string[]>("/api/programs");
}

export async function fetchProgramsDetailed(): Promise<Program[]> {
  return request<Program[]>("/api/programs/detailed");
}

export async function createProgram(program: {
  name: string;
  description?: string;
}): Promise<Program> {
  return request<Program>("/api/programs", {
    method: "POST",
    body: JSON.stringify(program),
  });
}

export async function updateProgramApi(
  id: string,
  program: Partial<{ name: string; description: string }>,
): Promise<Program> {
  return request<Program>(`/api/programs/${id}`, {
    method: "PUT",
    body: JSON.stringify(program),
  });
}

export async function deleteProgramApi(id: string): Promise<void> {
  return request<void>(`/api/programs/${id}`, {
    method: "DELETE",
  });
}

export async function archiveProgramApi(id: string): Promise<Program> {
  return request<Program>(`/api/programs/${encodeURIComponent(id)}/archive`, {
    method: "PATCH",
  });
}

// ---------- CURRICULUM ----------
export interface CurriculumItem {
  id: string;
  programId: string;
  programName?: string;
  yearLevel: string;
  semester: string;
  subjectId: string;
  subjectCode?: string;
  subjectTitle?: string;
  units?: number;
  classification: "Major" | "Minor" | null;
}

export async function fetchCurriculum(filters?: {
  programId?: string;
  program?: string;
  yearLevel?: string;
  semester?: string;
  classification?: "All" | "Major" | "Minor" | "Unclassified";
}): Promise<CurriculumItem[]> {
  const params = new URLSearchParams();
  if (filters?.programId) params.set("programId", filters.programId);
  if (filters?.program) params.set("program", filters.program);
  if (filters?.yearLevel) params.set("yearLevel", filters.yearLevel);
  if (filters?.semester) params.set("semester", filters.semester);
  if (filters?.classification && filters.classification !== "All") {
    params.set("classification", filters.classification);
  }
  const query = params.toString() ? `?${params.toString()}` : "";
  return request<CurriculumItem[]>(`/api/curriculum${query}`);
}

export async function createCurriculumItem(item: {
  programId: string;
  yearLevel: string;
  semester: string;
  subjectId: string;
  classification: "Major" | "Minor";
}): Promise<CurriculumItem> {
  return request<CurriculumItem>("/api/curriculum", {
    method: "POST",
    body: JSON.stringify(item),
  });
}

export async function createCurriculumItems(item: {
  programId: string;
  yearLevel: string;
  semester: string;
  subjectIds: string[];
  classification: "Major" | "Minor";
}): Promise<CurriculumItem[]> {
  return request<CurriculumItem[]>("/api/curriculum/bulk", {
    method: "POST",
    body: JSON.stringify(item),
  });
}

export async function deleteCurriculumItem(id: string): Promise<void> {
  return request<void>(`/api/curriculum/${id}`, {
    method: "DELETE",
  });
}

export async function updateCurriculumItem(
  id: string,
  item: {
    programId: string;
    yearLevel: string;
    semester: string;
    subjectId: string;
    classification: "Major" | "Minor";
  },
): Promise<CurriculumItem> {
  return request<CurriculumItem>(`/api/curriculum/${id}`, {
    method: "PUT",
    body: JSON.stringify(item),
  });
}

export interface CorData {
  student: {
    studentId: string;
    name: string;
  };
  academicContext: {
    academicYear: string;
    semester: string;
    yearLevel: string;
    program: string;
    section: string;
  };
  subjects: Array<{
    enrollmentId: string;
    subjectCode: string;
    subjectTitle: string;
    classification: "Major" | "Minor" | null;
    units: number;
    schedule?: string | null;
    room?: string | null;
    sectionName?: string | null;
    facultyName?: string | null;
    grade?: number | null;
    remarks?: string | null;
    gradeStatus?: string | null;
    gradePeriod?: string | null;
  }>;
  totalUnits: number;
}

export async function fetchCor(
  studentId: string,
  filters?: { academicYearId?: string; semesterId?: string },
): Promise<CorData> {
  const params = new URLSearchParams();
  if (filters?.academicYearId) params.set("academicYearId", filters.academicYearId);
  if (filters?.semesterId) params.set("semesterId", filters.semesterId);
  const query = params.toString() ? `?${params}` : "";
  return request<CorData>(`/api/cor/${encodeURIComponent(studentId)}${query}`);
}

export interface StudentRequestType {
  id: string;
  code: string;
  name: string;
  description?: string | null;
}

export interface StudentRequest {
  id: string;
  studentId: string;
  requestTypeId: string;
  referenceNumber?: string | null;
  requestTypeCode?: string;
  requestTypeName?: string;
  details?: string | null;
  purpose?: string | null;
  subject?: string | null;
  academicYear?: string | null;
  status: "pending" | "under_review" | "approved" | "rejected" | "completed";
  remarks?: string | null;
  submittedAt: number;
  updatedAt: number;
  reviewedAt?: number | null;
  studentNumber?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  suffix?: string | null;
  programName?: string | null;
  yearLevel?: string | null;
  history?: Array<{
    id: string;
    status: string;
    remarks?: string | null;
    changedByName?: string | null;
    changedAt: number;
  }>;
}

export async function fetchStudentRequestTypes(): Promise<StudentRequestType[]> {
  return request<StudentRequestType[]>("/api/student-request-types");
}

export async function fetchStudentRequests(filters?: {
  studentId?: string;
  status?: string;
  requestTypeId?: string;
  academicYear?: string;
  search?: string;
}): Promise<StudentRequest[]> {
  const params = new URLSearchParams();
  if (filters?.studentId) params.set("studentId", filters.studentId);
  if (filters?.status) params.set("status", filters.status);
  if (filters?.requestTypeId) params.set("requestTypeId", filters.requestTypeId);
  if (filters?.academicYear) params.set("academicYear", filters.academicYear);
  if (filters?.search) params.set("search", filters.search);
  const query = params.toString() ? `?${params}` : "";
  return request<StudentRequest[]>(`/api/student-requests${query}`);
}

export async function fetchStudentRequest(id: string): Promise<StudentRequest> {
  return request<StudentRequest>(`/api/student-requests/${encodeURIComponent(id)}`);
}

export async function fetchApprovedStudentRequestDocument(id: string): Promise<StudentRequest> {
  return request<StudentRequest>(`/api/student-requests/${encodeURIComponent(id)}/export`);
}

export async function createStudentRequest(payload: {
  requestTypeId: string;
  purpose: string;
  details?: string;
  subject?: string;
  academicYear?: string;
}): Promise<StudentRequest> {
  return request<StudentRequest>("/api/student-requests", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateStudentRequestStatus(
  id: string,
  payload: { status: StudentRequest["status"]; remarks?: string },
): Promise<StudentRequest> {
  return request<StudentRequest>(`/api/student-requests/${encodeURIComponent(id)}/status`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

// ---------- SECTIONS ----------
export interface Section {
  id: string;
  code: string;
  name: string;
  programId: string;
  yearLevel: string;
  semesterId: string;
  academicYearId: string;
  capacity?: number | null;
  status: "active" | "inactive";
  createdAt: number;
  programName?: string;
  semesterName?: string;
  academicYear?: string;
}

export async function fetchSections(): Promise<Section[]> {
  const response = await request<{ data: Section[] }>("/api/sections");
  return response.data;
}

export async function createSection(section: {
  code: string;
  name: string;
  programId: string;
  yearLevel: string;
  semesterId: string;
  academicYearId: string;
  capacity?: number;
}): Promise<Section> {
  return request<Section>("/api/sections", {
    method: "POST",
    body: JSON.stringify(section),
  });
}

// ---------- RE-ENROLLMENT ----------
export interface EligibleReenrollment {
  id: string;
  studentId: string;
  firstName: string;
  middleName?: string | null;
  suffix?: string | null;
  lastName: string;
  program?: string;
  yearLevel?: string;
  semester?: string;
  academicYear?: string;
  section?: string;
  sectionId?: string;
  eligibilityStatus?: "eligible" | "ineligible" | "manual_review" | "processed";
  eligibilityReason?: string;
  canProcess?: boolean;
  eligibleOfferingCount?: number;
  enrollmentStatus?: "complete" | "partial";
}

export async function fetchEligibleReenrollments(): Promise<EligibleReenrollment[]> {
  return request<EligibleReenrollment[]>("/api/students/eligible-for-reenrollment?includeAll=true");
}

export interface ReenrollmentResult {
  studentId: string;
  target: {
    academicYear: string;
    yearLevel: string;
    semester: string;
  };
  enrollmentsCreated: number;
  eligibleOfferingCount?: number;
  selectedOfferingCount?: number;
  enrollmentStatus: "complete" | "partial";
  reviewSubjectCount?: number;
  unavailableSubjectCount?: number;
}

export async function reenrollStudent(
  studentId: string,
  data: {
    nextSemester?: string;
    nextYear?: string;
    nextAcademicYear?: string;
    offeringIds?: string[];
  },
): Promise<ReenrollmentResult> {
  return request<ReenrollmentResult>(`/api/students/${encodeURIComponent(studentId)}/reenroll`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export interface ReenrollmentOffering {
  id: string;
  subjectCode: string;
  subjectTitle: string;
  classification: "Major" | "Minor" | null;
  units: number;
  schedule?: string | null;
  room?: string | null;
  status: string;
  academicYear: string;
  semester: string;
  sectionName?: string | null;
  facultyName?: string | null;
  alreadyEnrolled?: number | boolean;
}

export async function fetchReenrollmentOfferings(studentId: string): Promise<{
  target: ReenrollmentResult["target"];
  offerings: ReenrollmentOffering[];
  enrollmentStatus: "complete" | "partial";
  reviewSubjectCount: number;
  unavailableSubjectCount: number;
}> {
  return request(`/api/students/${encodeURIComponent(studentId)}/reenrollment-offerings`);
}

export async function bulkReenrollStudents(studentIds: string[]): Promise<{
  successful: Array<{
    studentId: string;
    target: ReenrollmentResult["target"];
    enrollmentsCreated: number;
    eligibleOfferingCount: number;
  }>;
  partial: Array<{
    studentId: string;
    target: ReenrollmentResult["target"];
    enrollmentsCreated: number;
    eligibleOfferingCount: number;
    reviewSubjectCount: number;
    unavailableSubjectCount: number;
  }>;
  rejected: Array<{ studentId: string; message: string }>;
  skipped: Array<{ studentId: string; message: string }>;
  failed: Array<{ studentId: string; message: string }>;
  counts: {
    fullyEnrolled: number;
    partiallyEnrolled: number;
    skipped: number;
    failed: number;
  };
}> {
  return request("/api/students/reenroll/bulk", {
    method: "POST",
    body: JSON.stringify({ studentIds }),
  });
}

export interface RegistrarAcademicPerformanceRecord {
  enrollmentId: string;
  studentUuid: string;
  studentId: string;
  firstName: string;
  lastName: string;
  programId: string;
  program: string;
  yearLevel: string;
  academicYearId: string;
  academicYear: string;
  semesterId: string;
  semester: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  units: number | null;
  facultyName: string | null;
  gradeId: string | null;
  grade: number | null;
  remarks: string | null;
  gradeStatus: "draft" | "submitted" | "finalized" | null;
  period: string | null;
  submittedAt: number | null;
  prelimGrade: number | null;
  midtermGrade: number | null;
  finalGrade: number | null;
  status: "passed" | "failed" | "incomplete" | "pending" | "no_grade";
  remark: "Passed" | "Failed" | "Incomplete" | "Pending" | "No Grade Recorded";
}

export interface RegistrarAcademicPerformanceSummary {
  failingStudents: number;
  failingSubjectRecords: number;
  incompleteStudents: number;
  pendingStudents: number;
  noGradeStudents: number;
}

export async function fetchRegistrarAcademicPerformance(
  filters: {
    academicYearId?: string;
    semesterId?: string;
    programId?: string;
    yearLevel?: string;
    subjectId?: string;
    studentId?: string;
    status?: string;
    search?: string;
  } = {},
) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  return request<{
    summary: RegistrarAcademicPerformanceSummary;
    records: RegistrarAcademicPerformanceRecord[];
  }>(`/api/registrar/academic-performance${suffix}`);
}

// ---------- RECORDS FINALIZATION ----------
export interface FinalizeStudentRecordsResult {
  success: boolean;
  finalizedCount: number;
  message: string;
}

export async function finalizeStudentRecords(
  studentId: string,
  data?: {
    period?: "prelim" | "midterm" | "final" | "overall";
    subjectOfferingId?: string;
    academicYear?: string;
    semester?: string;
  },
): Promise<FinalizeStudentRecordsResult> {
  return request<FinalizeStudentRecordsResult>(
    `/api/students/${encodeURIComponent(studentId)}/finalize-records`,
    {
      method: "POST",
      body: JSON.stringify(data || {}),
    },
  );
}

// ---------- ANNOUNCEMENTS ----------
export interface Announcement {
  id: string;
  title: string;
  body: string;
  category?: string;
  audience?: string;
  subjectId?: string | null;
  pinned?: boolean | number;
  authorName?: string;
  authorRole?: string;
  createdAt: number;
  datePosted?: string;
}

export async function fetchAnnouncements(): Promise<Announcement[]> {
  const response = await request<Announcement[] | { data: Announcement[] }>("/api/announcements");
  return Array.isArray(response) ? response : response.data;
}

export async function createAnnouncement(announcement: {
  title: string;
  body: string;
  category: string;
  audience: string;
  authorName: string;
  authorRole: string;
}): Promise<any> {
  return request<any>("/api/announcements", {
    method: "POST",
    body: JSON.stringify(announcement),
  });
}

export async function updateAnnouncement(
  id: string,
  announcement: { title: string; body: string; category: string; audience: string },
): Promise<Announcement> {
  return request<Announcement>(`/api/announcements/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(announcement),
  });
}

export async function deleteAnnouncementApi(id: string): Promise<void> {
  return request<void>(`/api/announcements?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

// ---------- NOTIFICATIONS ----------
export interface NotificationItem {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: number;
  relatedId?: string | null;
}

export async function fetchNotifications(userId: string): Promise<NotificationItem[]> {
  const response = await request<NotificationItem[] | { data: NotificationItem[] }>(
    `/api/notifications?userId=${encodeURIComponent(userId)}`,
  );
  return Array.isArray(response) ? response : response.data;
}

// ---------- DASHBOARD STATS ----------
export interface RegistrarDashboardStats {
  pendingApplications: number;
  approvedStudents: number;
  pendingEnrollments: number;
  activeStudents: number;
  totalSubjects: number;
  assignedFaculty: number;
  programsOffered: number;
  eligibleReenrollment: number;
  failingStudents: number;
  failingSubjectRecords: number;
  incompleteStudents: number;
  pendingStudents: number;
  noGradeStudents: number;
  recentActivities: { type: string; message: string; actor?: string; date: string | null }[];
}

export async function fetchRegistrarDashboardStats(): Promise<RegistrarDashboardStats> {
  return request<RegistrarDashboardStats>("/api/dashboard/registrar");
}

export interface AdminDashboardStats {
  totalStudents: number;
  activeFaculty: number;
  activeOfferings: number;
  pendingApplications: number;
}

export async function fetchAdminDashboardStats(): Promise<AdminDashboardStats> {
  return request<AdminDashboardStats>("/api/dashboard/admin");
}

export interface AdminAnalytics {
  totalStudents: number;
  activeFaculty: number;
  registrars: number;
  subjectOfferings: number;
  studentsByProgram: { program: string; count: number }[];
  studentsByYearLevel: { yearLevel: string; count: number }[];
  approvedNotEnrolledByYearLevel: { yearLevel: string; count: number }[];
  studentEnrollmentSummary: {
    enrolled: number;
    approvedNotEnrolled: number;
    activeNotEnrolled: number;
    pendingRegistrations: number;
  };
  academicYear: string | null;
  semester: string | null;
}

export async function fetchAdminAnalytics(): Promise<AdminAnalytics> {
  return request<AdminAnalytics>("/api/dashboard/analytics");
}

export interface AnalyticsChartValue {
  label: string;
  count: number;
}

export interface AnalyticsFilter {
  academicYearId?: string;
  semesterId?: string;
  programId?: string;
  yearLevel?: string;
  sectionId?: string;
  startDate?: string;
  endDate?: string;
}

export interface AnalyticsDashboardData {
  filters: {
    academicYearId: string;
    academicYear: string;
    semesterId: string;
    semester: string;
    programId: string;
    program: string;
    yearLevel: string;
    sectionId: string;
    section: string;
    startDate: string | null;
    endDate: string | null;
  };
  filterOptions: {
    academicYears: { id: string; name: string }[];
    semesters: { id: string; name: string; sequence: number }[];
    programs: { id: string; name: string }[];
    yearLevels: string[];
    sections: { id: string; name: string; programId: string | null; yearLevel: string | null }[];
  };
  overview: {
    totalStudents: number;
    activeStudents: number;
    pendingStudents: number;
    inactiveStudents: number;
    otherStudentStatuses: number;
    activeFaculty: number;
    totalEnrolledStudents: number;
    subjectEnrollmentRecords: number;
    activeOfferings: number;
  };
  annualComparison: {
    scope: string;
    byAcademicYear: {
      label: string;
      distinctStudents: number;
      subjectEnrollmentRecords: number;
      studentChange: number | null;
      studentChangePercent: number | null;
      subjectEnrollmentRecordChange: number | null;
      subjectEnrollmentRecordChangePercent: number | null;
    }[];
  };
  students: {
    byProgram: AnalyticsChartValue[];
    byYearLevel: AnalyticsChartValue[];
    bySection: AnalyticsChartValue[];
    newVsReturning: { newStudents: number; returningStudents: number } | null;
    populationDistribution: AnalyticsChartValue[];
  };
  enrollment: {
    distinctStudents: number;
    subjectEnrollmentRecords: number;
    byProgram: AnalyticsChartValue[];
    byYearLevel: AnalyticsChartValue[];
    bySection: AnalyticsChartValue[];
    byAcademicPeriod: AnalyticsChartValue[];
    byAcademicYear: AnalyticsChartValue[];
    newVsReturning: { newStudents: number; returningStudents: number } | null;
    offerings: {
      total: number;
      full: number;
      hasCapacity: number;
      unknownCapacity: number;
      availableSeats: number;
    };
  };
  performance: {
    classAverage: number | null;
    byProgram: { label: string; average: number | null; gradedRecords: number }[];
    gradeDistribution: AnalyticsChartValue[];
    passingRate: number | null;
    failingRate: number | null;
    passingThreshold: number;
    prelimAverage: number | null;
    midtermAverage: number | null;
    finalAverage: number | null;
    incompleteStudentCount: number | null;
    ungradedEnrollmentCount: number;
    gradedRecords: number;
    finalizedStudents: number;
    passingRecords: number;
    failingRecords: number;
    passingStudents: number;
    failingStudents: number;
    topStudents: { name: string; average: number }[];
    atRiskStudents: null;
    riskCriteriaAvailable: boolean;
  };
  attendance: {
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate: number | null;
    denominator: number;
    denominatorDefinition: string;
    byProgram: { label: string; present: number; late: number; absent: number; excused: number }[];
    byYearLevel: {
      label: string;
      present: number;
      late: number;
      absent: number;
      excused: number;
    }[];
    bySubject: { label: string; present: number; late: number; absent: number; excused: number }[];
    weeklyTrend: AnalyticsChartValue[];
    monthlyTrend: AnalyticsChartValue[];
    frequentAbsences: null;
  };
  faculty: {
    activeFaculty: number;
    assignedOfferings: number;
    byDepartment: AnalyticsChartValue[];
    averageWorkloadUnits: number | null;
    unassignedOfferings: number;
    workload: { name: string; department: string; offerings: number; units: number }[];
    evaluationAverage: number | null;
  };
  applications: {
    total: number;
    byStatus: {
      pending: number;
      approved: number;
      rejected: number;
      archived: number;
      other: number;
    };
    statusDistribution: AnalyticsChartValue[];
    monthlySubmissions: AnalyticsChartValue[];
    monthlyDecisions: AnalyticsChartValue[];
    monthlyApprovals: AnalyticsChartValue[];
    averageProcessingDays: number | null;
    archivedStatusAvailable: boolean;
  };
}

export async function fetchAnalytics(
  filters: AnalyticsFilter = {},
): Promise<AnalyticsDashboardData> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return request<AnalyticsDashboardData>(`/api/analytics${query ? `?${query}` : ""}`);
}

export async function updateUserApi(
  id: string,
  patch: { firstName: string; middleName?: string | null; lastName: string; email: string },
): Promise<UserAccount> {
  return request<UserAccount>(`/api/users/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

// ---------- REPORTS ----------
export type EnrollmentReportStatus = "enrolled" | "dropped" | "completed" | "all";

export interface EnrollmentReportFilters {
  academicYearId?: string;
  semesterId?: string;
  programId?: string;
  status?: EnrollmentReportStatus;
}

export interface EnrollmentReport {
  totalEnrolled: number;
  subjectEnrollments: number;
  byProgram: Record<string, number>;
  byYear: Record<string, number>;
  bySemester: Record<string, number>;
  filters: {
    academicYearId: string;
    academicYear: string;
    semesterId: string;
    semester: string;
    programId: string;
    program: string;
    status: EnrollmentReportStatus;
  };
}

export async function fetchReportEnrollment(
  filters: EnrollmentReportFilters = {},
): Promise<EnrollmentReport> {
  const params = new URLSearchParams();
  if (filters.academicYearId) params.set("academicYearId", filters.academicYearId);
  if (filters.semesterId) params.set("semesterId", filters.semesterId);
  if (filters.programId) params.set("programId", filters.programId);
  if (filters.status) params.set("status", filters.status);
  const query = params.toString() ? `?${params.toString()}` : "";
  return request<EnrollmentReport>(`/api/reports/enrollment${query}`);
}

export interface FacultyLoadReportEntry {
  facultyId: string;
  name: string;
  subjectCount: number;
  totalUnits: number;
}

export async function fetchReportFacultyLoad(
  filters: { academicYearId?: string; semesterId?: string } = {},
): Promise<FacultyLoadReportEntry[]> {
  const params = new URLSearchParams();
  if (filters.academicYearId) params.set("academicYearId", filters.academicYearId);
  if (filters.semesterId) params.set("semesterId", filters.semesterId);
  const query = params.toString() ? `?${params.toString()}` : "";
  return request<FacultyLoadReportEntry[]>(`/api/reports/faculty-load${query}`);
}

export interface StudentReportEntry {
  studentId: string;
  firstName: string;
  lastName: string;
  program: string | null;
  yearLevel: string | null;
  semester: string | null;
}

export async function fetchReportStudents(): Promise<StudentReportEntry[]> {
  return request<StudentReportEntry[]>("/api/reports/students");
}

export interface CurriculumReportEntry {
  id: string;
  programName: string;
  yearLevel: string;
  semester: string;
  subjectCode: string;
  subjectTitle: string;
  units: number;
  classification: "Major" | "Minor" | null;
}

export async function fetchReportCurriculum(): Promise<CurriculumReportEntry[]> {
  return request<CurriculumReportEntry[]>("/api/reports/curriculum");
}

// ---------- FACULTY EVALUATIONS ----------
export interface FacultyEvaluationPeriod {
  id: string;
  title: string;
  academicYearId: string;
  semesterId: string;
  startDate: string;
  endDate: string;
  status: "draft" | "active" | "closed";
  academicYear?: string;
  semester?: string;
}

export interface EvaluationCriterion {
  id: string;
  name: string;
  description?: string | null;
  displayOrder: number;
  isActive: number;
}

export interface EvaluationQuestion {
  id: string;
  criteriaId: string;
  category?: string;
  questionText: string;
  isRequired: number;
  displayOrder: number;
  isActive: number;
}

export interface EvaluationPeriodQuestion {
  questionId: string;
  criteriaId: string;
  category: string;
  categoryOrder: number;
  questionText: string;
  isRequired: number;
  questionType: "rating";
  ratingScale?: Array<{ value: number; label: string }>;
  displayOrder: number;
}

export interface EvaluationQuestionnaireCategory {
  name: string;
  description?: string;
  questions: Array<{
    questionText: string;
    isRequired: boolean;
    questionType: "rating";
  }>;
}

export interface EvaluationQuestionnaire {
  status?: "draft" | "active" | "closed";
  version?: number;
  categories: EvaluationQuestionnaireCategory[];
  ratingScale: Array<{ value: number; label: string }>;
}

export interface EligibleFacultyEvaluation {
  evaluationId: string;
  evaluationTitle: string;
  startDate: string;
  endDate: string;
  periodStatus: "draft" | "active" | "closed";
  canSubmit: boolean;
  academicYear: string;
  semester: string;
  subjectOfferingId: string;
  subjectCode: string;
  subjectTitle: string;
  facultyId: string;
  facultyName: string;
  programName?: string | null;
  completed: number;
}

export interface FacultyEvaluationReportGroup {
  evaluationId: string;
  evaluationTitle: string;
  academicYear: string;
  semester: string;
  facultyId: string;
  facultyName: string;
  subjectOfferingId: string;
  subjectCode: string;
  subjectTitle: string;
  programName?: string | null;
  responseCount: number;
  overallAverage: number;
  interpretation: string;
  categories: Array<{
    criteriaId: string;
    category: string;
    average: number;
    interpretation: string;
  }>;
  questions: Array<{
    questionId: string;
    questionText: string;
    average: number;
    interpretation: string;
  }>;
}

export interface FacultyEvaluationReport {
  periods: FacultyEvaluationPeriod[];
  completion: Array<{
    evaluationId: string;
    eligibleCount: number | null;
    completedCount: number | null;
    percentage: number | null;
    suppressed: boolean;
  }>;
  groups: FacultyEvaluationReportGroup[];
}

function evaluationQuery(filters: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export async function fetchFacultyEvaluationPeriods(): Promise<FacultyEvaluationPeriod[]> {
  return request<FacultyEvaluationPeriod[]>("/api/evaluations/periods");
}

export async function createFacultyEvaluationPeriod(input: {
  title: string;
  academicYearId: string;
  semesterId: string;
  startDate: string;
  endDate: string;
}): Promise<FacultyEvaluationPeriod> {
  return request<FacultyEvaluationPeriod>("/api/evaluations/periods", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateFacultyEvaluationPeriod(
  id: string,
  patch: Partial<FacultyEvaluationPeriod>,
): Promise<FacultyEvaluationPeriod> {
  return request<FacultyEvaluationPeriod>(`/api/evaluations/periods/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export async function deleteFacultyEvaluationPeriod(id: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/api/evaluations/periods/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function fetchEvaluationCriteria(): Promise<EvaluationCriterion[]> {
  return request<EvaluationCriterion[]>("/api/evaluations/criteria");
}

export async function saveEvaluationCriterion(
  input: Partial<EvaluationCriterion> & { name: string },
  id?: string,
): Promise<EvaluationCriterion> {
  return request<EvaluationCriterion>(
    id ? `/api/evaluations/criteria/${encodeURIComponent(id)}` : "/api/evaluations/criteria",
    {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function fetchEvaluationQuestions(): Promise<EvaluationQuestion[]> {
  return request<EvaluationQuestion[]>("/api/evaluations/questions");
}

export async function saveEvaluationQuestion(
  input: Partial<Omit<EvaluationQuestion, "isRequired">> & {
    criteriaId: string;
    questionText: string;
    isRequired?: boolean | number;
  },
  id?: string,
): Promise<EvaluationQuestion> {
  return request<EvaluationQuestion>(
    id ? `/api/evaluations/questions/${encodeURIComponent(id)}` : "/api/evaluations/questions",
    {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function fetchEvaluationQuestionsForPeriod(
  periodId: string,
  subjectOfferingId?: string,
): Promise<EvaluationPeriodQuestion[]> {
  const query = subjectOfferingId
    ? `?subjectOfferingId=${encodeURIComponent(subjectOfferingId)}`
    : "";
  return request<EvaluationPeriodQuestion[]>(
    `/api/evaluations/periods/${encodeURIComponent(periodId)}/questions${query}`,
  );
}

export async function fetchDefaultFacultyEvaluationQuestionnaire(): Promise<EvaluationQuestionnaire> {
  return request<EvaluationQuestionnaire>("/api/evaluations/questionnaire/default");
}

export async function fetchFacultyEvaluationQuestionnaire(
  periodId: string,
): Promise<EvaluationQuestionnaire> {
  const response = await request<
    Omit<EvaluationQuestionnaire, "categories"> & {
      categories?: EvaluationQuestionnaireCategory[];
      questions: EvaluationPeriodQuestion[];
    }
  >(`/api/evaluations/periods/${encodeURIComponent(periodId)}/questionnaire`);
  if (!response.questions.length && !response.categories?.length && response.status === "draft") {
    const defaults = await fetchDefaultFacultyEvaluationQuestionnaire();
    return { ...defaults, status: response.status, version: response.version };
  }
  const categories = new Map<string, EvaluationQuestionnaireCategory>();
  for (const question of response.questions) {
    let category = categories.get(question.category);
    if (!category) {
      category = { name: question.category, questions: [] };
      categories.set(question.category, category);
    }
    category.questions.push({
      questionText: question.questionText,
      isRequired: Boolean(question.isRequired),
      questionType: question.questionType,
    });
  }
  return {
    status: response.status,
    version: response.version,
    categories: response.categories || [...categories.values()],
    ratingScale: response.ratingScale,
  };
}

export async function saveFacultyEvaluationQuestionnaire(
  periodId: string,
  questionnaire: Pick<EvaluationQuestionnaire, "categories" | "ratingScale">,
): Promise<{ saved: true; questions: EvaluationPeriodQuestion[] }> {
  return request(`/api/evaluations/periods/${encodeURIComponent(periodId)}/questionnaire`, {
    method: "PUT",
    body: JSON.stringify(questionnaire),
  });
}

export async function fetchEligibleFacultyEvaluations(): Promise<EligibleFacultyEvaluation[]> {
  return request<EligibleFacultyEvaluation[]>("/api/evaluations/eligible");
}

export async function submitFacultyEvaluation(input: {
  evaluationId: string;
  subjectOfferingId: string;
  answers: Array<{ questionId: string; rating: number }>;
  facultyStrengths?: string;
  areasForImprovement?: string;
  additionalComments?: string;
}): Promise<{ success: true; completed: true }> {
  return request("/api/evaluations/submit", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function fetchFacultyEvaluationReport(
  filters: Record<string, string | undefined> = {},
): Promise<FacultyEvaluationReport> {
  return request<FacultyEvaluationReport>(`/api/evaluations/reports${evaluationQuery(filters)}`);
}

export async function fetchMyFacultyEvaluationResults(): Promise<FacultyEvaluationReport> {
  return request<FacultyEvaluationReport>("/api/evaluations/my-results");
}

// ---------- SETTINGS ----------
export async function fetchSettings(): Promise<Record<string, string | boolean>> {
  return request<Record<string, string | boolean>>("/api/settings");
}

export async function saveSettings(
  settings: Record<string, string | boolean>,
): Promise<{ success: true }> {
  return request<{ success: true }>("/api/settings", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

// ---------- ACTIVITY LOGS ----------
export interface ActivityLogEntry {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  details: string;
  role: string;
  createdAt: string;
}

export async function fetchActivityLogs(): Promise<ActivityLogEntry[]> {
  const response = await request<ActivityLogEntry[] | { data?: ActivityLogEntry[] }>(
    "/api/activity-logs",
  );
  return Array.isArray(response) ? response : (response.data ?? []);
}

// ---------- CLEARANCE (stubs) ----------
export async function fetchAccounts(): Promise<any[]> {
  return request<any[]>("/api/finance/accounts");
}

export async function fetchClearances(): Promise<any[]> {
  return request<any[]>("/api/clearances");
}

export async function issueClearance(
  accountId: string,
  issuedBy: string,
  semester: string,
): Promise<any> {
  return request<any>(`/api/clearances/issue`, {
    method: "POST",
    body: JSON.stringify({ accountId, issuedBy, semester }),
  });
}

export async function markAccountPaid(accountId: string): Promise<any> {
  return request<any>(`/api/finance/accounts/${encodeURIComponent(accountId)}/mark-paid`, {
    method: "POST",
  });
}

export async function revokeClearance(id: string): Promise<any> {
  return request<any>(`/api/clearances/${encodeURIComponent(id)}/revoke`, {
    method: "POST",
  });
}
