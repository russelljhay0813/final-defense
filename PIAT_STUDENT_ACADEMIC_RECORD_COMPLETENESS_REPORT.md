# PIAT Student Academic Record Completeness Report

## 1. Executive Summary

PASS - The prior 511-row reconciliation was re-reviewed against the active database and the preserved pre-restoration snapshot.

PASS - No new enrollments, offerings, grades, attendance records, or academic decisions were created during the final review. The active database remained unchanged.

- 511 restored rows reviewed.
- 467 rows classified as **Verified and retained**.
- 44 rows classified as **Requires Registrar confirmation**.
- 1,325 missing-offering cases investigated and grouped into 45 proposed review groups.
- 12 historical cases preserved.
- 459 legitimate non-enrollment cases preserved.
- 97 insufficient-evidence cases preserved.

## 2. Final Disposition of the 44 Restored Records

Every row has a correct student/offering relationship, curriculum match, and academic term. No incorrect student/offering relationship or incorrect curriculum relationship was found.

| Disposition | Count |
|---|---:|
| Verified and retained | 467 |
| Requires Registrar confirmation | 44 |
| Incorrect relationship requiring correction | 0 |

The 44 review rows comprise:

- 33 enrollment rows belonging to five students whose current student status is `pending`.
- 12 `LANG 101` enrollment rows for students with a prior `enrolled` attempt in 2024-2025 and no recorded outcome.
- One overlap (`STD2026-9186`, pending student plus a prior `LANG 101` attempt).

The overlap is represented once in the 44-row count. Because a pending student status or an unresolved prior attempt does not establish authority to remove or relabel a restored row, all 44 remain unchanged.

Individual evidence is in [PIAT_FINAL_44_RECORD_DISPOSITIONS.csv](./PIAT_FINAL_44_RECORD_DISPOSITIONS.csv).

## 3. 1,325 Missing-Offering Investigation

PASS - The 1,325 cases were grouped by exact program, year level, academic year, semester, and subject. The result is 45 unique offering-review groups covering 1,325 cases and 1,305 individual-case-period combinations in which no exact-period offering exists.

The investigation found:

- No exact-period subject offering: 1,305 case rows.
- Active exact-period offering exists, but not in the curriculum-scoped section context: 20 case rows (`HOS 103`, 2027-2028 Second Semester).
- The subject record exists and is linked to the curriculum.
- No exact-period inactive or archived offering was found.
- 1,305 cases have one or more offerings for the subject in a different academic period or semester.

This indicates a missing offering/period or offering-linkage process issue, not evidence that the students should be enrolled immediately. No offering was created and no section was assigned.

The proposed institutional review list is [PIAT_PROPOSED_MISSING_OFFERINGS.csv](./PIAT_PROPOSED_MISSING_OFFERINGS.csv). It contains all 45 proposed groups, affected student counts, subject/unit information, exact-period offering counts, and alternate-period evidence.

Notable alternate-period findings:

- Most 2024-2025 gaps have active offerings beginning in 2025-2026 or later periods.
- Several 2027-2028 gaps have active offerings in 2025-2026 or 2026-2027.
- Some subjects have active offerings in multiple later periods and sections, requiring a Registrar decision about whether to create or map a historical 2024-2025 or 2027-2028 offering.
- `HOS 103` in 2027-2028 Second Semester has exact-period active offerings, but the scoped review did not identify a valid enrollment relationship for the affected students.

## 4. 12 Historical Cases

PASS - The 12 historical cases were preserved with their existing completed enrollment, enrollment status, or prior grade evidence.

No completed subject was re-enrolled and no historical grade was recreated. Historical records remain tied to their original academic periods. The [historical-case extract](./PIAT_FINAL_HISTORICAL_CASES.csv) is available for Registrar review.

## 5. Legitimate Non-Enrollments and Insufficient Evidence

PASS - All 459 legitimate non-enrollment cases remain unchanged. They are supported by prior completed enrollment or finalized passing overall grades.

PASS - All 97 insufficient-evidence cases remain unchanged. They involve multiple active offerings in the relevant period, and the recorded evidence does not identify the selected section.

No interface or database field was changed to infer or assign an offering for these cases. The remaining evidence files are:

- [Legitimate non-enrollments](./PIAT_FINAL_LEGITIMATE_NON_ENROLLMENTS.csv)
- [Insufficient-evidence cases](./PIAT_FINAL_INSUFFICIENT_EVIDENCE.csv)

The CSV exports provide a Registrar-identifiable review mechanism until a dedicated review queue is added to the UI.

## 6. Student, Registrar, and Faculty Interface Verification

| View or test | Result |
|---|---|
| Student Profile and academic history | PASS - samples across two programs and first-/second-year contexts agreed with the displayed period and year level. |
| Student COR | PASS - restored subject lists and selected academic periods matched the expected enrollment data in tested samples. |
| Registrar COR | PASS - Student ID, program, year, period, and subject lists matched Student COR samples. |
| Registrar Academic Records pagination | PASS - after the pagination fix, a 191-record list loaded across multiple pages. |
| Registrar Academic Records detail | PASS - restored student `STD2026-0092` displayed six restored enrollment-only subjects for `Second Semester, 2025-2026`, with `enrolled` status and no fabricated grades. |
| 44-record Registrar identification | PASS - all 44 rows are identified in the record-level disposition CSV. BLOCKED - no dedicated Registrar review-queue UI or institutional approval workflow was found; no approval status was inferred. |
| Faculty roster / gradebook / attendance | NOT TESTED - isolated UI requests received 401 responses and the synthetic faculty session was not authorized to retrieve assigned offerings. Database/API relationship checks remain available for separate institutional credential testing. |
| Institutional authentication | NOT TESTED - no authorized institutional test credentials or credentialed test environment were available. No real passwords were requested or exposed. |

## 7. Faculty Roster and Offering Relationship

The Faculty roster implementation derives students from `enrollments` for the selected offering, while grades and attendance use the same `subjectOfferingId` relationship. A Faculty browser test could not be completed with the synthetic session because the backend returned 401 responses.

Recommended institutional verification:

1. Sign in with an authorized Faculty account assigned to an offering containing a restored student.
2. Open My Subjects or Class List and select that offering.
3. Confirm the restored student appears in only that offering's roster.
4. Open Gradebook and confirm no new grades exist.
5. Open Attendance and confirm no new attendance records exist.
6. Select an unrelated offering and confirm the student is absent.

## 8. Database Safety and Integrity

A final review backup was created at [database/backups/piat.db.final-enrollment-review-20261215-073936.sqlite](./database/backups/piat.db.final-enrollment-review-20261215-073936.sqlite).

| Check | Result |
|---|---|
| Active database checksum | `9571FD816A3E3259C580EE1C1E5258E795711D50152412FF90259B2E03FDD580` |
| Final backup checksum | Matches active database |
| Database integrity check | PASS - `ok` |
| Enrollment rows | 4,302 |
| Grade rows | 4,227 |
| Duplicate student/offering pairs | PASS - 0 |
| Foreign-key violations | PASS - 0 |
| New enrollments during final review | 0 |
| New offerings during final review | 0 |
| Grade or historical-record modifications | 0 |

The active database and backup SHA-256 values match. The work remained read-only at the database level.

## 9. Tests and Remaining Issues

| Validation | Result |
|---|---|
| Focused enrollment workflow tests | PASS - 5/5 |
| Frontend TypeScript check | PASS |
| Frontend production build | PASS |
| Targeted lint | PASS for changed reconciliation, test, helper, and COR code |
| Registrar Academic Records browser verification | PASS for data loading and restored enrollment-only subject detail |
| Registrar Academic Records pagination | PASS |
| Faculty roster browser verification | NOT TESTED - 401 with isolated synthetic faculty session |
| Gradebook/attendance browser verification | NOT TESTED - depends on authorized Faculty session |
| Institutional credential login | NOT TESTED - credentials unavailable |
| Broad backend suite | FAIL - previously observed 85 passing and 13 failing tests. Failures remain outside this reconciliation scope. |
| Existing whole-file backend lint issues | FAIL - 16 unrelated Prettier violations in `backend/index.js`; no unrelated formatting was applied. |
| `git diff --check` | PASS |

The broad suite and whole-file lint failures were not weakened or corrected as unrelated changes.

## 10. Institutional Decisions Remaining

BLOCKED - 44 restored rows require Registrar confirmation. No row was deleted or relabeled.

BLOCKED - 45 proposed missing-offering groups require institutional approval before an offering is created or mapped.

BLOCKED - 12 historical cases require Registrar confirmation only if historical records need to be corrected or reconciled.

PASS - 459 legitimate non-enrollments and 97 insufficient-evidence cases remain intentionally unchanged.

No unsupported academic decision was made.
