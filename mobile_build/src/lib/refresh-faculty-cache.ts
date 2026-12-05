import {
  replaceFacultyAssignmentCache,
  replaceOfferingRosterCache,
  upsertServerAttendance,
  upsertStudents,
} from "./db";
import {
  fetchAttendanceHistory,
  fetchFacultyOfferings,
  fetchOfferingStudents,
  type SubjectOffering,
} from "./api";

const refreshes = new Map<string, Promise<SubjectOffering[]>>();

export async function refreshOfferingRoster(offeringId: string): Promise<number> {
  const students = await fetchOfferingStudents(offeringId);
  await upsertStudents(
    students.map((student) => ({
      id: student.id,
      studentId: student.studentId,
      firstName: student.firstName,
      lastName: student.lastName,
      program: student.program ?? null,
      yearLevel: student.yearLevel ?? null,
      semester: student.semester ?? null,
      academicYear: student.academicYear ?? null,
    })),
  );
  await replaceOfferingRosterCache(
    offeringId,
    students.map((student) => student.studentId),
  );
  return students.length;
}

export async function refreshFacultyCache(facultyId: string): Promise<SubjectOffering[]> {
  const existingRefresh = refreshes.get(facultyId);
  if (existingRefresh) return existingRefresh;

  const refresh = (async () => {
    const offerings = await fetchFacultyOfferings();
    await replaceFacultyAssignmentCache(
      facultyId,
      offerings.map((offering) => ({ ...offering, facultyId })),
    );
    for (const offering of offerings) {
      await refreshOfferingRoster(offering.id);
      await upsertServerAttendance(await fetchAttendanceHistory(offering.id));
    }
    return offerings;
  })();
  refreshes.set(facultyId, refresh);
  try {
    return await refresh;
  } finally {
    if (refreshes.get(facultyId) === refresh) refreshes.delete(facultyId);
  }
}
