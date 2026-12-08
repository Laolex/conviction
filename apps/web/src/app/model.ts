// Pure helpers over the room state returned by GET /v1/rooms/:id/state.
import { short } from "../api";

export const latest = (t: any) => t.revisions[t.revisions.length - 1];
export const activeAssumptions = (t: any) => (t.assumptions ?? []).filter((a: any) => !a.withdrawn_in_rev);
export const isLive = (x: any) => !x.retracted_at;
export const member = (s: any, uid?: string | null) => s.members.find((x: any) => x.user_id === uid);
export const who = (s: any, uid?: string | null, wallet?: string | null) => member(s, uid)?.display_name ?? short(wallet ?? "");
export const challengesOn = (s: any, kind: string, id: string) => s.challenges.filter((c: any) => c.target_kind === kind && c.target_id === id);
export const isOpen = (c: any) => !c.withdrawn_at && !c.closed_at;

/** Display fallback only (older snapshots without the server's engine-computed probability_yes). */
export function probOf(decoded: any) {
  const x = Number(decoded.reserve_yes), y = Number(decoded.reserve_no), L = Number(decoded.l_zero) * Math.sqrt(Math.max(decoded.end_ts - decoded.last_accrual_ts, 1));
  const z = (y - x) / L;
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return String(z > 0 ? 1 - p : p);
}
export const snapP = (x: any) => Number(x.probability_yes ?? probOf(x.decoded));

export const evLabel = (e: any) => `${e.type.replace(/_/g, " ")}${e.payload?.title ? ` · ${e.payload.title}` : ""}${e.payload?.kind ? ` · ${e.payload.kind}` : ""}`;

export function journeySteps(s: any): [string, boolean, string][] {
  return [
    ["Two participants", s.members.filter((m: any) => m.status === "active").length >= 2, "Invite a second person with the Invite button."],
    ["Shared snapshot", s.snapshots.length > 0, "Capture a snapshot so both of you reason from the same observed state."],
    ["YES thesis", s.theses.some((t: any) => t.side === "YES" && isLive(t)), "Someone argues YES."],
    ["NO thesis", s.theses.some((t: any) => t.side === "NO" && isLive(t)), "Someone argues NO."],
    ["Evidence", s.evidence.some(isLive), "Add sourced, observed or claim evidence."],
    ["A challenge", s.challenges.length > 0, "Challenge an assumption or dispute evidence."],
    ["Competing scenarios", s.scenarios.length >= 2, "Run at least two scenarios from the snapshot in the Scenario Lab."],
  ];
}

export const dirLabel: Record<string, string> = { usdcToYes: "buy YES with mUSDC", usdcToNo: "buy NO with mUSDC", yesToUsdc: "sell YES for mUSDC", noToUsdc: "sell NO for mUSDC", yesToNo: "swap YES → NO", noToYes: "swap NO → YES" };
export const evKind: Record<string, { label: string; tone: "green" | "blue" | "amber" }> = {
  observed: { label: "OBSERVED", tone: "green" }, sourced: { label: "SOURCED", tone: "blue" }, claim: { label: "CLAIM", tone: "amber" },
};
