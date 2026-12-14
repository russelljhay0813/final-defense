# PIAT Remaining Enrollment Reconciliation and Verification Report

## 1. Executive Summary

PASS - All 1,893 remaining student/subject/period cases were reconstructed and classified from the active database and the preserved pre-restoration snapshot.

PASS - No additional enrollments, grades, or attendance records were added. The active database remained unchanged during this review.

REQUIRES REVIEW - The earlier 511-row restoration passes structural student, curriculum, offering, term, and baseline-absence checks for all 511 rows. A stricter review finds 467 rows passing all checks and 44 that need Registrar review.

## 2. Scope, Database Configuration, and Safeguards

- The configured active database is `database/piat.db`. No `PIAT_DB_PATH` or `DATABASE_URL` override was active, and `backend/piat.db` was absent.
- The reconciliation utility is read-only unless explicitly invoked with `--apply`. Apply mode requires the current source SHA-256 and performs the inserts in a transaction.
- Enrollment writes also have duplicate checks and a database uniqueness safeguard for the student/offering pair.
- The remaining-case verifier opened both databases read-only.
- Student, Registrar, and Faculty browser checks used a separate copy of the active database with the backend in read-only mode. No live database writes were made by the UI checks.

| Database safeguard | Result |
|---|---|
| Current-review backup | `database/backups/piat.db.remaining-reconciliation-20261215-034600.sqlite` |
| SHA-256 at review start | `9571FD816A3E3259C580EE1C1E5258E795711D50152412FF90259B2E03FDD580` |
| SHA-256 after review | `9571FD816A3E3259C580EE1C1E5258E795711D50152412FF90259B2E03FDD580` |
| Backup SHA-256 | Matches the active database |
| SQLite integrity check | PASS - `ok` |

## 3. Previous 511-Row Reconciliation Review

The prior utility considered student registration/enrollment contexts, the exact program/year/semester curriculum, active offerings, existing enrollments, and prior grades or academic records. A restoration required a curriculum match, exactly one active offering in scope, no existing enrollment for that offering, and no conflicting completed, dropped, or finalized academic record. The prior report's unqualified “511 verified” wording is superseded by the stricter checks below.

| Check on restored rows | Result |
|---|---:|
| Rows restored in the prior reconciliation | 511 |
| Unique students affected | 114 |
| Correct student/offering relationship, curriculum, and academic term | 511/511 |
| Absent in the pre-restoration snapshot | 511/511 |
| Pass stricter check including approved student status and no prior subject record | 467/511 |
| Require Registrar review | 44/511 |
| Matching exact-term registration applications found | 0/511 |
| Finalized grades attached to restored offerings | 0 |

The 44 review rows comprise 33 enrollments belonging to five students currently marked pending and 12 `LANG 101` rows with a prior `enrolled` attempt but no recorded outcome; one row is in both groups. The 33 pending records were not auto-approved. The 12 prior attempts do not establish completion or withdrawal. All 44 rows were left unchanged for institutional review.

## 4. Classification of All 1,893 Remaining Cases

| Classification | Count | Evidence and disposition |
|---|---:|---|
| Verified Missing Enrollment | 0 | No case had sufficient evidence to identify an authorized enrollment in a valid offering. |
| Legitimate Non-Enrollment | 459 | A prior completed enrollment or finalized passing grade satisfies the subject; no new enrollment was inferred. |
| Missing Offering | 1,325 | No active offering exists for the exact subject, program, year level, and academic period. No offering was invented. |
| Prerequisite or Sequencing Restriction | 0 confirmed | No prerequisite table or implemented prerequisite rule was found. Available evidence cannot establish an institutional prerequisite decision. |
| Historical Record | 12 | Prior completion, withdrawal, finalized grade, or academic-record evidence requires historical/Registrar review. |
| Insufficient Evidence | 97 | Multiple active offerings exist and recorded data does not identify which section the student selected. |
| **Total** | **1,893** | **All cases classified** |

Case-level student, program, curriculum, year level, period, subject, available offerings, existing enrollment status, and classification rationale are in [PIAT_REMAINING_ENROLLMENT_CASES.csv](./PIAT_REMAINING_ENROLLMENT_CASES.csv).

## 5. Corrections and Records Intentionally Left Unchanged

PASS - Additional verified enrollment corrections: **0**.

PASS - All 1,893 unresolved cases remain unchanged. No grades, attendance records, offerings, approvals, or enrollment decisions were fabricated.

REQUIRES REVIEW - The 44 previously restored rows listed above remain in place pending Registrar review; no deletion or rollback was performed without institutional authorization.

The 12 historical cases and 97 ambiguous-offering cases also remain unchanged. The 1,325 missing-offering cases need an institutional offering decision before any enrollment could be considered.

## 6. Student, Registrar, and Faculty Interface Verification

Browser checks used an isolated copy and valid role-scoped API sessions; they did not use an actual user's password or alter the active database.

| View | Result |
|---|---|
| Student Profile and academic history | PASS for two samples spanning Hospitality Services and Industrial Education, including first- and second-year contexts. The profile's program/year/term agreed with the displayed record context. |
| Student COR | PASS for three samples spanning two programs and first-/second-year levels. The COR displayed the selected academic year/semester and its enrolled subjects; the three samples showed 1, 1, and 6 subjects respectively. |
| Registrar COR | PASS for two samples. Student ID, program, year, period, and subject lists matched the Student COR for the same selected periods. |
| Registrar Academic Records | PASS for restored student `STD2026-0092`: the detail view displayed all six restored enrollment-only subjects, the correct `Second Semester, 2025-2026` period, `enrolled` status, and no fabricated grades. |
| Faculty roster | PASS for one assigned class list: the page rendered five enrolled students from the API without a roster error. NOT TESTED for a restored-row-specific match: none of those five rows appeared in the 511-row restoration evidence. |
| Complete role-by-role walkthrough of all 511 rows | NOT TESTED. The UI sample was not an exhaustive audit of every restored row or an institutional sign-in test. |

The Registrar Academic Records page initially failed while loading the large enrollment and grade lists: the shared pagination helper launched every remaining page request at once, causing requests to exceed the 15-second timeout. The helper now limits each batch to four concurrent page requests. After the change, the page loaded 191 records and the restored student's detail view was verified. The isolated UI used a copy of the active database; no active database writes were made.

REQUIRES REVIEW - The sampled Student Grades history included records labeled “Completed mock record” for academic year 2028-2029 while that student's profile/COR showed an enrolled 2025-2026 period. These records were present in the database and rendered by the frontend; their institutional validity and chronology could not be established here, so they were not changed.

NOT TESTED - The isolated role sessions produced 401 responses from `/api/notifications`; enrollment, profile, COR, and the sampled roster views loaded. Recheck notifications with a normal credentialed session. This did not change enrollment data.

## 7. Enrollment Totals, Grade Preservation, and Integrity

| Measure | Before prior restoration | After prior restoration / start of this review | End of this review |
|---|---:|---:|---:|
| Enrollment rows | 3,791 | 4,302 | 4,302 |
| Additional rows from this review | - | - | 0 |
| Grade rows | 4,227 | 4,227 | 4,227 |
| Duplicate student/offering pairs | 0 | 0 | 0 |
| Foreign-key violations | 0 | 0 | 0 |

PASS - The baseline and current grade-table hashes match; academic-record hashes also match. All 4,227 pre-existing grade rows and finalized records were preserved.

PASS - No duplicate enrollment pair or foreign-key violation was introduced. SQLite integrity check returned `ok`.

The per-row checks for all 511 prior restorations are in [PIAT_REMAINING_ENROLLMENT_CASES.restored-verification.csv](./PIAT_REMAINING_ENROLLMENT_CASES.restored-verification.csv).

## 8. Tests and Remaining Issues

| Validation | Result |
|---|---|
| Focused enrollment workflow tests | PASS - 5/5 |
| Frontend TypeScript check (`npx tsc --project frontend/tsconfig.json --noEmit`) | PASS |
| Frontend production build (`npm run build`) | PASS |
| ESLint on changed reconciliation, test, helper, and COR files | PASS |
| ESLint on updated pagination helper and Registrar Academic Records view | PASS for the changed code. The API file has 12 pre-existing `no-explicit-any` findings outside this change; the targeted check disabled only that rule. |
| Whole-file ESLint on `backend/index.js` | FAIL - 16 Prettier formatting violations occur in unrelated existing regions; the changed enrollment endpoint was not among them. No unrelated formatting was applied. |
| Broad backend suite | FAIL - the previously recorded run had 85 passing and 13 failing tests. Failure groups were analytics fixture expectations, Joyce migration baseline mismatch, SQLite-to-PostgreSQL source-schema preflight, and schedule fixture expectations. A later rerun did not complete within the review window. No tests were weakened and unrelated functionality was not changed. |
| Actual institutional credential login | NOT TESTED |

The 13 broad backend failures remain unresolved and out of scope for this enrollment-only review. Registrar decisions are still required for the cases noted above, and the 2028-2029 mock-history records need a data-owner validity check.

## 9. Final Decision

PASS - All 1,893 cases were classified; the database is unchanged from the review-start backup; grades and finalized records are preserved; and integrity/duplicate/FK checks pass.

PASS - No newly verified enrollment correction was made because none met the required evidence threshold.

REQUIRES REVIEW - Registrar/institutional decisions are still needed for the 44 prior restorations, 12 historical cases, 97 ambiguous offerings, and any missing offerings the institution may choose to create. No decision was made on the institution's behalf.
