import { describe, expect, it } from "vitest";
import { proposalQuarters } from "./proposal-periods";

const anchor = new Date(2026, 2, 30);
const today = new Date(2026, 3, 8);
const q1 = 2026 * 4;
const project = {
  currentRoundIndex: 1, status: "IN_PROGRESS", isUnscheduled: false,
  completedAt: null, scheduleStoppedAt: null, deliveryDate: "2026-03-31",
  rounds: [{ roundIndex: 1, startDate: "2026-03-30", deliveryDate: "2026-03-31", submittedAt: null }]
};

describe("proposal reporting quarters", () => {
  it("includes ongoing design in Q2 without a duplicate annual project", () => {
    const quarters = proposalQuarters(project, anchor, today);
    expect([...quarters]).toEqual([q1, q1 + 1]);
    expect([...new Set(Array.from(quarters, (q) => Math.floor(q / 4)))]).toEqual([2026]);
  });

  it("counts cross-year design when the new quarter is reached, not from a future deadline alone", () => {
    const start = new Date(2026, 11, 29);
    const planned = { ...project, rounds: [], deliveryDate: "2027-01-03" };
    expect([...proposalQuarters(planned, start, start)]).toEqual([q1 + 3]);
    expect([...proposalQuarters(planned, start, new Date(2027, 0, 2))]).toEqual([q1 + 3, q1 + 4]);
  });

  it("does not roll unscheduled or not-started work forward", () => {
    expect([...proposalQuarters({ ...project, status: "NOT_STARTED" }, anchor, today)]).toEqual([q1]);
    expect([...proposalQuarters({ ...project, isUnscheduled: true }, anchor, today)]).toEqual([q1]);
  });

  it.each(["WAITING_ALIGNMENT", "WAITING_FEEDBACK", "PAUSED", "COMPLETED"])(
    "keeps Q2 design after the same round changes to %s, without extending into Q3", (status) => {
      const changed = { ...project, status, scheduleStoppedAt: "2026-04-06" };
      expect([...proposalQuarters(changed, anchor, new Date(2026, 7, 1))]).toEqual([q1, q1 + 1]);
    });

  it("does not count planned Q2 days after a Q1 stop or follow-up starting April 1", () => {
    const planned = { ...project, status: "WAITING_ALIGNMENT", rounds: [{ ...project.rounds[0], deliveryDate: "2026-04-07" }],
      scheduleItems: [{ roundIndex: 1, date: "2026-04-03" }] };
    for (const scheduleStoppedAt of ["2026-03-31", "2026-04-01"]) {
      expect([...proposalQuarters({ ...planned, scheduleStoppedAt }, anchor, today)]).toEqual([q1]);
    }
  });

  it("counts a submission on April 1 even if follow-up starts that same day", () => {
    const submitted = { ...project, status: "WAITING_ALIGNMENT", scheduleStoppedAt: "2026-04-01",
      rounds: [{ ...project.rounds[0], submittedAt: "2026-04-01" }] };
    expect([...proposalQuarters(submitted, anchor, today)]).toEqual([q1, q1 + 1]);
  });

  it("retains historical submissions after a later round starts without counting idle quarters", () => {
    const later = { ...project, status: "NOT_STARTED", currentRoundIndex: 2, rounds: [
      { ...project.rounds[0], submittedAt: "2026-04-02" },
      { roundIndex: 2, startDate: "2026-10-05", deliveryDate: "2026-12-01", submittedAt: null }
    ] };
    expect([...proposalQuarters(later, anchor, new Date(2026, 10, 1))]).toEqual([q1, q1 + 1, q1 + 3]);
  });

  it("keeps elapsed design schedule for a delayed project without indefinite carry", () => {
    const delayed = { ...project, status: "DELAYED", scheduleItems: [{ roundIndex: 1, date: "2026-04-02" }] };
    expect([...proposalQuarters(delayed, anchor, new Date(2026, 7, 1))]).toEqual([q1, q1 + 1]);
  });

  it("counts each project once in the annual view even when both overlap Q1 and Q2", () => {
    const rows = ["one", "two"].map(id => ({ id, quarters: proposalQuarters(project, anchor, today) }));
    const count = (...quarters: number[]) => rows.filter(row => quarters.some(q => row.quarters.has(q))).length;
    expect([count(q1), count(q1 + 1), count(q1, q1 + 1, q1 + 2, q1 + 3)]).toEqual([2, 2, 2]);
  });

  it("includes separate rounds without filling the idle gap between them", () => {
    const quarters = proposalQuarters({ ...project, currentRoundIndex: 2, rounds: [
      { ...project.rounds[0], submittedAt: "2026-03-31" },
      { roundIndex: 2, startDate: "2026-07-06", deliveryDate: "2026-07-09", submittedAt: null }
    ] }, anchor, new Date(2026, 6, 7));
    expect([...quarters]).toEqual([q1, q1 + 2]);
  });
});
