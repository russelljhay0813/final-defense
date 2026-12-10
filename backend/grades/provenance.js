export const RECOGNIZED_SYNTHETIC_GRADE_MARKERS = Object.freeze([
  "[SYNTHETIC-DEMO:JOYCE-HISTORY]",
  "[MOCK-DATA:PIAT-SYSTEM-TEST]",
  "[MOCK-DATA:FACULTY-TEACHING-HISTORY]",
]);

export function extractSyntheticGradeProvenance(remark) {
  let academicRemark = typeof remark === "string" ? remark : null;
  const foundMarkers = new Set();

  if (academicRemark === null) {
    return { marker: null, markers: [], remark: null };
  }

  for (const marker of RECOGNIZED_SYNTHETIC_GRADE_MARKERS) {
    let index = academicRemark.indexOf(marker);
    while (index !== -1) {
      let start = index;
      let end = index + marker.length;
      if (academicRemark[end] === " " || academicRemark[end] === "\t") {
        end += 1;
      } else if (academicRemark[start - 1] === " " || academicRemark[start - 1] === "\t") {
        start -= 1;
      }

      academicRemark = academicRemark.slice(0, start) + academicRemark.slice(end);
      foundMarkers.add(marker);
      index = academicRemark.indexOf(marker, start);
    }
  }

  const markers = [...foundMarkers];
  return {
    marker: markers.length === 1 ? markers[0] : null,
    markers,
    remark: academicRemark === "" ? null : academicRemark,
  };
}
