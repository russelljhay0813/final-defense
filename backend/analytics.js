import { all as executeQuery } from "./db.js";

const PASSING_THRESHOLD = 75;
const VALID_GRADE_STATUSES = new Set(["finalized"]);
const GRADE_PERIODS = ["prelim", "midterm", "final"];
const GRADE_WEIGHTS = { activity: 0.3, quiz: 0.3, exam: 0.4 };

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function periodGrade(grades, period) {
  const overall = grades.find((grade) => grade.period === period && grade.type === "overall");
  if (overall) return overall.grade;

  const components = grades.filter((grade) => grade.period === period);
  let weightedTotal = 0;
  let includedWeight = 0;
  for (const [type, weight] of Object.entries(GRADE_WEIGHTS)) {
    const values = components.filter((grade) => grade.type === type).map((grade) => grade.grade);
    const componentAverage = average(values);
    if (componentAverage !== null) {
      weightedTotal += componentAverage * weight;
      includedWeight += weight;
    }
  }
  return includedWeight ? Math.round((weightedTotal / includedWeight) * 100) / 100 : null;
}

function overallGrade(grades) {
  const overall = grades.find((grade) => grade.period === "overall");
  if (overall) return overall.grade;

  const periodValues = GRADE_PERIODS.map((period, index) => {
    const value = periodGrade(grades, period);
    return value === null ? null : [value, [0.3, 0.3, 0.4][index]];
  }).filter(Boolean);
  const weight = periodValues.reduce((sum, [, value]) => sum + value, 0);
  if (!weight) return null;
  return (
    Math.round(
      (periodValues.reduce((sum, [value, partWeight]) => sum + value * partWeight, 0) / weight) *
        100,
    ) / 100
  );
}

function groupBy(rows) {
  return rows.map((row) => ({ label: row.label ?? "Unassigned", count: Number(row.count || 0) }));
}

function monthFor(timestamp) {
  if (timestamp == null || timestamp === "") return null;
  const numericTimestamp = Number(timestamp);
  if (!Number.isFinite(numericTimestamp) || numericTimestamp <= 0) return null;
  const date = new Date(numericTimestamp);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 7);
}

function validDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function weekFor(dateValue) {
  const date = new Date(`${dateValue}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day);
  return date.toISOString().slice(0, 10);
}

function aggregateBy(rows, keyOf) {
  const counts = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (key !== null) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([label, count]) => ({
      label,
      count,
    }));
}

export class AnalyticsFilterError extends Error {}

function createQueryLimiter(limit) {
  let active = 0;
  const waiting = [];
  return (db, sql, params = []) =>
    new Promise((resolve, reject) => {
      const execute = () => {
        active += 1;
        executeQuery(db, sql, params)
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            waiting.shift()?.();
          });
      };
      if (active < limit) execute();
      else waiting.push(execute);
    });
}

export async function buildAnalytics(db, query) {
  const all = createQueryLimiter(6);
  const read = (key) => {
    const value = query[key];
    if (value === undefined) return null;
    if (typeof value !== "string" || !value.trim()) {
      throw new AnalyticsFilterError(`Invalid ${key} filter.`);
    }
    return value.trim();
  };

  const selectedYearId = read("academicYearId");
  const selectedSemesterId = read("semesterId");
  const selectedProgramId = read("programId");
  const yearLevel = read("yearLevel");
  const sectionId = read("sectionId");
  const startDate = read("startDate");
  const endDate = read("endDate");
  const explicitAcademicFilter = selectedYearId !== null || selectedSemesterId !== null;

  if (
    (startDate && !validDate(startDate)) ||
    (endDate && !validDate(endDate)) ||
    (startDate && endDate && startDate > endDate)
  ) {
    throw new AnalyticsFilterError(
      "Date filters must be valid dates with startDate before endDate.",
    );
  }

  const currentSettings = await all(
    db,
    "SELECT key, value FROM settings WHERE key IN ('academicYear', 'semester')",
  );
  const settings = Object.fromEntries(currentSettings.map(({ key, value }) => [key, value]));
  let currentYear;
  let currentSemester;
  if (settings.academicYear && settings.semester) {
    [currentYear] = await all(
      db,
      "SELECT id, code FROM academicYears WHERE code = ? OR name = ? LIMIT 1",
      [settings.academicYear, settings.academicYear],
    );
    if (currentYear) {
      [currentSemester] = await all(
        db,
        `SELECT id, name, sequence, academicYearId
         FROM semesters
         WHERE academicYearId = ? AND (code = ? OR name = ? OR code LIKE ?)
         ORDER BY sequence LIMIT 1`,
        [currentYear.id, settings.semester, settings.semester, `${settings.semester}%`],
      );
    }
  }

  let academicYear = null;
  let semester = null;
  if (!explicitAcademicFilter && currentYear && currentSemester) {
    academicYear = currentYear;
    semester = currentSemester;
  } else {
    if (selectedYearId && selectedYearId !== "all") {
      [academicYear] = await all(db, "SELECT id, code FROM academicYears WHERE id = ?", [
        selectedYearId,
      ]);
      if (!academicYear) throw new AnalyticsFilterError("Academic year not found.");
    }
    if (selectedSemesterId && selectedSemesterId !== "all") {
      [semester] = await all(
        db,
        "SELECT id, name, sequence, academicYearId FROM semesters WHERE id = ?",
        [selectedSemesterId],
      );
      if (!semester) throw new AnalyticsFilterError("Semester not found.");
      if (academicYear && semester.academicYearId !== academicYear.id) {
        throw new AnalyticsFilterError(
          "The selected semester does not belong to that academic year.",
        );
      }
      if (!academicYear && semester.academicYearId) {
        [academicYear] = await all(db, "SELECT id, code FROM academicYears WHERE id = ?", [
          semester.academicYearId,
        ]);
      }
    }
  }

  let program = null;
  if (selectedProgramId && selectedProgramId !== "all") {
    [program] = await all(db, "SELECT id, name FROM programs WHERE id = ?", [selectedProgramId]);
    if (!program) throw new AnalyticsFilterError("Program not found.");
  }
  let section = null;
  if (sectionId && sectionId !== "all") {
    [section] = await all(db, "SELECT id, name, programId, yearLevel FROM sections WHERE id = ?", [
      sectionId,
    ]);
    if (!section) throw new AnalyticsFilterError("Section not found.");
    if (program && section.programId !== program.id) {
      throw new AnalyticsFilterError("The selected section does not belong to that program.");
    }
  }

  const offeringConditions = ["o.status = 'active'"];
  const offeringParams = [];
  if (academicYear) {
    offeringConditions.push("o.academicYearId = ?");
    offeringParams.push(academicYear.id);
  }
  if (semester) {
    offeringConditions.push("o.semesterId = ?");
    offeringParams.push(semester.id);
  }
  if (program) {
    offeringConditions.push("sec.programId = ?");
    offeringParams.push(program.id);
  }
  if (yearLevel && yearLevel !== "all") {
    offeringConditions.push("sec.yearLevel = ?");
    offeringParams.push(yearLevel);
  }
  if (section) {
    offeringConditions.push("o.sectionId = ?");
    offeringParams.push(section.id);
  }
  const offeringWhere = offeringConditions.join(" AND ");
  const enrollmentConditions = [
    "e.status IN ('enrolled', 'completed')",
    ...offeringConditions
      .filter((condition) => condition !== "o.status = 'active'")
      .map((condition) => condition.replace(/\bo\./g, "o.")),
  ];
  const enrollmentWhere = enrollmentConditions.join(" AND ");
  const enrollmentParams = [...offeringParams];
  const enrollmentTrendConditions = [
    "e.status IN ('enrolled', 'completed')",
    "o.status = 'active'",
  ];
  const enrollmentTrendParams = [];
  if (academicYear) {
    enrollmentTrendConditions.push("o.academicYearId = ?");
    enrollmentTrendParams.push(academicYear.id);
  }
  if (semester) {
    enrollmentTrendConditions.push("o.semesterId = ?");
    enrollmentTrendParams.push(semester.id);
  }
  if (program) {
    enrollmentTrendConditions.push("sec.programId = ?");
    enrollmentTrendParams.push(program.id);
  }
  if (yearLevel && yearLevel !== "all") {
    enrollmentTrendConditions.push("sec.yearLevel = ?");
    enrollmentTrendParams.push(yearLevel);
  }
  const enrollmentTrendWhere = enrollmentTrendConditions.join(" AND ");
  const gradePopulationWhere = `e.status IN ('enrolled', 'completed') AND ${offeringConditions.join(" AND ")}`;
  const applicationConditions = [];
  const applicationParams = [];
  if (academicYear) {
    applicationConditions.push("application.academicYearId = ?");
    applicationParams.push(academicYear.id);
  }
  if (semester) {
    applicationConditions.push("application.semesterId = ?");
    applicationParams.push(semester.id);
  }
  if (program) {
    applicationConditions.push("application.programId = ?");
    applicationParams.push(program.id);
  }
  if (yearLevel && yearLevel !== "all") {
    applicationConditions.push("application.yearLevel = ?");
    applicationParams.push(yearLevel);
  }
  if (startDate) {
    applicationConditions.push("application.submittedAt >= ?");
    applicationParams.push(new Date(`${startDate}T00:00:00Z`).getTime());
  }
  if (endDate) {
    applicationConditions.push("application.submittedAt < ?");
    applicationParams.push(new Date(`${endDate}T00:00:00Z`).getTime() + 86400000);
  }
  const applicationWhere = applicationConditions.length
    ? `WHERE ${applicationConditions.join(" AND ")}`
    : "";
  const attendanceConditions = [...offeringConditions];
  const attendanceParams = [...offeringParams];
  if (startDate) {
    attendanceConditions.push("a.date >= ?");
    attendanceParams.push(startDate);
  }
  if (endDate) {
    attendanceConditions.push("a.date <= ?");
    attendanceParams.push(endDate);
  }
  const attendanceWhere = attendanceConditions.join(" AND ");

  const [
    filterOptions,
    statusCounts,
    enrollmentTotals,
    enrollmentByProgram,
    enrollmentByYear,
    enrollmentBySection,
    enrollmentByPeriod,
    enrollmentByAcademicYear,
    annualComparisonRows,
    enrollmentTypes,
    offeringStats,
    offeringRows,
    gradeRows,
    enrollmentGradePopulation,
    attendanceRows,
    facultyRows,
    unassignedOfferings,
    applicationRows,
    applicationTrends,
    evaluationAverage,
  ] = await Promise.all([
    Promise.all([
      all(
        db,
        "SELECT id, code AS name FROM academicYears WHERE status = 'active' ORDER BY code DESC",
      ),
      academicYear
        ? all(
            db,
            "SELECT id, name, sequence FROM semesters WHERE academicYearId = ? ORDER BY sequence",
            [academicYear.id],
          )
        : all(db, "SELECT id, name, sequence, academicYearId FROM semesters ORDER BY sequence"),
      all(db, "SELECT id, name FROM programs WHERE status = 'active' ORDER BY name"),
      all(
        db,
        "SELECT DISTINCT yearLevel AS name FROM sections WHERE yearLevel IS NOT NULL ORDER BY yearLevel",
      ),
      all(
        db,
        `SELECT id, name, programId, yearLevel FROM sections
         WHERE status = 'active'
         ${program ? "AND programId = ?" : ""}
         ${yearLevel && yearLevel !== "all" ? "AND yearLevel = ?" : ""}
         ORDER BY name`,
        [
          ...(program ? [program.id] : []),
          ...(yearLevel && yearLevel !== "all" ? [yearLevel] : []),
        ],
      ),
    ]),
    all(
      db,
      `SELECT
         COUNT(DISTINCT s.id) AS total,
         COUNT(DISTINCT CASE WHEN s.status IN ('active', 'approved') AND u.status = 'active' THEN s.id END) AS active,
         COUNT(DISTINCT CASE WHEN s.status = 'pending' AND u.status = 'active' THEN s.id END) AS pending,
         COUNT(DISTINCT CASE
           WHEN u.status = 'inactive' OR s.status = 'inactive' THEN s.id
         END) AS inactive,
         COUNT(DISTINCT CASE
           WHEN s.status IS NULL
             OR NOT (s.status IN ('active', 'approved') AND u.status = 'active')
             AND NOT (s.status = 'pending' AND u.status = 'active')
             AND NOT (u.status = 'inactive' OR s.status = 'inactive')
           THEN s.id
         END) AS other
       FROM students s
       JOIN users u ON u.id = s.userId AND u.role = 'student'`,
    ),
    all(
      db,
      `SELECT COUNT(DISTINCT e.studentId) AS students, COUNT(DISTINCT e.id) AS records
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE ${enrollmentWhere}`,
      enrollmentParams,
    ),
    all(
      db,
      `WITH ranked_enrollment AS (
         SELECT e.studentId, sec.programId, sec.yearLevel,
                ROW_NUMBER() OVER (
                  PARTITION BY ay.code, e.studentId
                  ORDER BY sem.sequence DESC, e.enrolledAt DESC, e.id DESC
                ) AS rankNumber
         FROM enrollments e
         JOIN subjectOfferings o ON o.id = e.subjectOfferingId
         JOIN academicYears ay ON ay.id = o.academicYearId
         JOIN semesters sem ON sem.id = o.semesterId
         JOIN sections sec ON sec.id = o.sectionId
         WHERE ${enrollmentWhere}
       ),
       canonical_enrollment AS (
         SELECT studentId, programId, yearLevel
         FROM ranked_enrollment
         WHERE rankNumber = 1
       )
       SELECT p.name AS label, COUNT(DISTINCT canonical.studentId) AS count
       FROM programs p
       LEFT JOIN canonical_enrollment canonical ON canonical.programId = p.id
       WHERE p.status = 'active' ${program ? "AND p.id = ?" : ""}
       GROUP BY p.id, p.name
       ORDER BY p.name`,
      [...enrollmentParams, ...(program ? [program.id] : [])],
    ),
    all(
      db,
      `WITH ranked_enrollment AS (
         SELECT e.studentId, sec.yearLevel,
                ROW_NUMBER() OVER (
                  PARTITION BY ay.code, e.studentId
                  ORDER BY sem.sequence DESC, e.enrolledAt DESC, e.id DESC
                ) AS rankNumber
         FROM enrollments e
         JOIN subjectOfferings o ON o.id = e.subjectOfferingId
         JOIN academicYears ay ON ay.id = o.academicYearId
         JOIN semesters sem ON sem.id = o.semesterId
         JOIN sections sec ON sec.id = o.sectionId
         WHERE ${enrollmentWhere}
       ),
       canonical_enrollment AS (
         SELECT studentId, yearLevel
         FROM ranked_enrollment
         WHERE rankNumber = 1
       )
       SELECT COALESCE(canonical.yearLevel, 'Unassigned') AS label,
              COUNT(DISTINCT canonical.studentId) AS count
       FROM canonical_enrollment canonical
       GROUP BY canonical.yearLevel
       ORDER BY label`,
      enrollmentParams,
    ),
    all(
      db,
      `SELECT sec.name AS label, COUNT(DISTINCT e.studentId) AS count
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE ${enrollmentWhere}
       GROUP BY sec.id, sec.name ORDER BY sec.name`,
      enrollmentParams,
    ),
    all(
      db,
      `SELECT ay.code || ' / ' || sem.name AS label, COUNT(DISTINCT e.studentId) AS count
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       JOIN academicYears ay ON ay.id = o.academicYearId
       JOIN semesters sem ON sem.id = o.semesterId
       WHERE ${enrollmentWhere}
       GROUP BY ay.code, sem.name ORDER BY ay.code, sem.name`,
      enrollmentParams,
    ),
    all(
      db,
      `SELECT ay.code AS label, COUNT(DISTINCT e.studentId) AS count
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       JOIN academicYears ay ON ay.id = o.academicYearId
       WHERE ${enrollmentTrendWhere}
       GROUP BY ay.code ORDER BY ay.code`,
      enrollmentTrendParams,
    ),
    all(
      db,
      `SELECT ay.code AS label,
              COUNT(DISTINCT e.studentId) AS distinctStudents,
              COUNT(DISTINCT e.id) AS subjectEnrollmentRecords
       FROM academicYears ay
       LEFT JOIN (
         SELECT o.id, o.academicYearId
         FROM subjectOfferings o
         JOIN sections sec ON sec.id = o.sectionId
         WHERE 1 = 1
           ${program ? "AND sec.programId = ?" : ""}
           ${yearLevel && yearLevel !== "all" ? "AND sec.yearLevel = ?" : ""}
       ) annualOffering ON annualOffering.academicYearId = ay.id
       LEFT JOIN enrollments e
         ON e.subjectOfferingId = annualOffering.id
         AND e.status IN ('enrolled', 'completed')
       WHERE ay.status = 'active'
       GROUP BY ay.id, ay.code
       ORDER BY ay.code`,
      [...(program ? [program.id] : []), ...(yearLevel && yearLevel !== "all" ? [yearLevel] : [])],
    ),
    academicYear && semester
      ? all(
          db,
          `WITH term_students AS (
             SELECT DISTINCT e.studentId
             FROM enrollments e
             JOIN subjectOfferings o ON o.id = e.subjectOfferingId
             JOIN sections sec ON sec.id = o.sectionId
             WHERE ${enrollmentWhere}
           ),
           first_term AS (
             SELECT e.studentId, MIN(ay.code || ':' || sem.sequence) AS firstKey
             FROM enrollments e
             JOIN subjectOfferings o ON o.id = e.subjectOfferingId
             JOIN academicYears ay ON ay.id = o.academicYearId
             JOIN semesters sem ON sem.id = o.semesterId
             WHERE e.status IN ('enrolled', 'completed')
             GROUP BY e.studentId
           )
           SELECT
             COUNT(DISTINCT CASE WHEN first_term.firstKey = ? THEN term_students.studentId END) AS newStudents,
             COUNT(DISTINCT CASE WHEN first_term.firstKey != ? THEN term_students.studentId END) AS returningStudents
           FROM term_students
           JOIN first_term ON first_term.studentId = term_students.studentId`,
          [
            ...enrollmentParams,
            `${academicYear.code}:${semester.sequence}`,
            `${academicYear.code}:${semester.sequence}`,
          ],
        )
      : Promise.resolve([]),
    all(
      db,
      `SELECT
         COUNT(DISTINCT o.id) AS total,
         COUNT(DISTINCT CASE
           WHEN o.capacity > 0 AND COALESCE(occupancy.studentCount, 0) >= o.capacity THEN o.id
         END) AS full,
         COUNT(DISTINCT CASE WHEN COALESCE(occupancy.studentCount, 0) < o.capacity THEN o.id END) AS available,
         COUNT(DISTINCT CASE WHEN o.capacity IS NULL OR o.capacity <= 0 THEN o.id END) AS unknownCapacity
       FROM subjectOfferings o
       JOIN sections sec ON sec.id = o.sectionId
       LEFT JOIN (
         SELECT subjectOfferingId, COUNT(DISTINCT studentId) AS studentCount
         FROM enrollments
         WHERE status = 'enrolled'
         GROUP BY subjectOfferingId
       ) occupancy ON occupancy.subjectOfferingId = o.id
       WHERE ${offeringWhere}`,
      offeringParams,
    ),
    all(
      db,
      `SELECT o.id, o.capacity, COALESCE(occupancy.studentCount, 0) AS studentCount
       FROM subjectOfferings o
       JOIN sections sec ON sec.id = o.sectionId
       LEFT JOIN (
         SELECT subjectOfferingId, COUNT(DISTINCT studentId) AS studentCount
         FROM enrollments WHERE status = 'enrolled'
         GROUP BY subjectOfferingId
       ) occupancy ON occupancy.subjectOfferingId = o.id
       WHERE ${offeringWhere}`,
      offeringParams,
    ),
    all(
      db,
      `      SELECT g.studentId, s.firstName, s.lastName, g.subjectOfferingId, g.period, g.type, g.grade,
             g.status,
              COALESCE(p.name, 'Unassigned') AS program
       FROM grades g
       JOIN enrollments e ON e.studentId = g.studentId
         AND e.subjectOfferingId = g.subjectOfferingId
         AND e.status IN ('enrolled', 'completed')
       JOIN subjectOfferings o ON o.id = g.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       JOIN students s ON s.id = g.studentId
       LEFT JOIN programs p ON p.id = sec.programId
       WHERE ${gradePopulationWhere}
         AND g.status = 'finalized'
       ORDER BY g.studentId, g.subjectOfferingId, g.period, g.type`,
      offeringParams,
    ),
    all(
      db,
      `SELECT DISTINCT e.studentId, e.subjectOfferingId
       FROM enrollments e
       JOIN subjectOfferings o ON o.id = e.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       WHERE ${gradePopulationWhere}`,
      offeringParams,
    ),
    all(
      db,
      `SELECT DISTINCT a.id, a.studentId, a.date, a.status,
              COALESCE(p.name, 'Unassigned') AS program,
              COALESCE(sec.yearLevel, 'Unassigned') AS yearLevel, sub.title AS subject
       FROM attendance a
       JOIN enrollments e ON e.studentId = a.studentId
         AND e.subjectOfferingId = a.subjectOfferingId
         AND e.status IN ('enrolled', 'completed')
       JOIN subjectOfferings o ON o.id = a.subjectOfferingId
       JOIN sections sec ON sec.id = o.sectionId
       JOIN subjects sub ON sub.id = o.subjectId
       LEFT JOIN programs p ON p.id = sec.programId
       WHERE ${attendanceWhere}
         AND a.status IN ('present', 'late', 'absent', 'excused')
       ORDER BY a.date`,
      attendanceParams,
    ),
    all(
      db,
      `SELECT f.id, COALESCE(f.department, 'Unassigned') AS department,
              COUNT(DISTINCT scoped.id) AS offerings,
              COALESCE(SUM(scoped.units), 0) AS units,
              f.firstName, f.lastName
       FROM faculty f
       JOIN users u ON u.id = f.userId AND u.status = 'active'
       LEFT JOIN (
         SELECT o.id, o.facultyId, sub.units
         FROM subjectOfferings o
         JOIN sections sec ON sec.id = o.sectionId
         JOIN subjects sub ON sub.id = o.subjectId
         WHERE ${offeringWhere}
       ) scoped ON scoped.facultyId = f.id
       WHERE f.status = 'active'
       GROUP BY f.id, f.department, f.firstName, f.lastName ORDER BY department`,
      offeringParams,
    ),
    all(
      db,
      `SELECT COUNT(DISTINCT o.id) AS count
       FROM subjectOfferings o
       JOIN sections sec ON sec.id = o.sectionId
       LEFT JOIN faculty f ON f.id = o.facultyId AND f.status = 'active'
       LEFT JOIN users assignedUser ON assignedUser.id = f.userId
         AND assignedUser.role = 'faculty' AND assignedUser.status = 'active'
       WHERE ${offeringWhere}
         AND (f.id IS NULL OR assignedUser.id IS NULL)`,
      offeringParams,
    ),
    all(
      db,
      `SELECT application.submittedAt, application.academicYearId, application.semesterId,
              application.programId, application.yearLevel, s.status, s.reviewedAt
       FROM studentRegistrationApplications application
       JOIN students s ON s.id = application.studentId
       ${applicationWhere}
       ORDER BY application.submittedAt`,
      applicationParams,
    ),
    all(
      db,
      `SELECT application.submittedAt, s.reviewedAt, s.status
       FROM studentRegistrationApplications application
       JOIN students s ON s.id = application.studentId
       ${applicationWhere}`,
      applicationParams,
    ),
    all(
      db,
      `SELECT AVG(answer.rating) AS average
       FROM faculty_evaluations evaluation
       JOIN evaluation_responses response ON response.evaluationId = evaluation.id
       JOIN evaluation_answers answer ON answer.responseId = response.id
       JOIN subjectOfferings evaluationOffering ON evaluationOffering.id = response.subjectOfferingId
       JOIN sections evaluationSection ON evaluationSection.id = evaluationOffering.sectionId
       WHERE evaluation.status IN ('active', 'closed')
         ${academicYear ? "AND evaluation.academicYearId = ?" : ""}
         ${semester ? "AND evaluation.semesterId = ?" : ""}
         ${program ? "AND evaluationSection.programId = ?" : ""}
         ${yearLevel && yearLevel !== "all" ? "AND evaluationSection.yearLevel = ?" : ""}
         ${section ? "AND evaluationOffering.sectionId = ?" : ""}
         AND answer.rating BETWEEN 1 AND 5`,
      [
        ...(academicYear ? [academicYear.id] : []),
        ...(semester ? [semester.id] : []),
        ...(program ? [program.id] : []),
        ...(yearLevel && yearLevel !== "all" ? [yearLevel] : []),
        ...(section ? [section.id] : []),
      ],
    ),
  ]);

  const status = statusCounts[0] || {};
  const totals = enrollmentTotals[0] || {};
  const offeringSummary = offeringStats[0] || {};
  const validGrades = gradeRows
    .map((row) => ({ ...row, grade: row.grade === null ? null : Number(row.grade) }))
    .filter(
      (row) =>
        VALID_GRADE_STATUSES.has(row.status) &&
        Number.isFinite(row.grade) &&
        row.grade >= 0 &&
        row.grade <= 100,
    );
  const gradeGroups = new Map();
  for (const row of validGrades) {
    const key = `${row.studentId}\u0000${row.subjectOfferingId}`;
    if (!gradeGroups.has(key)) {
      gradeGroups.set(key, {
        studentId: row.studentId,
        subjectOfferingId: row.subjectOfferingId,
        firstName: row.firstName,
        lastName: row.lastName,
        program: row.program,
        grades: [],
      });
    }
    gradeGroups.get(key).grades.push(row);
  }
  const gradedPairs = [...gradeGroups.values()]
    .map((group) => ({ ...group, grade: overallGrade(group.grades) }))
    .filter((group) => group.grade !== null);
  const gradedPairKeys = new Set(
    gradedPairs.map((pair) => `${pair.studentId}\u0000${pair.subjectOfferingId}`),
  );
  const ungradedEnrollmentCount = enrollmentGradePopulation.reduce(
    (count, row) =>
      count + (gradedPairKeys.has(`${row.studentId}\u0000${row.subjectOfferingId}`) ? 0 : 1),
    0,
  );
  const grades = gradedPairs.map((group) => group.grade);
  const studentsByGrade = new Map();
  for (const item of gradedPairs) {
    const previous = studentsByGrade.get(item.studentId);
    if (!previous) {
      studentsByGrade.set(item.studentId, {
        studentId: item.studentId,
        firstName: item.firstName,
        lastName: item.lastName,
        grades: [item.grade],
      });
    } else {
      previous.grades.push(item.grade);
    }
  }
  const topStudents = [...studentsByGrade.values()]
    .map((student) => ({
      name: `${student.firstName} ${student.lastName}`,
      average: Number(average(student.grades).toFixed(2)),
    }))
    .sort((left, right) => right.average - left.average)
    .slice(0, 5);
  const studentGradeAverages = [...studentsByGrade.values()].map((student) =>
    average(student.grades),
  );
  const passingRecords = grades.filter((grade) => grade >= PASSING_THRESHOLD).length;
  const failingRecords = grades.length - passingRecords;
  const passingStudents = studentGradeAverages.filter((grade) => grade >= PASSING_THRESHOLD).length;
  const failingStudents = studentGradeAverages.length - passingStudents;
  const gradeDistribution = [
    ["90–100", (value) => value >= 90],
    ["85–89", (value) => value >= 85 && value < 90],
    ["80–84", (value) => value >= 80 && value < 85],
    ["75–79", (value) => value >= 75 && value < 80],
    ["Below 75", (value) => value < 75],
  ].map(([label, matches]) => ({ label, count: grades.filter(matches).length }));
  const byProgramGrades = new Map();
  for (const item of gradedPairs) {
    const values = byProgramGrades.get(item.program) || [];
    values.push(item.grade);
    byProgramGrades.set(item.program, values);
  }
  const attendanceCounts = { present: 0, late: 0, absent: 0, excused: 0 };
  for (const row of attendanceRows) attendanceCounts[row.status] += 1;
  const countedAttendance =
    attendanceCounts.present + attendanceCounts.late + attendanceCounts.absent;
  const submittedApplications = applicationRows.length;
  const applicationStatusCounts = { pending: 0, approved: 0, rejected: 0, archived: 0, other: 0 };
  for (const row of applicationRows) {
    const value = String(row.status || "").toLowerCase();
    if (value === "active" || value === "approved") applicationStatusCounts.approved += 1;
    else if (value in applicationStatusCounts) applicationStatusCounts[value] += 1;
    else applicationStatusCounts.other += 1;
  }
  const processingDays = applicationRows
    .filter(
      ({ submittedAt, reviewedAt, status: applicationStatus }) =>
        ["active", "approved", "rejected"].includes(
          String(applicationStatus || "").toLowerCase(),
        ) &&
        Number.isFinite(Number(submittedAt)) &&
        Number(submittedAt) > 0 &&
        Number.isFinite(Number(reviewedAt)) &&
        Number(reviewedAt) > 0 &&
        Number(reviewedAt) >= Number(submittedAt),
    )
    .map(({ submittedAt, reviewedAt }) => (Number(reviewedAt) - Number(submittedAt)) / 86400000);
  const applicationTrendRows = applicationTrends
    .map((row) => ({
      submitted: monthFor(row.submittedAt),
      reviewed: ["active", "approved", "rejected"].includes(String(row.status || "").toLowerCase())
        ? monthFor(row.reviewedAt)
        : null,
      approved: ["active", "approved"].includes(String(row.status || "").toLowerCase())
        ? monthFor(row.reviewedAt)
        : null,
    }))
    .filter((row) => row.submitted);
  const firstTerm = enrollmentTypes[0] || {};
  const annualComparison = annualComparisonRows.map((row, index, rows) => {
    const previous = rows[index - 1];
    const distinctStudents = Number(row.distinctStudents || 0);
    const subjectEnrollmentRecords = Number(row.subjectEnrollmentRecords || 0);
    const previousStudents = previous ? Number(previous.distinctStudents || 0) : null;
    const previousRecords = previous ? Number(previous.subjectEnrollmentRecords || 0) : null;
    return {
      label: row.label,
      distinctStudents,
      subjectEnrollmentRecords,
      studentChange: previous ? distinctStudents - previousStudents : null,
      studentChangePercent:
        previousStudents > 0
          ? ((distinctStudents - previousStudents) / previousStudents) * 100
          : null,
      subjectEnrollmentRecordChange: previous ? subjectEnrollmentRecords - previousRecords : null,
      subjectEnrollmentRecordChangePercent:
        previousRecords > 0
          ? ((subjectEnrollmentRecords - previousRecords) / previousRecords) * 100
          : null,
    };
  });
  const filterOptionsResult = filterOptions;
  const selectedFilters = {
    academicYearId: academicYear?.id ?? "all",
    academicYear: academicYear?.code ?? "All academic years",
    semesterId: semester?.id ?? "all",
    semester: semester?.name ?? "All semesters",
    programId: program?.id ?? "all",
    program: program?.name ?? "All programs",
    yearLevel: yearLevel && yearLevel !== "all" ? yearLevel : "all",
    sectionId: section?.id ?? "all",
    section: section?.name ?? "All sections",
    startDate,
    endDate,
  };

  return {
    filters: selectedFilters,
    filterOptions: {
      academicYears: filterOptionsResult[0],
      semesters: filterOptionsResult[1],
      programs: filterOptionsResult[2],
      yearLevels: filterOptionsResult[3].map(({ name }) => name),
      sections: filterOptionsResult[4],
    },
    overview: {
      totalStudents: Number(status.total || 0),
      activeStudents: Number(status.active || 0),
      pendingStudents: Number(status.pending || 0),
      inactiveStudents: Number(status.inactive || 0),
      otherStudentStatuses: Number(status.other || 0),
      activeFaculty: facultyRows.length,
      totalEnrolledStudents: Number(totals.students || 0),
      subjectEnrollmentRecords: Number(totals.records || 0),
      activeOfferings: Number(offeringSummary.total || 0),
    },
    annualComparison: {
      scope:
        "Configured active academic-year comparison using distinct enrolled students across all semesters. Program and year-level filters apply; selected year, semester, section, and date range do not.",
      byAcademicYear: annualComparison,
    },
    students: {
      byProgram: groupBy(enrollmentByProgram),
      byYearLevel: groupBy(enrollmentByYear),
      bySection: groupBy(enrollmentBySection),
      newVsReturning:
        academicYear && semester
          ? {
              newStudents: Number(firstTerm.newStudents || 0),
              returningStudents: Number(firstTerm.returningStudents || 0),
            }
          : null,
      populationDistribution: [
        { label: "Active", count: Number(status.active || 0) },
        { label: "Pending", count: Number(status.pending || 0) },
        { label: "Inactive", count: Number(status.inactive || 0) },
        { label: "Other", count: Number(status.other || 0) },
      ],
    },
    enrollment: {
      distinctStudents: Number(totals.students || 0),
      subjectEnrollmentRecords: Number(totals.records || 0),
      byProgram: groupBy(enrollmentByProgram),
      byYearLevel: groupBy(enrollmentByYear),
      bySection: groupBy(enrollmentBySection),
      byAcademicPeriod: groupBy(enrollmentByPeriod),
      byAcademicYear: groupBy(enrollmentByAcademicYear),
      newVsReturning: studentsNewReturning(firstTerm, academicYear, semester),
      offerings: {
        total: Number(offeringSummary.total || 0),
        full: Number(offeringSummary.full || 0),
        hasCapacity: Number(offeringSummary.available || 0),
        unknownCapacity: Number(offeringSummary.unknownCapacity || 0),
        availableSeats: offeringRows.reduce(
          (sum, offering) =>
            offering.capacity != null && Number(offering.capacity) > 0
              ? sum + Math.max(0, Number(offering.capacity) - Number(offering.studentCount))
              : sum,
          0,
        ),
      },
    },
    performance: {
      classAverage: average(grades),
      byProgram: [...byProgramGrades].map(([label, values]) => ({
        label,
        average: average(values),
        gradedRecords: values.length,
      })),
      gradeDistribution,
      passingRate: grades.length ? (passingRecords / grades.length) * 100 : null,
      failingRate: grades.length ? (failingRecords / grades.length) * 100 : null,
      passingThreshold: PASSING_THRESHOLD,
      passingRecords,
      failingRecords,
      finalizedStudents: studentGradeAverages.length,
      passingStudents,
      failingStudents,
      prelimAverage: periodAverage(validGrades, "prelim"),
      midtermAverage: periodAverage(validGrades, "midterm"),
      finalAverage: periodAverage(validGrades, "final"),
      incompleteStudentCount: null,
      ungradedEnrollmentCount,
      gradedRecords: grades.length,
      topStudents,
      atRiskStudents: null,
      riskCriteriaAvailable: false,
    },
    attendance: {
      present: attendanceCounts.present,
      late: attendanceCounts.late,
      absent: attendanceCounts.absent,
      excused: attendanceCounts.excused,
      rate: countedAttendance ? (attendanceCounts.present / countedAttendance) * 100 : null,
      denominator: countedAttendance,
      denominatorDefinition: "Present + late + absent; excused records excluded.",
      byProgram: countAttendance(attendanceRows, "program"),
      byYearLevel: countAttendance(attendanceRows, "yearLevel"),
      bySubject: countAttendance(attendanceRows, "subject"),
      weeklyTrend: aggregateBy(attendanceRows, (row) => weekFor(row.date)),
      monthlyTrend: aggregateBy(attendanceRows, (row) => String(row.date).slice(0, 7)),
      frequentAbsences: null,
    },
    faculty: {
      activeFaculty: facultyRows.length,
      assignedOfferings: facultyRows.reduce(
        (sum, faculty) => sum + Number(faculty.offerings || 0),
        0,
      ),
      byDepartment: aggregateFaculty(facultyRows, "department"),
      averageWorkloadUnits: facultyRows.length
        ? facultyRows.reduce((sum, faculty) => sum + Number(faculty.units || 0), 0) /
          facultyRows.length
        : null,
      unassignedOfferings: Number(unassignedOfferings[0]?.count || 0),
      workload: facultyRows.map((faculty) => ({
        name: `${faculty.firstName} ${faculty.lastName}`,
        department: faculty.department,
        offerings: Number(faculty.offerings || 0),
        units: Number(faculty.units || 0),
      })),
      evaluationAverage:
        evaluationAverage[0]?.average == null ? null : Number(evaluationAverage[0].average),
    },
    applications: {
      total: submittedApplications,
      byStatus: applicationStatusCounts,
      statusDistribution: Object.entries(applicationStatusCounts).map(([label, count]) => ({
        label: label[0].toUpperCase() + label.slice(1),
        count,
      })),
      monthlySubmissions: aggregateBy(applicationTrendRows, (row) => row.submitted),
      monthlyDecisions: aggregateBy(
        applicationTrendRows.filter((row) => row.reviewed),
        (row) => row.reviewed,
      ),
      monthlyApprovals: aggregateBy(
        applicationTrendRows.filter((row) => row.approved),
        (row) => row.approved,
      ),
      averageProcessingDays: processingDays.length ? average(processingDays) : null,
      archivedStatusAvailable: false,
    },
  };
}

function studentsNewReturning(row, academicYear, semester) {
  return academicYear && semester
    ? {
        newStudents: Number(row.newStudents || 0),
        returningStudents: Number(row.returningStudents || 0),
      }
    : null;
}

function periodAverage(rows, period) {
  const grouped = new Map();
  for (const row of rows) {
    if (row.period !== period) continue;
    const key = `${row.studentId}\u0000${row.subjectOfferingId}`;
    const values = grouped.get(key) || [];
    values.push(row);
    grouped.set(key, values);
  }
  return average(
    [...grouped.values()].map((grades) => periodGrade(grades, period)).filter(Number.isFinite),
  );
}

function countAttendance(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const value = row[key] || "Unassigned";
    const entry = counts.get(value) || { label: value, present: 0, late: 0, absent: 0, excused: 0 };
    entry[row.status] += 1;
    counts.set(value, entry);
  }
  return [...counts.values()].sort((left, right) => left.label.localeCompare(right.label));
}

function aggregateFaculty(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const label = row[key] || "Unassigned";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([label, count]) => ({ label, count }));
}
