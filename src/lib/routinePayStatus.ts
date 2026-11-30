import { ClassroomRoutine, LedgerRecord } from "@/types/classroom";
import { parsePinchHitters } from "@/lib/routineUtils";

/** 대타 급여 장부 기록 표시자 */
export const SUBSTITUTE_PAY_MARKER = "(대타)";

/** 현재 해당 자리가 대타 지정 상태인지 (대타 하이라이트는 이때만 의미가 있다) */
function isCurrentlySubstitute(routine: ClassroomRoutine | undefined, studentName: string): boolean {
  if (!routine || !studentName) return false;
  const pinchMap = parsePinchHitters(routine.pinchHitterStudent);
  return Object.values(pinchMap).some((raw) => {
    const name = String(raw ?? "").trim();
    return name !== "" && name !== "none" && name === studentName;
  });
}

export interface RoutinePayPeriodStatus {
  isPaid: boolean; // 일반(원래 당번) 급여 지급 여부
  isSubstitutePaid: boolean; // 대타 급여만 지급된 여부 (별도 표시용)
  periodLabel: string; // "오늘" | "이번 주" | "이번 달" | "건당"
  paidAt?: string; // e.g. "2026-09-14 11:05"
  recordId?: number | string; // 원장 기록 식별자 (지급 취소용)
}

/** 주기 기본 라벨 */
function defaultPeriodLabel(payCycle?: string): string {
  return payCycle === "주당" ? "이번 주" : payCycle === "월당" ? "이번 달" : "오늘";
}

interface PayPeriodBounds {
  periodLabel: string;
  todayStr: string;
  monthStr: string;
  monday: Date;
  sunday: Date;
}

/** 지급 주기(일당/주당/월당/건당)에 맞춘 기간 경계 계산 */
function getPayPeriodBounds(cycle: string, now: Date = new Date()): PayPeriodBounds {
  // YYYY-MM-DD 및 YYYY-MM 산출
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const todayStr = `${y}-${m}-${d}`;
  const monthStr = `${y}-${m}`;

  // 이번 주 월요일 00:00:00 및 일요일 23:59:59 산출 (한국 표준 월~일 주차)
  const dayOfWeek = now.getDay(); // 0(일), 1(월) ... 6(토)
  const diffToMonday = (dayOfWeek === 0 ? -6 : 1) - dayOfWeek;
  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMonday);
  monday.setHours(0, 0, 0, 0);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);

  let periodLabel = "오늘";
  if (cycle === "주당") periodLabel = "이번 주";
  else if (cycle === "월당") periodLabel = "이번 달";

  return { periodLabel, todayStr, monthStr, monday, sunday };
}

/** 장부 기록이 특정 학생의 해당 업무 급여인지 (수신자 + 적요 검사) */
function isRoutineSalaryRecord(
  record: LedgerRecord,
  routine: ClassroomRoutine,
  studentName: string
): boolean {
  // 수신 학생 이름 검사
  const isTargetStudent =
    record.to === studentName ||
    record.targetDisplay === studentName ||
    (Array.isArray(record.targets) && record.targets.includes(studentName));
  if (!isTargetStudent) return false;

  // 해당 업무 루틴 급여인지 검사
  const desc = record.desc || "";
  return (
    desc.includes(`${routine.name} 당번 급여`) ||
    desc.includes(`${routine.name} 급여`) ||
    desc.includes(routine.name)
  );
}

/** 장부 기록이 지급 주기 범위 안에 있는지 */
function isInPayPeriod(
  record: LedgerRecord,
  cycle: string,
  bounds: PayPeriodBounds
): boolean {
  const recordDateStr = record.date || ""; // e.g. "2026-09-14 11:05"

  // 주기별 기간 범위 검사
  if (cycle === "일당" || cycle === "건당") {
    return recordDateStr.startsWith(bounds.todayStr);
  } else if (cycle === "주당") {
    const datePart = recordDateStr.split(" ")[0];
    if (datePart) {
      const [ry, rm, rd] = datePart.split("-").map(Number);
      if (ry && rm && rd) {
        const recordDate = new Date(ry, rm - 1, rd);
        return recordDate >= bounds.monday && recordDate <= bounds.sunday;
      }
    }
    return false;
  } else if (cycle === "월당") {
    return recordDateStr.startsWith(bounds.monthStr);
  }
  return false;
}

/** 대타 급여 기록인지 */
function isSubstituteRecord(record: LedgerRecord): boolean {
  return (record.desc || "").includes(SUBSTITUTE_PAY_MARKER);
}

/**
 * 해당 주기에 특정 학생에게 지급된 횟수.
 * 대타 중복 등 한 명이 여러 몫을 맡은 경우, 맡은 횟수에서 이 횟수를 뺀 만큼만
 * 추가 지급하면 된다.
 */
export function countStudentRoutinePaid(
  routine: ClassroomRoutine,
  studentName: string,
  ledgerHistory: LedgerRecord[] = []
): number {
  if (!routine || !studentName || !ledgerHistory || ledgerHistory.length === 0) return 0;

  const cycle = routine.payCycle || "건당";
  const resetAt = routine.paidResetAt;
  const resetDay = resetAt ? resetAt.slice(0, 10) : null;
  const bounds = getPayPeriodBounds(cycle);
  let count = 0;
  for (const record of ledgerHistory) {
    if (record.type !== "입금") continue;
    if (!isRoutineSalaryRecord(record, routine, studentName)) continue;
    // 대타 급여는 중복지급 방지 카운트에서 제외 (별도 표시만)
    if (isSubstituteRecord(record)) continue;
    // 순서 변경 시점 이전의 오늘 지급 기록은 무시 (재지급 가능)
    if (resetAt && resetDay && record.date.startsWith(resetDay) && record.date < resetAt) continue;
    if (isInPayPeriod(record, cycle, bounds)) count++;
  }
  return count;
}

/**
 * 업무 루틴의 지급 주기(일당/주당/월당/건당)에 맞춰
 * 특정 학생에게 해당 업무 급여가 해당 기간 내에 지급되었는지 장부 기록(ledgerHistory)을 역추적합니다.
 *
 * - "일당": 오늘(YYYY-MM-DD) 지급 내역 매칭
 * - "주당": 이번 주(월요일 00:00:00 ~ 일요일 23:59:59) 지급 내역 매칭
 * - "월당": 이번 달(YYYY-MM) 지급 내역 매칭
 * - "건당" / 기타: 오늘(YYYY-MM-DD) 지급 내역 매칭
 */
export function checkStudentRoutinePaid(
  routine: ClassroomRoutine,
  studentName: string,
  ledgerHistory: LedgerRecord[] = []
): RoutinePayPeriodStatus {
  if (!routine || !studentName || !ledgerHistory || ledgerHistory.length === 0) {
    const defaultLabel = defaultPeriodLabel(routine?.payCycle);
    return { isPaid: false, isSubstitutePaid: false, periodLabel: defaultLabel };
  }

  const cycle = routine.payCycle || "건당";
  const bounds = getPayPeriodBounds(cycle);

  const resetAt = routine.paidResetAt;
  const resetDay = resetAt ? resetAt.slice(0, 10) : null;
  const currentSub = isCurrentlySubstitute(routine, studentName);

  type PaidInfo = { paidAt: string; recordId?: number | string };
  let normalPaid: PaidInfo | null = null;
  let substitutePaid: PaidInfo | null = null;

  for (const record of ledgerHistory) {
    if (record.type !== "입금") continue;
    if (!isRoutineSalaryRecord(record, routine, studentName)) continue;
    if (resetAt && resetDay && record.date.startsWith(resetDay) && record.date < resetAt) continue;
    if (!isInPayPeriod(record, cycle, bounds)) continue;

    const info: PaidInfo = { paidAt: record.date || "", recordId: record.id };
    if (isSubstituteRecord(record)) {
      // 대타 지정이 풀린 뒤(순서 넘김 등)에는 예전 대타 급여 기록을 표시하지 않는다.
      if (currentSub && !substitutePaid) substitutePaid = info;
    } else if (!normalPaid) {
      normalPaid = info;
    }
    if (normalPaid && substitutePaid) break;
  }

  const primary = normalPaid || substitutePaid;
  return {
    isPaid: Boolean(normalPaid),
    isSubstitutePaid: Boolean(substitutePaid),
    periodLabel: bounds.periodLabel,
    paidAt: primary?.paidAt,
    recordId: primary?.recordId,
  };
}
