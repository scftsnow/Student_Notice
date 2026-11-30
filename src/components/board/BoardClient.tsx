"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Coins, Maximize2, Minimize2 } from "lucide-react";
import type { DailyRoutineAssignment } from "@/types";
import { ClassroomRoutine, ClassroomStudent, FreeCardData, BoardTheme, BoardElementLayouts, LedgerRecord, Homework, homeworkUnsubmitted, resolveHomeworkStatus } from "@/types/classroom";
import { resolveStudentName, parseRoutineFormat, parsePinchHitterDetails, getActiveRoutineWorkers } from "@/lib/routineUtils";
import { checkStudentRoutinePaid } from "@/lib/routinePayStatus";
import { isBoxVisibleToday, DEFAULT_LAYOUTS } from "@/lib/boardDefaults";
import EconomyBoardClient from "@/components/economy/EconomyBoardClient";
import { FALLBACK_FONT_FAMILY } from "@/lib/defaultFont";
import AnalogClock from "@/components/classroom/canvas/AnalogClock";
import { boardNameColor, buildHomeworkHtml } from "@/components/classroom/canvas/boardElementShared";

interface BoardClientProps {
  initialDateStr: string;
  todayDayOfWeek: string;
  classNameTitle: string;
  initialContent: string;
  initialRoutines?: DailyRoutineAssignment[];
  initialCurrencyName?: string;
  initialClassName?: string;
  initialView?: "notice" | "economy";
}

/** 오늘 날짜 (마감 지난 과제 자동 제외용) */
function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface BoardTextBoxProps {
  left: string;
  top: string;
  width?: string;
  height?: string;
  fontSizePx: number;
  color?: string;
  fontFamily?: string;
  lineHeight?: string;
  align?: "left" | "center" | "right";
  z?: string;
  html?: string;
  /** 편집 화면과 같은 식별자 (요소를 코드/테스트에서 동일하게 찾을 수 있게) */
  cardId?: string;
  children?: ReactNode;
}

/**
 * 학생창 텍스트 박스 공용 껍데기 (업무 요소·자유 글상자 공통).
 * 박스 모델(p-2·overflow-hidden·border-box)과 인라인 흐름을 하나로 통일해
 * 요소별 너비 어긋남을 없앤다. html이 있으면 원시 HTML, 없으면 children 렌더.
 */
function BoardTextBox({
  left,
  top,
  width,
  height,
  fontSizePx,
  color,
  fontFamily,
  lineHeight,
  align,
  z = "z-20",
  html,
  cardId,
  children,
}: BoardTextBoxProps) {
  const cls = `absolute ${z} font-bold p-2 leading-relaxed tracking-tight overflow-hidden box-border`;
  const style = {
    left,
    top,
    width,
    height,
    fontSize: `${fontSizePx}px`,
    textAlign: align || "left",
    color: color || "inherit",
    fontFamily: fontFamily || undefined,
    lineHeight: lineHeight || "1.4",
    letterSpacing: "-0.02em",
    wordBreak: "break-word" as const,
  };
  if (html !== undefined) {
    return <div className={cls} style={style} data-card-id={cardId} dangerouslySetInnerHTML={{ __html: html }} />;
  }
  return (
    <div className={cls} style={style} data-card-id={cardId}>
      {children}
    </div>
  );
}

export default function BoardClient({
  initialDateStr,
  todayDayOfWeek,
  classNameTitle,
  initialContent,
  initialCurrencyName,
  initialClassName,
  initialView,
}: BoardClientProps) {
  const [contentHtml, setContentHtml] = useState<string>(initialContent || "");
  const [fontSize, setFontSize] = useState<number>(42);
  const [theme, setTheme] = useState<BoardTheme>("chalkboard");
  const [routines, setRoutines] = useState<ClassroomRoutine[]>([]);
  const [students, setStudents] = useState<ClassroomStudent[]>([]);
  /** 학생 과제 + 칠판 표시 대상 (미제출자 요소) */
  const [homeworks, setHomeworks] = useState<Homework[]>([]);
  const [boardHomeworkIds, setBoardHomeworkIds] = useState<string[]>([]);
  const [ledgerHistory, setLedgerHistory] = useState<LedgerRecord[]>([]);
  const [freeCards, setFreeCards] = useState<FreeCardData[]>([]);
  const [currentTime, setCurrentTime] = useState<string>("");
  const [liveDateStr, setLiveDateStr] = useState<string>("");
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showEconomyShortcut, setShowEconomyShortcut] = useState<boolean>(true);
  const [layouts, setLayouts] = useState<BoardElementLayouts>(DEFAULT_LAYOUTS);
  const [view, setView] = useState<"notice" | "economy">(initialView === "economy" ? "economy" : "notice");
  const [viewport, setViewport] = useState({ width: 1280, height: 720 });

  useEffect(() => {
    const updateSize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  const scale = Math.min(viewport.width / 1000, viewport.height / 562.5);

  // Real-time clock and date
  useEffect(() => {
    const update = () => {
      const now = new Date();
      const h = String(now.getHours()).padStart(2, "0");
      const m = String(now.getMinutes()).padStart(2, "0");
      const s = String(now.getSeconds()).padStart(2, "0");
      setCurrentTime(`${h}:${m}:${s}`);

      const days = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];
      const mo = now.getMonth() + 1;
      const d = now.getDate();
      const dayName = days[now.getDay()];
      setLiveDateStr(`${mo}월 ${d}일 ${dayName}`);
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, []);

  // BroadcastChannel and localStorage hydration
  useEffect(() => {
    try {
      const saved = localStorage.getItem("classroom_os_state_v3");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.noticeText === "string") setContentHtml(parsed.noticeText);
        if (parsed.fontSize) setFontSize(Number(parsed.fontSize));
        if (parsed.theme) setTheme(parsed.theme);
        if (Array.isArray(parsed.routines)) setRoutines(parsed.routines);
        if (Array.isArray(parsed.students)) setStudents(parsed.students);
        if (Array.isArray(parsed.ledgerHistory)) setLedgerHistory(parsed.ledgerHistory);
        if (Array.isArray(parsed.freeCards)) setFreeCards(parsed.freeCards);
        if (Array.isArray(parsed.homeworks)) setHomeworks(parsed.homeworks);
        if (Array.isArray(parsed.boardHomeworkIds)) setBoardHomeworkIds(parsed.boardHomeworkIds);
      }
      const savedLayouts = localStorage.getItem("classroom_board_layouts");
      if (savedLayouts) {
        const parsedLayouts = JSON.parse(savedLayouts);
        if (parsedLayouts.dateBox && parsedLayouts.clockBox && parsedLayouts.routineBox) {
          setLayouts(parsedLayouts);
        }
      }
      const savedShowEconomy = localStorage.getItem("classroom_show_economy_shortcut");
      if (savedShowEconomy !== null) setShowEconomyShortcut(savedShowEconomy === "true");
    } catch {
      // Ignore parse errors
    }

    const channel = new BroadcastChannel("classroom_os_sync");

    channel.onmessage = (event) => {
      const data = event.data;
      if (!data) return;

      if (data.noticeText !== undefined) setContentHtml(data.noticeText);
      else if (data.content !== undefined) setContentHtml(data.content);

      if (data.fontSize !== undefined) setFontSize(Number(data.fontSize));
      if (data.theme !== undefined) setTheme(data.theme);
      if (Array.isArray(data.routines)) setRoutines(data.routines);
      if (Array.isArray(data.students)) setStudents(data.students);
      if (Array.isArray(data.ledgerHistory)) setLedgerHistory(data.ledgerHistory);
      if (Array.isArray(data.freeCards)) setFreeCards(data.freeCards);
      if (Array.isArray(data.homeworks)) setHomeworks(data.homeworks);
      if (Array.isArray(data.boardHomeworkIds)) setBoardHomeworkIds(data.boardHomeworkIds);
      if (data.layouts) setLayouts(data.layouts);
      if (data.showEconomyShortcut !== undefined) setShowEconomyShortcut(Boolean(data.showEconomyShortcut));
    };

    return () => {
      channel.close();
    };
  }, []);

  const handleOpenAccountBoard = () => {
    // 전광판 창을 새로 열지 않고 같은 창에서 화폐 현황판으로 전환
    setView("economy");
  };

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  // 화폐 현황판 보기 (모든 훅 호출 이후에만 early return)
  if (view === "economy") {
    return (
      <EconomyBoardClient
        initialClassName={initialClassName || classNameTitle}
        initialCurrencyName={initialCurrencyName}
        onSwitchToNotice={() => setView("notice")}
      />
    );
  }

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const getThemeClasses = () => {
    switch (theme) {
      case "white":
        return {
          bg: "bg-white text-slate-900",
          routineText: "text-slate-900",
          routineWorker: "text-indigo-700",
        };
      case "navy":
        return {
          bg: "bg-[#0b132b] text-slate-100",
          routineText: "text-slate-200",
          routineWorker: "text-amber-300",
        };
      case "warm":
        return {
          bg: "bg-[#faf5ea] text-amber-950",
          routineText: "text-amber-950",
          routineWorker: "text-rose-700",
        };
      case "chalkboard":
      default:
        return {
          bg: "bg-[#1a382b] text-white",
          routineText: "text-white/90",
          routineWorker: "text-amber-300",
        };
    }
  };

  const themeStyle = getThemeClasses();

  return (
    <div
      className={`fixed inset-0 z-50 w-screen h-screen select-none overflow-hidden flex items-center justify-center ${themeStyle.bg}`}
      style={{ fontFamily: FALLBACK_FONT_FAMILY }}
    >
      {/* 
        교사 미리보기(BoardCanvas)의 1000x562.5 기준 캔버스를 100% 동일하게 스케일링하여 투영
        비율, 글자 크기, 행간, 줄바꿈이 미리보기와 완벽히 1:1 일치
      */}
      <div
        className="relative overflow-hidden aspect-video select-none"
        style={{
          width: "1000px",
          height: "562.5px",
          transform: `scale(${scale})`,
          transformOrigin: "center center",
          flexShrink: 0,
        }}
      >
      {/* 글상자 1: 날짜 글상자 */}
      {isBoxVisibleToday(layouts.dateBox?.visible, layouts.dateBox?.visibleDays) && (
      <div
        className="absolute z-10 font-extrabold tracking-tight opacity-95 whitespace-nowrap"
        style={{
          left: layouts.dateBox.left,
          top: layouts.dateBox.top,
          width: layouts.dateBox.width,
          height: layouts.dateBox.height,
          fontSize: `${layouts.dateBox.fontSize || fontSize || 42}px`,
          color: layouts.dateBox.color || "inherit",
          textAlign: layouts.dateBox.align || "left",
          fontFamily: layouts.dateBox.fontFamily || undefined,
        }}
      >
        {liveDateStr || `${initialDateStr} (${todayDayOfWeek})`}
      </div>
      )}

      {/* 글상자 2: 시각 글상자 (미리보기 CanvasClock과 같은 박스 모델: 상단바 없음, 박스 = 시계) */}
      {isBoxVisibleToday(layouts.clockBox?.visible, layouts.clockBox?.visibleDays) && (
      <div
        className="absolute z-10 flex items-center"
        style={{
          left: layouts.clockBox.left,
          top: layouts.clockBox.top,
          width: layouts.clockBox.width || (layouts.clockBox.clockType === "analog" ? `${(layouts.clockBox.fontSize || fontSize || 42) * 2.2}px` : "auto"),
          height: layouts.clockBox.height || (layouts.clockBox.clockType === "analog" ? `${(layouts.clockBox.fontSize || fontSize || 42) * 2.2}px` : "auto"),
          color: layouts.clockBox.color || "inherit",
          // 아날로그는 미리보기처럼 박스 중앙에 시계를 둔다 (정렬값과 무관)
          justifyContent: layouts.clockBox.clockType === "analog" ? "center" : layouts.clockBox.align === "left" ? "flex-start" : layouts.clockBox.align === "center" ? "center" : "flex-end",
        }}
      >
        {layouts.clockBox.clockType === "analog" ? (
          <div
            className="aspect-square w-full max-h-full flex items-center justify-center p-1 pointer-events-none"
            data-testid="board-analog-clock"
          >
            <AnalogClock color={layouts.clockBox.color || "currentColor"} size="100%" />
          </div>
        ) : (
          <div
            className="font-mono font-black tracking-wider opacity-90 whitespace-nowrap"
            style={{
              fontSize: `${layouts.clockBox.fontSize || fontSize || 42}px`,
              color: layouts.clockBox.color || "inherit",
            }}
          >
            {layouts.clockBox.clockFormat === "12h" && currentTime
              ? (() => {
                  const parts = currentTime.split(":");
                  const hourNum = parseInt(parts[0], 10);
                  const period = hourNum < 12 ? "오전" : "오후";
                  const h12 = hourNum % 12 === 0 ? 12 : hourNum % 12;
                  return `${period} ${h12}:${parts[1]}:${parts[2]}`;
                })()
              : (currentTime || "--:--:--")}
          </div>
        )}
      </div>
      )}

      {/* 글상자 4: 루틴 당번 글상자 (각 업무별 독립 요소) */}
      {isBoxVisibleToday(layouts.routineBox?.visible, layouts.routineBox?.visibleDays) &&
        routines.filter((r) => r.visibleInNotice !== false).map((r, idx) => {
          const rawWorkers = getActiveRoutineWorkers(r, students, false);
          const pinchDetails = parsePinchHitterDetails(r.pinchHitterStudent);

          const segments = parseRoutineFormat(
            r.displayFormat,
            r.name,
            rawWorkers,
            r.icon
          );

          const left = r.layout?.left || `${2.5 + ((idx * 26.0) % 75)}%`;
          const top = r.layout?.top || `${82.0 + Math.floor((idx * 26.0) / 75) * 8.0}%`;
          const width = r.layout?.width || "auto";
          const height = r.layout?.height || "auto";
          const routineFontSize = r.layout?.fontSize || layouts.routineBox.fontSize || fontSize || 42;
          const routineColor = r.layout?.color || layouts.routineBox.color || "inherit";
          const routineLh = r.layout?.lineHeight || layouts.routineBox.lineHeight;

          return (
            <BoardTextBox
              key={r.id}
              z="z-10"
              left={left}
              top={top}
              width={width}
              height={height}
              fontSizePx={routineFontSize}
              color={routineColor}
              fontFamily={r.layout?.fontFamily || layouts.routineBox.fontFamily || undefined}
              lineHeight={
                routineLh
                  ? typeof routineLh === "number"
                    ? routineLh > 10 ? `${routineLh / 100}` : `${routineLh}`
                    : routineLh
                  : undefined
              }
            >
              {segments.map((seg, sIdx) => {
                if (seg.type === "text") {
                  return (
                    <span
                      key={`b-text-${sIdx}`}
                      className={`whitespace-pre ${routineColor ? "" : themeStyle.routineText}`}
                      style={routineColor ? { color: routineColor } : undefined}
                    >
                      {seg.text}
                    </span>
                  );
                }
                const workerIdx = seg.workerIndex ?? 0;
                const currentWorker = rawWorkers[workerIdx] || "";
                const detail = pinchDetails[workerIdx];
                const isSubstituted = Boolean(detail && detail.name && detail.name !== "none");
                const payStatus = checkStudentRoutinePaid(r, currentWorker, ledgerHistory);

                let workerColorCls = "";
                if (payStatus.isPaid) {
                  workerColorCls =
                    theme === "white"
                      ? "text-lime-700 bg-lime-100/90 px-1 rounded font-black drop-shadow-sm"
                      : "text-lime-300 font-extrabold drop-shadow-[0_0_8px_rgba(163,230,53,0.85)]";
                } else if (payStatus.isSubstitutePaid) {
                  // 대타 급여는 일반 지급 하이라이트와 별도로 주황색으로 표시
                  workerColorCls =
                    theme === "white"
                      ? "text-orange-700 bg-orange-100/90 px-1 rounded font-black drop-shadow-sm"
                      : "text-orange-300 font-extrabold drop-shadow-[0_0_8px_rgba(251,146,60,0.85)]";
                } else if (isSubstituted) {
                  workerColorCls = "text-amber-400 font-black drop-shadow-sm";
                } else {
                  workerColorCls = routineColor ? "" : themeStyle.routineWorker;
                }

                return (
                  <span
                    key={`b-worker-${sIdx}`}
                    // 주의: 기본 drop-shadow-sm을 두면 지급 형광(drop-shadow-[...])과
                    // 같은 filter 속성을 두고 경합해 형광이 지므로 두지 않는다 (미리보기 칩과 동일).
                    className={`font-black underline decoration-2 whitespace-nowrap transition-colors ${workerColorCls}`}
                    style={routineColor && !isSubstituted && !payStatus.isPaid && !payStatus.isSubstitutePaid ? { color: routineColor } : undefined}
                    title={
                      payStatus.isPaid
                        ? `${currentWorker} — ${payStatus.periodLabel} 지급 완료`
                        : payStatus.isSubstitutePaid
                          ? `${currentWorker} — ${payStatus.periodLabel} 대타 급여 지급 완료`
                          : undefined
                    }
                  >
                    {seg.text}
                  </span>
                );
              })}
            </BoardTextBox>
          );
        })}

      {/* 자유 글상자 레이어 (무배경·무테두리, 교사 미리보기와 1:1 완벽 일치) */}
      {freeCards
        .filter((card) => isBoxVisibleToday(card.visible, card.visibleDays))
        .map((card) => (
        <BoardTextBox
          key={card.id}
          left={card.left || "20%"}
          top={card.top || "40%"}
          width={card.width}
          height={card.height}
          fontSizePx={card.fontSize || fontSize || 42}
          align={card.align}
          color={card.color}
          fontFamily={card.fontFamily}
          lineHeight={
            card.lineHeight
              ? (typeof card.lineHeight === "number"
                ? card.lineHeight > 10 ? `${card.lineHeight / 100}` : `${card.lineHeight}`
                : card.lineHeight)
              : undefined
          }
          html={card.html}
        />
      ))}

      {/* 글상자 5: 과제 미제출자 (진행 중 과제만, 마감 시 자동 사라짐) */}
      {homeworks
        .filter((h) => boardHomeworkIds.includes(h.id) && resolveHomeworkStatus(h, todayStr()) === "ACTIVE")
        .filter((h) => isBoxVisibleToday(true, h.visibleDays))
        .map((h) => {
          const unsubmitted = homeworkUnsubmitted(h, students);
          // 편집 화면과 같은 빌더/같은 색 규칙을 쓴다 (그대로 안 옮기면 편집한 내용이 반영되지 않는다)
          const customColor = h.layout?.color;
          return (
            <BoardTextBox
              key={h.id}
              cardId={h.id}
              left={h.left || "2.5%"}
              top={h.top || "88.0%"}
              width={h.width || "95.0%"}
              height={h.height}
              fontSizePx={h.layout?.fontSize || fontSize || 42}
              color={customColor}
              fontFamily={h.layout?.fontFamily}
              align={h.layout?.align || "left"}
              lineHeight={
                h.layout?.lineHeight
                  ? typeof h.layout.lineHeight === "number"
                    ? h.layout.lineHeight > 10
                      ? `${h.layout.lineHeight / 100}`
                      : `${h.layout.lineHeight}`
                    : h.layout.lineHeight
                  : undefined
              }
              html={buildHomeworkHtml({
                // 편집 화면에 없는 요소는 학생 화면에도 넣지 않는다.
                // 제목은 편집 화면의 상단바(선생님 전용 장식) 역할이라 여기선 그리지 않는다.
                displayTemplate: h.displayTemplate,
                unsubmitted,
                nameColorClass: customColor ? "" : boardNameColor(theme),
                nameColor: customColor,
              })}
            />
          );
        })}

      {/* 글상자 6: 학생 화폐 바로가기 아이콘 (동전 아이콘) */}
      {showEconomyShortcut && (
        <div
          className="absolute z-50 cursor-pointer select-none flex items-center justify-center p-1.5 transition-transform hover:scale-110 active:scale-95 overflow-hidden box-border"
          style={{
            left: layouts.accountBox?.left || "80.0%",
            top: layouts.accountBox?.top || "89.0%",
            width: layouts.accountBox?.width || "50px",
            height: layouts.accountBox?.height || "50px",
          }}
          onClick={handleOpenAccountBoard}
          title="학생 계좌(화폐 전광판) 열기"
        >
          <Coins
            className="w-full h-full text-amber-300 drop-shadow-md"
            style={layouts.accountBox?.color ? { color: layouts.accountBox.color } : undefined}
          />
        </div>
      )}
      </div>

      {/* 전체화면 / 창화면 전환 플로팅 버튼 (우측 하단) */}
      <button
        type="button"
        onClick={toggleFullscreen}
        className="fixed bottom-8 right-4 z-40 p-2.5 rounded-2xl bg-black/40 hover:bg-black/60 active:scale-95 text-white/70 hover:text-white backdrop-blur-md border border-white/20 transition-all shadow-lg flex items-center gap-1.5 text-xs font-bold select-none cursor-pointer"
        title={isFullscreen ? "창 화면으로 복귀 (Esc)" : "전체화면 전환 (F11)"}
      >
        {isFullscreen ? (
          <>
            <Minimize2 className="w-4 h-4" />
            <span className="opacity-90">창화면</span>
          </>
        ) : (
          <>
            <Maximize2 className="w-4 h-4" />
            <span className="opacity-90">전체화면</span>
          </>
        )}
      </button>
    </div>
  );
}
