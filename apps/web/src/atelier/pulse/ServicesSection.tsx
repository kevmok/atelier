import { T, useGT, useLocale, useMessages } from "gt-react";

import type { QueueConnection } from "../queue/store";
import type { PulseService } from "./model";
import type { PulseView } from "./poller";
import {
  formatLatency,
  serviceHost,
  serviceLatencyMs,
  serviceTone,
  servicesTone,
  type PulseTone,
} from "./pulse.logic";
import {
  ago,
  PulseRow,
  PulseRows,
  PulseSection,
  PulseState,
  PulseStatus,
  UnknownReason,
  useNowMs,
} from "./PulseRow";

function ServiceRow({ service, locale }: { service: PulseService; locale: string }) {
  const gt = useGT();
  const tone = serviceTone(service);
  // A failed check shows no latency: its time is how long it took to fail.
  const latency = formatLatency(serviceLatencyMs(service), locale);
  const detail = [latency, service.detail, serviceHost(service.url)].filter(Boolean).join(" · ");
  return (
    <PulseRow
      label={service.name}
      name={service.name}
      detail={detail || null}
      status={
        <PulseStatus tone={tone}>
          {tone === "ok" ? gt`Up` : tone === "down" ? gt`Down` : gt({ context: "status" })`Unknown`}
        </PulseStatus>
      }
    />
  );
}

function LiveUpdatesRow({ connection }: { connection: QueueConnection }) {
  const gt = useGT();
  const tone: PulseTone =
    connection === "online" ? "ok" : connection === "connecting" ? "running" : "down";
  return (
    <PulseRow
      label={gt`Live updates`}
      name={gt`Live updates`}
      detail={
        connection === "online"
          ? gt`Queue events are streaming.`
          : connection === "connecting"
            ? gt`Connecting to the queue…`
            : gt`Queue offline. Retrying.`
      }
      status={
        <PulseStatus tone={tone}>
          {connection === "online"
            ? gt`Connected`
            : connection === "connecting"
              ? gt`Connecting`
              : gt`Offline`}
        </PulseStatus>
      }
    />
  );
}

export function ServicesSection({
  pulse,
  connection,
}: {
  pulse: PulseView;
  connection: QueueConnection;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const nowMs = useNowMs();
  const result = pulse.result;
  const services = result?.kind === "ok" ? result.snapshot.services : null;
  const tone = services === null ? "unknown" : servicesTone(services);
  const down = services?.filter((service) => serviceTone(service) === "down").length ?? 0;
  const checked =
    pulse.fetchedAt === null ? null : ago(new Date(pulse.fetchedAt).toISOString(), nowMs, resolve);
  // The card already says "Services unknown" when there is no list.
  const state =
    services === null || services.length === 0
      ? null
      : tone === "ok"
        ? gt`All up`
        : tone === "down"
          ? gt`${{ count: down }} down`
          : gt({ context: "status" })`Unknown`;

  return (
    <PulseSection
      title={gt`Services`}
      meta={[state, checked ? gt`checked ${{ when: checked }}` : null].filter(Boolean).join(" · ")}
    >
      {result === null ? (
        <PulseState title={<T>Checking services…</T>} />
      ) : result.kind === "unknown" ? (
        <PulseState
          title={<T>Services unknown</T>}
          detail={<UnknownReason reason={result.reason} />}
        />
      ) : services === null || services.length === 0 ? (
        <PulseState
          title={<T>Services unknown</T>}
          detail={gt`The queue server listed no services.`}
        />
      ) : null}
      <PulseRows>
        {services?.map((service) => (
          <ServiceRow key={service.name} service={service} locale={locale} />
        ))}
        <LiveUpdatesRow connection={connection} />
      </PulseRows>
    </PulseSection>
  );
}
