import type { ClaudeCacheObservation } from "@moss/contracts";
import { assessClaudeCache } from "@moss/shared/claudeCache";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

export function ClaudeCacheDetails({
  observation,
  nowMs,
}: {
  observation: ClaudeCacheObservation | undefined;
  nowMs: number;
}) {
  const gt = useGT();

  const assessment = assessClaudeCache(observation, nowMs);
  const label =
    assessment.state === "likely-warm"
      ? "Likely warm"
      : assessment.state === "likely-expired"
        ? "Likely expired"
        : m(msg("Unknown"));
  const usage = observation?.lastRequest;

  return (
    <div className="space-y-1.5 border-t border-border/50 pt-2 text-ui leading-snug text-muted-foreground">
      <div className="font-medium text-foreground">
        <T>Claude prompt cache:</T> {label}
      </div>
      {observation?.ttlSeconds !== undefined ? (
        <div>
          {gt("Observed lifetime: {value}{cacheDuration}", {
            value:
              observation.partialTtlSeconds !== undefined
                ? `${formatCacheDuration(observation.partialTtlSeconds)} to `
                : "",
            cacheDuration: formatCacheDuration(observation.ttlSeconds),
          })}
        </div>
      ) : (
        <div>
          <T>Cache lifetime is unavailable.</T>
        </div>
      )}
      {assessment.idleSeconds !== undefined ? (
        <div>
          {gt("Last response: {cacheDuration} ago", {
            cacheDuration: formatCacheDuration(assessment.idleSeconds),
          })}
        </div>
      ) : null}
      {assessment.state === "likely-expired" && observation?.contextTokens !== undefined ? (
        <p className="max-w-72 leading-relaxed">
          <T>The next request may reprocess about</T>{" "}
          {formatContextWindowTokens(observation.contextTokens)} tokens.
        </p>
      ) : null}
      {usage ? (
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
          <dt>
            <T>Last request · cache read</T>
          </dt>
          <dd className="text-right tabular-nums">
            {formatCacheTokens(usage.cacheReadInputTokens)}
          </dd>
          <dt>
            <T>Cache written</T>
          </dt>
          <dd className="text-right tabular-nums">
            {formatCacheTokens(usage.cacheCreationInputTokens)}
          </dd>
          <dt>
            <T>Input outside cache</T>
          </dt>
          <dd className="text-right tabular-nums">{formatCacheTokens(usage.inputTokens)}</dd>
        </dl>
      ) : null}
      <p className="max-w-72 leading-relaxed">
        <T>Cache state is estimated. It does not measure your plan's remaining usage.</T>
      </p>
    </div>
  );
}

function formatCacheTokens(value: number | undefined): string {
  return value === undefined ? m(msg("Unavailable")) : `${formatContextWindowTokens(value)} tokens`;
}

export function formatCacheDuration(seconds: number): string {
  if (seconds < 60) return "less than a minute";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours} ${hours === 1 ? "hour" : "hours"}${remainingMinutes > 0 ? ` ${remainingMinutes} min` : ""}`;
}
