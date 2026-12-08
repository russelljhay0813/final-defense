import { useEffect, useState, useCallback } from "react";
import {
  fetchStudents,
  createStudent,
  submitStudentRegistration,
  loginStudent,
  processStudentApplication,
  type StudentRegistration as ApiStudentRegistration,
  type StudentRegistrationPayload,
} from "./api";

export type RegistrationStatus =
  | "not_started"
  | "in_progress"
  | "submitted"
  | "under_review"
  | "approved"
  | "rejected";

export interface StudentRegistration extends ApiStudentRegistration {}

type ExistingStudentRegistrationPayload = Omit<
  StudentRegistrationPayload,
  "password" | "educationLevel" | "status"
> & { studentId: string };
type NewStudentRegistrationPayload = StudentRegistrationPayload & { studentId?: undefined };

export const REGISTRATIONS_EVENT = "bwest:registrations-changed";

function broadcastUpdate() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(REGISTRATIONS_EVENT));
}

export async function getRegistrations(): Promise<StudentRegistration[]> {
  return fetchStudents();
}

export async function getPending(): Promise<StudentRegistration[]> {
  return fetchStudents("pending");
}

export async function getApprovedStudents(): Promise<StudentRegistration[]> {
  return fetchStudents("approved");
}

export async function findApprovedByEmail(
  email: string,
  password: string,
): Promise<StudentRegistration | null> {
  try {
    const student = await loginStudent(email, password);
    return student.status === "approved" ? student : null;
  } catch {
    return null;
  }
}

export async function submitRegistration(
  data: ExistingStudentRegistrationPayload | NewStudentRegistrationPayload,
): Promise<StudentRegistration> {
  let created: StudentRegistration;
  if ("password" in data) {
    const { status, ...registration } = data;
    void status;
    created = await createStudent(registration);
  } else {
    const { studentId, ...registration } = data;
    created = await submitStudentRegistration(registration);
  }
  broadcastUpdate();
  return created;
}

export async function approveRegistration(id: string, note?: string) {
  await processStudentApplication(id, "approve", undefined, note);
  broadcastUpdate();
}

export async function rejectRegistration(id: string, note?: string) {
  await processStudentApplication(id, "reject", note);
  broadcastUpdate();
}

export function useRegistrations() {
  const [registrations, setRegistrations] = useState<StudentRegistration[]>([]);

  const refresh = useCallback(async () => {
    try {
      setRegistrations(await getRegistrations());
    } catch {
      setRegistrations([]);
    }
  }, []);

  useEffect(() => {
    refresh();
    const onChange = () => refresh();
    window.addEventListener(REGISTRATIONS_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(REGISTRATIONS_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [refresh]);

  return registrations;
}