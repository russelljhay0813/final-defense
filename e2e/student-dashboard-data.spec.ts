import { expect, test, type Page } from "@playwright/test";

type StudentFixture = {
  studentId: string;
  databaseId: string;
  userId: string;
  email: string;
  name: string;
  profileAcademicYear: string;
  profileSemester: string;
  yearLevel: string;
  dashboardYearLevel?: string;
  apiYearLevel?: string | null;
  corPeriod: "current" | "next";
  corYearLevel: string;
  profileYearLevel?: string;
  historyYearLevel?: string;
  completedSubjects: number;
  completedUnits: number;
  completedSubjectsInCurrentTerm: number;
  completedUnitsInCurrentTerm: number;
  gwa: number;
  activeEnrollments: Array<{
    period: "current" | "next" | "demo";
    code: string;
    units: number;
    yearLevel?: string;
  }>;
};

const currentPeriod = {
  academicYearId: "ay-2025-2026",
  academicYearCode: "2025-2026",
  semesterId: "semester-2025-2026-1",
  semesterName: "First Semester",
};

const periods = {
  current: currentPeriod,
  next: {
    academicYearId: "ay-2025-2026",
    academicYearCode: "2025-2026",
    semesterId: "semester-2025-2026-2",
    semesterName: "Second Semester",
  },
  demo: {
    academicYearId: "ay-demo-2024-2025",
    academicYearCode: "2024-2025",
    semesterId: "semester-demo-2024-2025-1",
    semesterName: "First Semester",
  },
};

const students: StudentFixture[] = [
  {
    studentId: "STD2026-3548",
    databaseId: "student-3548",
    userId: "user-3548",
    email: "althea.mercado@piat.edu.ph",
    name: "Althea Mercado",
    profileAcademicYear: "2024-2025",
    profileSemester: "First Semester",
    yearLevel: "1st Year",
    completedSubjects: 8,
    completedUnits: 23,
    completedSubjectsInCurrentTerm: 8,
    completedUnitsInCurrentTerm: 23,
    gwa: 87.35,
    corPeriod: "current",
    corYearLevel: "1st Year",
    activeEnrollments: [{ period: "demo", code: "HOS 102", units: 3, yearLevel: "1st Year" }],
  },
  {
    studentId: "STD2026-0159",
    databaseId: "student-0159",
    userId: "user-0159",
    email: "francesca.rivera@piat.edu.ph",
    name: "Francesca Rivera",
    profileAcademicYear: "2025-2026",
    profileSemester: "Second Semester",
    yearLevel: "2nd Year",
    completedSubjects: 16,
    completedUnits: 46,
    completedSubjectsInCurrentTerm: 0,
    completedUnitsInCurrentTerm: 0,
    gwa: 89.91,
    corPeriod: "next",
    corYearLevel: "1st Year",
    activeEnrollments: [{ period: "next", code: "PE 102", units: 2, yearLevel: "1st Year" }],
  },
  {
    studentId: "STD2026-0203",
    databaseId: "student-0203",
    userId: "user-0203",
    email: "kenji.macapagal@piat.edu.ph",
    name: "Kenji Macapagal",
    profileAcademicYear: "2025-2026",
    profileSemester: "Second Semester",
    yearLevel: "3rd Year",
    completedSubjects: 30,
    completedUnits: 88,
    completedSubjectsInCurrentTerm: 0,
    completedUnitsInCurrentTerm: 0,
    gwa: 90.95,
    corPeriod: "next",
    corYearLevel: "1st Year",
    activeEnrollments: [
      { period: "next", code: "PE 102", units: 2, yearLevel: "1st Year" },
      { period: "demo", code: "HOS 102", units: 3, yearLevel: "1st Year" },
    ],
  },
  {
    studentId: "STD2026-1988",
    databaseId: "student-1988",
    userId: "user-1988",
    email: "rafael.dela.cruz@piat.edu.ph",
    name: "Rafael Dela Cruz",
    profileAcademicYear: "2024-2025",
    profileSemester: "First Semester",
    yearLevel: "4th Year",
    dashboardYearLevel: "3rd Year",
    apiYearLevel: null,
    historyYearLevel: "3rd Year",
    completedSubjects: 42,
    completedUnits: 124,
    completedSubjectsInCurrentTerm: 6,
    completedUnitsInCurrentTerm: 18,
    gwa: 87.97,
    corPeriod: "current",
    corYearLevel: "3rd Year",
    activeEnrollments: [{ period: "demo", code: "HOS 102", units: 3, yearLevel: "1st Year" }],
  },
];

function splitUnits(count: number, total: number) {
  const base = Math.floor(total / count);
  return Array.from({ length: count }, (_, index) => base + (index < total % count ? 1 : 0));
}

function makePayload(student: StudentFixture) {
  let enrollmentSequence = 0;
  const enrollments = [];
  const completedUnits = splitUnits(student.completedSubjects, student.completedUnits);
  const currentTermSubjectCount = student.completedSubjectsInCurrentTerm;
  const currentTermUnits = splitUnits(currentTermSubjectCount, student.completedUnitsInCurrentTerm);
  const historyYearLevel = student.historyYearLevel ?? student.yearLevel;

  for (let index = 0; index < student.completedSubjects; index += 1) {
    const inCurrentTerm = index < currentTermSubjectCount;
    const period = inCurrentTerm ? periods.current : periods.demo;
    const units = inCurrentTerm ? currentTermUnits[index] : completedUnits[index];
    const id = `completed-${student.studentId}-${index}`;
    enrollmentSequence += 1;
    enrollments.push({
      id,
      studentId: student.databaseId,
      subjectOfferingId: id,
      subjectId: `subject-${student.studentId}-${index}`,
      subjectCode: `SUB-${student.studentId.slice(-4)}-${index}`,
      subjectTitle: `Completed subject ${index + 1}`,
      status: "completed",
      enrolledAt: enrollmentSequence,
      units,
      ...period,
      yearLevel: historyYearLevel,
      programName: "Diploma in Hospitality Services and Technology",
      sectionName: `${historyYearLevel} ${period.semesterName}`,
    });
  }

  for (const activeEnrollment of student.activeEnrollments) {
    const period = periods[activeEnrollment.period];
    const yearLevel = activeEnrollment.yearLevel || historyYearLevel;
    const id = `active-${student.studentId}-${enrollmentSequence}`;
    enrollmentSequence += 1;
    enrollments.push({
      id,
      studentId: student.databaseId,
      subjectOfferingId: id,
      subjectId: `subject-${activeEnrollment.code}`,
      subjectCode: activeEnrollment.code,
      subjectTitle: activeEnrollment.code,
      status: "enrolled",
      enrolledAt: enrollmentSequence,
      units: activeEnrollment.units,
      ...period,
      yearLevel,
      programName: "Diploma in Hospitality Services and Technology",
      sectionName: `${yearLevel} ${period.semesterName}`,
    });
  }

  const grades = enrollments
    .filter((entry) => entry.status === "completed")
    .map((entry, index) => ({
      id: `grade-${entry.id}`,
      studentId: student.databaseId,
      subjectOfferingId: entry.subjectOfferingId,
      grade: student.gwa,
      remarks: index === 0 ? "Completed mock record" : null,
      syntheticMarker: index === 0 ? "[SYNTHETIC-DEMO:E2E]" : null,
      period: "overall",
      type: "overall",
      status: "finalized",
      submittedAt: entry.enrolledAt,
    }));

  const apiYearLevel =
    student.apiYearLevel !== undefined ? student.apiYearLevel : student.yearLevel;
  return {
    profile: {
      id: student.databaseId,
      studentId: student.studentId,
      userId: student.userId,
      firstName: student.name.split(" ")[0],
      lastName: student.name.split(" ").slice(1).join(" "),
      email: student.email,
      status: "approved",
      academicYear: student.profileAcademicYear,
      semester: student.profileSemester,
      program: "Diploma in Hospitality Services and Technology",
      yearLevel:
        student.apiYearLevel !== undefined
          ? student.apiYearLevel
          : (student.profileYearLevel ?? student.yearLevel),
      studentYearLevel: apiYearLevel,
      section: `${student.profileYearLevel ?? student.yearLevel} ${student.profileSemester}`,
    },
    enrollments,
    grades,
  };
}

const metadata = {
  years: [
    { id: currentPeriod.academicYearId, code: "2025-2026", name: "2025-2026", status: "active" },
    { id: "ay-demo-2024-2025", code: "2024-2025", name: "2024-2025", status: "active" },
  ],
  semesters: [
    {
      id: currentPeriod.semesterId,
      code: "1st Semester",
      name: "First Semester",
      sequence: 1,
      academicYearId: currentPeriod.academicYearId,
      status: "active",
    },
    {
      id: "semester-2025-2026-2",
      code: "2nd Semester",
      name: "Second Semester",
      sequence: 2,
      academicYearId: currentPeriod.academicYearId,
      status: "active",
    },
    {
      id: "semester-demo-2024-2025-1",
      code: "1st Semester",
      name: "First Semester",
      sequence: 1,
      academicYearId: "ay-demo-2024-2025",
      status: "active",
    },
  ],
  programs: [],
  currentContext: {
    academicYearId: currentPeriod.academicYearId,
    academicYear: currentPeriod.academicYearCode,
    semesterId: currentPeriod.semesterId,
    semester: currentPeriod.semesterName,
  },
};

async function setUpMockStudentApi(page: Page, student: StudentFixture) {
  const payload = makePayload(student);
  if (student.studentId === "STD2026-0159") {
    const completed = payload.enrollments.find((entry) => entry.status === "completed");
    const grade = payload.grades.find(
      (entry) => entry.subjectOfferingId === completed?.subjectOfferingId,
    );
    if (completed && grade) {
      const duplicateOfferingId = `duplicate-${completed.subjectOfferingId}`;
      payload.enrollments.push({
        ...completed,
        id: duplicateOfferingId,
        subjectOfferingId: duplicateOfferingId,
      });
      payload.grades.push({
        ...grade,
        id: `grade-${duplicateOfferingId}`,
        subjectOfferingId: duplicateOfferingId,
      });
      const futureOfferingId = `future-${completed.subjectOfferingId}`;
      payload.enrollments.push({
        ...completed,
        id: futureOfferingId,
        subjectOfferingId: futureOfferingId,
        academicYearId: "ay-2028-2029",
        academicYearCode: "2028-2029",
        semesterId: "semester-2028-2029-2",
        semesterName: "Second Semester",
        subjectCode: "ARCHIVED-2028-2029",
        subjectTitle: "Archived academic record",
      });
      payload.grades.push({
        ...grade,
        id: `grade-${futureOfferingId}`,
        subjectOfferingId: futureOfferingId,
        grade: 10,
      });
    }
  }
  const corRequests: string[] = [];

  await page.addInitScript(
    ({ id, userId, studentId, name, email }) => {
      window.localStorage.setItem(
        "piat-auth-user",
        JSON.stringify({
          id,
          userId,
          studentId,
          name,
          email,
          role: "student",
          token: "isolated-student-test-token",
        }),
      );
    },
    {
      id: student.userId,
      userId: student.userId,
      studentId: student.studentId,
      name: student.name,
      email: student.email,
    },
  );

  await page.route("https://fonts.googleapis.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    if (path === "/api/meta/academic-structure") return json(metadata);
    if (path === `/api/academic-history/${student.studentId}`) {
      const activeYearIds = new Set(metadata.years.map((year) => year.id));
      const activeSemesterIds = new Set(metadata.semesters.map((semester) => semester.id));
      return json({
        student: { studentId: student.studentId, name: student.name },
        enrollments: payload.enrollments
          .filter(
            (entry) =>
              entry.status !== "dropped" &&
              activeYearIds.has(entry.academicYearId) &&
              activeSemesterIds.has(entry.semesterId),
          )
          .map((entry) => {
            const grade = payload.grades.find(
              (candidate) => candidate.subjectOfferingId === entry.subjectOfferingId,
            );
            return {
              ...entry,
              academicYear: entry.academicYearCode,
              semester: entry.semesterName,
              grade: grade?.grade ?? null,
              gradeStatus: grade?.status ?? null,
              gradePeriod: grade?.period ?? null,
              remarks: grade?.remarks ?? null,
              provenanceMarker: grade?.syntheticMarker ?? null,
            };
          }),
      });
    }
    if (path === "/api/students/eligible-for-reenrollment") {
      return json({ error: "Forbidden" }, 403);
    }
    if (path === `/api/students/${student.studentId}`) return json(payload.profile);
    if (path === "/api/enrollments") {
      const requestedStatus = url.searchParams.get("status");
      const rows = requestedStatus
        ? payload.enrollments.filter((entry) => entry.status === requestedStatus)
        : payload.enrollments;
      return json({ data: rows, total: rows.length, page: 1, limit: 100, totalPages: 1 });
    }
    if (path === "/api/grades") {
      return json({
        data: payload.grades,
        total: payload.grades.length,
        page: 1,
        limit: 100,
        totalPages: 1,
      });
    }
    if (path === "/api/announcements" || path === "/api/notifications") return json([]);
    if (path.startsWith(`/api/cor/${student.studentId}`)) {
      corRequests.push(url.search);
      const academicYearId = url.searchParams.get("academicYearId");
      const semesterId = url.searchParams.get("semesterId");
      const subjects = payload.enrollments.filter(
        (entry) =>
          entry.status !== "dropped" &&
          entry.academicYearId === academicYearId &&
          entry.semesterId === semesterId,
      );
      if (subjects.length === 0) {
        return json({ error: "No active enrollment record found for this student" }, 404);
      }
      const context = subjects[0];
      return json({
        student: {
          studentId: student.studentId,
          name: student.name,
        },
        academicContext: {
          academicYear: context.academicYearCode,
          semester: context.semesterName,
          yearLevel: context.yearLevel,
          program: context.programName,
          section: context.sectionName,
        },
        subjects: subjects.map((entry) => ({
          enrollmentId: entry.id,
          subjectCode: entry.subjectCode,
          subjectTitle: entry.subjectTitle,
          units: entry.units,
          schedule: null,
          room: null,
          sectionName: entry.sectionName,
          facultyName: null,
        })),
        totalUnits: subjects.reduce((total, entry) => total + entry.units, 0),
      });
    }
    return json({ error: `Unexpected API request: ${path}` }, 404);
  });

  return { payload, corRequests };
}

for (const student of students) {
  test(`student dashboard uses configured-period records for ${student.studentId}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const { payload } = await setUpMockStudentApi(page, student);
    await page.goto("/dashboard/student/", { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: "Student Dashboard" })).toBeVisible({
      timeout: 90_000,
    });
    await expect(
      page.getByText("Academic year 2025-2026, First Semester", { exact: true }),
    ).toBeVisible();
    const currentYearLevel = page
      .getByText("Current Year Level", { exact: true })
      .first()
      .locator("xpath=..");
    await expect(
      currentYearLevel.getByText(student.dashboardYearLevel ?? student.yearLevel, { exact: true }),
    ).toBeVisible();

    const enrolledCard = page
      .getByText("Total Enrolled Subjects", { exact: true })
      .locator("xpath=../..");
    await expect(enrolledCard.getByText("0", { exact: true })).toBeVisible();
    await expect(enrolledCard.getByText("0 total units", { exact: true })).toBeVisible();

    const completedCard = page
      .getByText("Total Completed Subjects", { exact: true })
      .locator("xpath=../..");
    await expect(
      completedCard.getByText(String(student.completedSubjects), { exact: true }),
    ).toBeVisible();

    const earnedUnits = page.getByText("Total Units Earned", { exact: true }).locator("xpath=..");
    await expect(
      earnedUnits.getByText(String(student.completedUnits), { exact: true }),
    ).toBeVisible();

    const gwa = page.getByText("Overall GWA", { exact: true }).first().locator("xpath=..");
    await expect(gwa.getByText(student.gwa.toFixed(2), { exact: true })).toBeVisible();
    if (student.studentId === "STD2026-0159") {
      await expect(
        page.getByRole("alert").getByText(/1 enrollment record is marked completed after/),
      ).toBeVisible();
    }
    await expect(
      page.getByText("Academic Status", { exact: true }).locator("xpath=.."),
    ).toContainText("Not assessed");
    await expect(
      page.getByText("Attendance Rate", { exact: true }).locator("xpath=.."),
    ).toContainText("No records");
    await expect(
      page
        .getByRole("heading", { name: "My Subject Offerings" })
        .locator("xpath=../..")
        .getByText("No subject offerings have been assigned to your enrollment yet."),
    ).toBeVisible();

    const currentTermCompleted = payload.enrollments.filter(
      (entry) =>
        entry.status === "completed" &&
        entry.academicYearId === currentPeriod.academicYearId &&
        entry.semesterId === currentPeriod.semesterId,
    );
    expect(currentTermCompleted.reduce((sum, entry) => sum + entry.units, 0)).toBe(
      student.completedUnitsInCurrentTerm,
    );

    await page.reload();
    await expect(page.getByRole("heading", { name: "Student Dashboard" })).toBeVisible();
    await expect(enrolledCard.getByText("0", { exact: true })).toBeVisible();
    await expect(
      completedCard.getByText(String(student.completedSubjects), { exact: true }),
    ).toBeVisible();
    await expect(gwa.getByText(student.gwa.toFixed(2), { exact: true })).toBeVisible();
  });

  test(`student COR uses eligible enrollment periods for ${student.studentId}`, async ({
    page,
  }, testInfo) => {
    const { corRequests, payload } = await setUpMockStudentApi(page, student);
    await page.goto("/dashboard/student/cor", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Certificate of Registration" })).toBeVisible({
      timeout: 90_000,
    });

    const selectedPeriod = periods[student.corPeriod];
    const expectedCode =
      student.corPeriod === "current"
        ? `SUB-${student.studentId.slice(-4)}-0`
        : (student.activeEnrollments.find((entry) => entry.period === student.corPeriod)?.code ??
          "");
    await expect(page.getByRole("button", { name: "Print Selected COR" })).toBeVisible();
    await expect(page.getByText(expectedCode, { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Year Level:", { exact: true }).locator("xpath=..")).toContainText(
      student.corYearLevel,
    );
    expect(corRequests).toEqual([
      `?academicYearId=${selectedPeriod.academicYearId}&semesterId=${selectedPeriod.semesterId}`,
    ]);

    await page.getByLabel("Academic Year").selectOption(periods.demo.academicYearId);
    const historicalCode =
      student.completedSubjects > student.completedSubjectsInCurrentTerm
        ? `SUB-${student.studentId.slice(-4)}-${student.completedSubjectsInCurrentTerm}`
        : (student.activeEnrollments.find((entry) => entry.period === "demo")?.code ?? "");
    await expect(page.getByText(historicalCode, { exact: true }).first()).toBeVisible();
    expect(corRequests.at(-1)).toBe(
      `?academicYearId=${periods.demo.academicYearId}&semesterId=${periods.demo.semesterId}`,
    );

    const semesterSelect = page.getByLabel("Semester");
    await page.getByLabel("Academic Year").selectOption(periods.current.academicYearId);
    await semesterSelect.selectOption(periods.current.semesterId);
    const currentPeriodCode = payload.enrollments.find(
      (entry) =>
        entry.academicYearId === periods.current.academicYearId &&
        entry.semesterId === periods.current.semesterId &&
        entry.status !== "dropped",
    )?.subjectCode;
    if (currentPeriodCode) {
      await expect(page.getByText(currentPeriodCode, { exact: true }).first()).toBeVisible();
    } else {
      await expect(page.getByText(/No active enrollment record found/)).toBeVisible();
    }

    await semesterSelect.selectOption(periods.next.semesterId);
    const nextPeriodCode = payload.enrollments.find(
      (entry) =>
        entry.academicYearId === periods.next.academicYearId &&
        entry.semesterId === periods.next.semesterId &&
        entry.status !== "dropped",
    )?.subjectCode;
    if (nextPeriodCode) {
      await expect(page.getByText(nextPeriodCode, { exact: true }).first()).toBeVisible();
    } else {
      await expect(page.getByText(/No active enrollment record found/)).toBeVisible();
    }

    await page.getByLabel("Academic Year").selectOption(periods.demo.academicYearId);
    await expect(page.getByText(historicalCode, { exact: true }).first()).toBeVisible();
    const previousButton = page.getByRole("button", { name: "Previous" });
    const nextButton = page.getByRole("button", { name: "Next" });
    await expect(previousButton).toBeDisabled();
    await expect(nextButton).toBeEnabled();
    await nextButton.click();
    const nextPeriod = nextPeriodCode ? periods.next : periods.current;
    await expect(
      page.getByText("Academic Year:", { exact: true }).locator("xpath=.."),
    ).toContainText(nextPeriod.academicYearCode);
    await expect(page.getByText("Semester:", { exact: true }).locator("xpath=..")).toContainText(
      nextPeriod.semesterName,
    );
    await expect(previousButton).toBeEnabled();
    await previousButton.click();
    await expect(page.getByText(historicalCode, { exact: true }).first()).toBeVisible();

    await page.emulateMedia({ media: "print" });
    await expect(page.locator(".cor-document")).toBeVisible();
    await expect(page.locator(".academic-history-document")).toBeHidden();
    const currentCorPdf = await page.pdf({
      path: testInfo.outputPath("current-cor.pdf"),
      format: "A4",
      printBackground: true,
    });
    expect(Buffer.from(currentCorPdf).subarray(0, 4).toString("ascii")).toBe("%PDF");
    await page.emulateMedia({ media: "screen" });
    await page.locator('input[name="print-mode"]').nth(1).check();
    const historyDocument = page.locator(".academic-history-document");
    await expect(
      historyDocument.getByRole("columnheader", { name: "Instructor" }).first(),
    ).toBeVisible();
    await expect(
      historyDocument.getByRole("columnheader", { name: "Section" }).first(),
    ).toBeVisible();
    await expect(
      historyDocument.getByText("Historical record - not a current Certificate of Registration."),
    ).toBeVisible();
    await expect(historyDocument.getByText("ARCHIVED-2028-2029", { exact: true })).toHaveCount(0);
    await expect(historyDocument.getByText(/2028-2029/)).toHaveCount(0);
    const provenanceRemark = historyDocument.getByRole("cell", { name: /Completed mock record/ });
    await expect(provenanceRemark.first()).toContainText("Completed mock record");
    await expect(provenanceRemark.first()).toContainText("Provenance: [SYNTHETIC-DEMO:E2E]");
    await page.emulateMedia({ media: "print" });
    await expect(historyDocument).toBeVisible();
    await expect(page.locator(".cor-document")).toBeHidden();
    await expect(page.locator("nav").first()).toBeHidden();
    const academicHistoryPdf = await page.pdf({
      path: testInfo.outputPath("academic-history.pdf"),
      format: "A4",
      printBackground: true,
    });
    expect(Buffer.from(academicHistoryPdf).subarray(0, 4).toString("ascii")).toBe("%PDF");
  });
}
