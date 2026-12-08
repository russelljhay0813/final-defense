export const PASSING_THRESHOLD = 75;

export const GRADE_CATEGORY_WEIGHTS = Object.freeze({
  activity: 0.3,
  quiz: 0.3,
  exam: 0.4,
});

export const PERIOD_WEIGHTS = Object.freeze({
  prelim: 0.3,
  midterm: 0.3,
  final: 0.4,
});

export const BASE_YEAR_LEVELS = Object.freeze(["1st Year", "2nd Year", "3rd Year", "4th Year"]);

export function getProgramDurationYears(programName) {
  const name = String(programName || "").trim();
  return /\bdiploma\b/i.test(name) ? 3 : null;
}

export function getValidYearLevels(programName) {
  const duration = getProgramDurationYears(programName);
  return duration === null ? [...BASE_YEAR_LEVELS] : BASE_YEAR_LEVELS.slice(0, duration);
}

export function isValidYearLevel(programName, yearLevel) {
  return getValidYearLevels(programName).includes(String(yearLevel || "").trim());
}

export function getGradeRemark(grade) {
  if (grade === null || grade === undefined || grade === "") return "Missing";
  const numericGrade = Number(grade);
  if (!Number.isFinite(numericGrade)) return "Missing";
  if (numericGrade < 0) return "Invalid";
  if (numericGrade > 100) return "Invalid";
  return numericGrade >= PASSING_THRESHOLD ? "Passed" : "Failed";
}
