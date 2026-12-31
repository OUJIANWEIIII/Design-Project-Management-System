import { localDate } from "./format";

type Round = {
  roundIndex: number;
  startDate: string | null;
  deliveryDate: string | null;
  submittedAt: string | null;
};

type ProjectDates = {
  currentRoundIndex: number;
  status: string;
  isUnscheduled: boolean;
  scheduleStoppedAt?: string | null;
  completedAt?: string | null;
  scheduleItems?: { roundIndex: number; date: string }[];
  deliveryDate: string | null;
  rounds: Round[];
};

function quarter(date: Date) {
  return date.getFullYear() * 4 + Math.floor(date.getMonth() / 3);
}

// Membership is separate from project records: spanning two quarters never duplicates a record.
export function proposalQuarters(project: ProjectDates, anchor: Date, today = new Date()) {
  const result = new Set([quarter(anchor)]);
  const asOf = localDate(today).getTime();
  const scheduledThrough = new Map<number, number>();
  for (const item of project.scheduleItems ?? []) {
    const day = localDate(item.date).getTime();
    if (day <= asOf) scheduledThrough.set(item.roundIndex, Math.max(day, scheduledThrough.get(item.roundIndex) ?? day));
  }
  const rounds = project.rounds.length ? project.rounds : [{
    roundIndex: project.currentRoundIndex, startDate: anchor.toISOString(),
    submittedAt: null, deliveryDate: project.deliveryDate
  }];
  for (const round of rounds) {
    if (!round.startDate) continue;
    const first = quarter(localDate(round.startDate));
    result.add(first);
    const current = round.roundIndex === project.currentRoundIndex;
    // A recorded stop/submission bounds the design interval even if the delivery plan was later.
    const ends: number[] = [];
    const submitted = round.submittedAt ? localDate(round.submittedAt).getTime() : undefined;
    if (submitted !== undefined) ends.push(submitted);
    if (current) {
      const stop = project.scheduleStoppedAt || project.completedAt;
      if (stop) {
        const day = localDate(stop);
        // Follow-up is not design, but a submission on the transition day is.
        if (project.status === "WAITING_ALIGNMENT" && submitted !== day.getTime()) day.setDate(day.getDate() - 1);
        ends.push(day.getTime());
      }
    }
    let end: number | undefined;
    if (ends.length) end = Math.min(...ends);
    else if (current && project.status === "IN_PROGRESS" && !project.isUnscheduled) end = asOf;
    else if (!current || (project.status !== "NOT_STARTED" && !project.isUnscheduled)) {
      end = scheduledThrough.get(round.roundIndex);
      if (end === undefined && round.deliveryDate && localDate(round.deliveryDate).getTime() <= asOf) {
        end = localDate(round.deliveryDate).getTime();
      }
    }
    if (end === undefined) continue;
    const last = quarter(new Date(Math.min(asOf, end)));
    for (let index = first + 1; index <= last; index++) result.add(index);
  }
  return result;
}
