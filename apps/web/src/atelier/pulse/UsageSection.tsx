import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { T, useGT, useLocale } from "gt-react";

import { cn } from "../../lib/utils";
import { limitTone } from "./pulse.logic";
import {
  DetailLine,
  Figure,
  FigureRow,
  PulseFold,
  PulseRow,
  PulseRows,
  PulseSection,
  PulseState,
} from "./PulseRow";
import type { PulseLimitWindow, PulseUsage } from "./types";

/** One limit window as a quiet bar: its name and what's left above a thin track. */
function LimitMeter({ window }: { window: PulseLimitWindow }) {
  const gt = useGT();
  const tone = limitTone(window.remainingPercent);
  const percent = Math.max(0, Math.min(100, window.remainingPercent));
  const left = gt`${{ percent: window.remainingPercent }}% left`;
  return (
    <div
      role="meter"
      aria-label={window.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={left}
      className="flex w-32 shrink-0 flex-col gap-1.5"
    >
      <div className="flex items-baseline justify-between gap-2 text-meta">
        <span className="min-w-0 truncate text-muted-foreground">{window.label}</span>
        <span
          className={cn(
            "shrink-0 tabular-nums",
            tone === "down"
              ? "text-destructive-foreground"
              : tone === "warn"
                ? "text-attention"
                : "text-foreground",
          )}
        >
          {gt`${{ percent: window.remainingPercent }}%`}
        </span>
      </div>
      <span aria-hidden className="relative h-1 overflow-hidden rounded-full bg-accent">
        <span
          className={cn(
            "absolute inset-y-0 start-0 rounded-full",
            tone === "down" ? "bg-error" : tone === "warn" ? "bg-attention" : "bg-foreground/40",
          )}
          style={{ width: `${percent}%` }}
        />
      </span>
    </div>
  );
}

export function UsageSection({ usage }: { usage: PulseUsage }) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <PulseSection title={gt`Usage`} meta={gt`Today and the last 7 days`}>
      {usage.status === "loading" ? (
        <PulseState title={<T>Loading usage…</T>} />
      ) : usage.status === "unavailable" ? (
        <PulseState title={<T>Usage unavailable</T>} detail={gt`No environment reported usage.`} />
      ) : (
        <>
          <FigureRow columns={4}>
            <Figure label={gt`Spend today`} value={formatUsd(usage.today?.costUsd ?? 0, locale)} />
            <Figure label={gt`Spend, 7 days`} value={formatUsd(usage.week?.costUsd ?? 0, locale)} />
            <Figure
              label={gt`Tokens today`}
              value={formatTokens(usage.today?.totalTokens ?? 0, locale)}
            />
            <Figure
              label={gt`Tokens, 7 days`}
              value={formatTokens(usage.week?.totalTokens ?? 0, locale)}
            />
          </FigureRow>
          {usage.limits.length > 0 ? (
            <div className="border-t border-border/70">
              <PulseRows>
                {usage.limits.map((pool) => (
                  <PulseRow
                    key={pool.id}
                    label={gt`${{ provider: pool.label }} limits`}
                    name={pool.label}
                    detail={
                      pool.windows.length === 0
                        ? gt`No limits reported.`
                        : pool.windows
                            .map((window) =>
                              window.resets ? `${window.label} ${window.resets}` : null,
                            )
                            .filter(Boolean)
                            .join(" · ") || null
                    }
                    status={
                      pool.windows.length > 0 ? (
                        <div className="flex items-center gap-5">
                          {pool.windows.map((window) => (
                            <LimitMeter key={window.id} window={window} />
                          ))}
                        </div>
                      ) : null
                    }
                  />
                ))}
              </PulseRows>
            </div>
          ) : null}
          {usage.providers.length > 0 ? (
            <PulseFold
              label={gt`Spend by provider`}
              title={<T>By provider</T>}
              summary={usage.providers
                .map((provider) => `${provider.label} ${formatUsd(provider.costUsd, locale)}`)
                .join(" · ")}
            >
              {usage.providers.map((provider) => (
                <DetailLine key={provider.id} label={provider.label}>
                  <span className="tabular-nums">
                    {gt`${{ cost: formatUsd(provider.costUsd, locale) }} · ${{ tokens: formatTokens(provider.totalTokens, locale) }} tokens`}
                  </span>
                </DetailLine>
              ))}
            </PulseFold>
          ) : null}
        </>
      )}
    </PulseSection>
  );
}
