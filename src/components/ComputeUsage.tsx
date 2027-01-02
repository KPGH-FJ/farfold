import type { ComputePath } from "../runtime/compute";
import { STRINGS } from "../runtime/strings";
import { hasVerifiedSource, hasWorkspaceReading } from "./useComputeResources";

const S = STRINGS.compute;

function observed(ms: number) {
  const date = new Date(ms);
  return Number.isSafeInteger(ms) && ms > 0 && Number.isFinite(date.getTime())
    ? date.toLocaleString()
    : null;
}

function money(value: number | null, currency: string) {
  if (
    currency !== "USD" ||
    value === null ||
    !Number.isSafeInteger(value) ||
    value < 0
  )
    return S.unknown;
  if (value === 0) return "< USD 0.01";
  const digits = String(value).padStart(3, "0");
  return "USD " + digits.slice(0, -2) + "." + digits.slice(-2);
}

// A single response is reported in tenths of a billionth of a dollar.
// Keep its decimal precision and never include it in account totals.
function inferenceCost(path: ComputePath) {
  const receipt = path.lastInference;
  if (
    !hasVerifiedSource(path) ||
    path.verification?.provider !== "Grok" ||
    !receipt ||
    typeof receipt.usdTicks !== "string" ||
    !/^(?:0|[1-9][0-9]{0,19})$/.test(receipt.usdTicks) ||
    (receipt.usdTicks.length === 20 &&
      receipt.usdTicks > "18446744073709551615") ||
    receipt.observedAtMs > Date.now()
  )
    return null;
  const when = observed(receipt.observedAtMs);
  if (!when) return null;
  const digits = receipt.usdTicks.padStart(11, "0");
  const amount =
    digits.slice(0, -10) +
    "." +
    digits.slice(-10).replace(/0+$/, "").padEnd(2, "0");
  return (
    <p>
      {S.lastInference} · {"USD " + amount} · {when}
      <br />
      {S.individualCharge}
    </p>
  );
}

function usageSource(path: ComputePath) {
  if (hasVerifiedSource(path)) return path.source;
  return hasWorkspaceReading(path) ? path.billingWorkspace : undefined;
}

function usageOf(path: ComputePath) {
  const usage = usageSource(path) && path.usage;
  if (!usage || !observed(usage.observedAtMs)) return S.usageUnknown;
  const used = money(usage.minor, usage.currency);
  return used === S.unknown ? S.usageUnknown : S.usage + " " + used;
}

/** Never sum shared billing reports, mixed windows, or unverified sources. */
export function usageSummary(paths: ComputePath[]) {
  const first = paths[0];
  if (
    first &&
    usageSource(first) &&
    paths.every(
      (path) =>
        path.sourceVerified === first.sourceVerified &&
        path.serviceId === first.serviceId &&
        path.serviceRevision === first.serviceRevision &&
        usageSource(path) === usageSource(first) &&
        path.usage?.observedAtMs === first.usage?.observedAtMs &&
        usageOf(path) === usageOf(first),
    )
  )
    return usageOf(first);
  return paths.some((path) => usageOf(path) !== S.usageUnknown)
    ? S.usageDetails
    : S.usageUnknown;
}

export function ComputeUsage({ path }: { path: ComputePath }) {
  const verified = !!usageSource(path);
  const usage = verified && path.usage;
  const checked =
    verified && path.sourceObservedAtMs && observed(path.sourceObservedAtMs);
  const quota = verified ? (path.quota ?? []) : [];
  return (
    <>
      {hasWorkspaceReading(path) && (
        <p>
          {path.billingWorkspace} · {S.workspaceOnly}
        </p>
      )}
      {usage && observed(usage.observedAtMs) ? (
        <p>
          {usageOf(path)} · {S.remaining}{" "}
          {money(usage.remainingMinor, usage.currency)}
          {" · "}
          {S.observed} {observed(usage.observedAtMs)}
        </p>
      ) : (
        <p>
          {S.usageUnknown}
          {checked ? " · " + S.observed + " " + checked : ""}
        </p>
      )}
      {inferenceCost(path)}
      {quota.length ? (
        quota.map((window, index) => {
          const checked = observed(window.observedAtMs);
          const reset = observed(window.resetAtMs);
          const remaining = window.remaining;
          return (
            <p key={index}>
              {S.remaining}{" "}
              {checked &&
              remaining !== null &&
              Number.isSafeInteger(remaining) &&
              remaining >= 0 &&
              window.unit
                ? String(remaining) + " " + window.unit
                : S.unknown}
              {checked && (
                <>
                  {" "}
                  · {S.observed} {checked}
                </>
              )}
              {" · "}
              {reset ? S.resets + " " + reset : S.resetUnknown}
            </p>
          );
        })
      ) : (
        <p>{S.resetUnknown}</p>
      )}
    </>
  );
}
