import { all, run } from "../db.js";

export const MOCK_OFFERING_SCHEDULE_TEMPLATES = [
  { days: "MWF", start: "07:30", end: "09:00", roomOffset: 1 },
  { days: "TTH", start: "07:30", end: "09:00", roomOffset: 2 },
  { days: "MWF", start: "09:00", end: "10:30", roomOffset: 3 },
  { days: "TTH", start: "09:00", end: "10:30", roomOffset: 4 },
  { days: "MWF", start: "10:30", end: "12:00", roomOffset: 5 },
  { days: "TTH", start: "10:30", end: "12:00", roomOffset: 6 },
  { days: "MWF", start: "13:00", end: "14:30", roomOffset: 7 },
  { days: "TTH", start: "13:00", end: "14:30", roomOffset: 8 },
  { days: "MW", start: "14:30", end: "16:00", roomOffset: 9 },
  { days: "TF", start: "14:30", end: "16:00", roomOffset: 10 },
  { days: "MW", start: "07:30", end: "09:00", roomOffset: 11 },
  { days: "TF", start: "09:00", end: "10:30", roomOffset: 12 },
];

function clockMinutes(value) {
  const [hour, minute] = String(value).split(":").map(Number);
  return hour * 60 + minute;
}

function parseSchedule(schedule) {
  const match = String(schedule || "").match(/^([A-Z]+)\s+(\d{2}:\d{2})-(\d{2}:\d{2})$/);
  if (!match) return null;
  return {
    days: match[1],
    start: clockMinutes(match[2]),
    end: clockMinutes(match[3]),
  };
}

export function scheduleDaysOverlap(left, right) {
  const leftDays = String(left)
    .split("")
    .filter((value) => value);
  if (left === "TTH") return String(right).includes("T") || String(right).includes("H");
  if (right === "TTH") return left.includes("T") || left.includes("H");
  const leftSet = new Set(
    left === "MWF"
      ? ["M", "W", "F"]
      : left === "MW"
        ? ["M", "W"]
        : left === "TF"
          ? ["T", "F"]
          : [...leftDays],
  );
  const rightSet = new Set(
    right === "MWF"
      ? ["M", "W", "F"]
      : right === "MW"
        ? ["M", "W"]
        : right === "TF"
          ? ["T", "F"]
          : right === "TTH"
            ? ["T", "TH"]
            : [...String(right)],
  );
  return [...leftSet].some((day) => rightSet.has(day));
}

function parsedTemplate(template) {
  return {
    days: template.days,
    start: clockMinutes(template.start),
    end: clockMinutes(template.end),
  };
}

export function schedulesConflict(leftSchedule, rightSchedule) {
  const left = parseSchedule(leftSchedule);
  const right = parseSchedule(rightSchedule);
  if (!left || !right) return false;
  return (
    scheduleDaysOverlap(left.days, right.days) &&
    Math.max(left.start, right.start) < Math.min(left.end, right.end)
  );
}

function stableIndex(value) {
  let hash = 0;
  for (const character of String(value)) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return hash;
}

export async function assignVariedMockSchedules(db) {
  const offerings = await all(
    db,
    `SELECT so.id, so.schedule, so.room, so.academicYearId, so.semesterId,
            so.sectionId, sub.code AS subjectCode, sub.units
     FROM subjectOfferings so
     JOIN sections sec ON sec.id = so.sectionId
     JOIN subjects sub ON sub.id = so.subjectId
     WHERE sec.code LIKE 'MOCK-%'
     ORDER BY so.academicYearId, so.semesterId, so.sectionId, sub.code, so.id`,
  );

  const enrollmentRows = await all(
    db,
    `SELECT e.subjectOfferingId, e.studentId
     FROM enrollments e
     JOIN subjectOfferings so ON so.id = e.subjectOfferingId
     JOIN sections sec ON sec.id = so.sectionId
     WHERE e.status = 'enrolled' AND sec.code LIKE 'MOCK-%'`,
  );
  const studentsByOffering = new Map();
  for (const row of enrollmentRows) {
    if (!studentsByOffering.has(row.subjectOfferingId)) {
      studentsByOffering.set(row.subjectOfferingId, new Set());
    }
    studentsByOffering.get(row.subjectOfferingId).add(row.studentId);
  }

  let updated = 0;
  const assigned = [];
  for (let index = 0; index < offerings.length; index += 1) {
    const offering = offerings[index];
    const offeringStudents = studentsByOffering.get(offering.id) || new Set();
    const hashOffset = stableIndex(offering.subjectCode) % MOCK_OFFERING_SCHEDULE_TEMPLATES.length;
    let selected = null;

    for (let offset = 0; offset < MOCK_OFFERING_SCHEDULE_TEMPLATES.length; offset += 1) {
      const template =
        MOCK_OFFERING_SCHEDULE_TEMPLATES[
          (hashOffset + offset) % MOCK_OFFERING_SCHEDULE_TEMPLATES.length
        ];
      const candidate = `${template.days} ${template.start}-${template.end}`;
      const conflicts = assigned.some(
        (other) =>
          (other.sectionId === offering.sectionId ||
            [...offeringStudents].some((studentId) => other.studentIds.has(studentId))) &&
          schedulesConflict(candidate, other.schedule),
      );
      if (!conflicts) {
        selected = template;
        break;
      }
    }

    if (!selected) {
      throw new Error(
        `Unable to assign a non-conflicting synthetic schedule to ${offering.subjectCode}`,
      );
    }

    const schedule = `${selected.days} ${selected.start}-${selected.end}`;
    const room = `MOCK-RM-${String(100 + selected.roomOffset).padStart(3, "0")}`;
    if (offering.schedule !== schedule || offering.room !== room) {
      await run(db, "UPDATE subjectOfferings SET schedule = ?, room = ? WHERE id = ?", [
        schedule,
        room,
        offering.id,
      ]);
      updated += 1;
    }
    assigned.push({
      schedule,
      sectionId: offering.sectionId,
      studentIds: offeringStudents,
    });
  }

  return {
    inspected: offerings.length,
    updated,
  };
}
