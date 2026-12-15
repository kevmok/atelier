import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";

import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../../components/settings/settingsLayout";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProject } from "../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { defaultModelSelection } from "./launch.logic";
import type { ModelFieldProps } from "./world";

/** T3's provider and model picker, showing the project's new-thread default until the user picks. */
export function LiveModelField({ project, value, onChange, disabled }: ModelFieldProps) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(project.environmentId);
  const projectId = ProjectId.make(project.id);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const projectRow = useProject({ environmentId, projectId });
  const stickyProvider = useComposerDraftStore((state) => state.stickyActiveProvider);
  const stickyByProvider = useComposerDraftStore((state) => state.stickyModelSelectionByProvider);
  const nowMinute = useNowMinute();
  const shown =
    value ??
    defaultModelSelection({
      settings,
      providers,
      projectId,
      project: projectRow,
      sticky: { provider: stickyProvider, byProvider: stickyByProvider },
      now: Date.parse(`${nowMinute}:00.000Z`),
    });
  if (shown === null) {
    return (
      <p className="flex h-8 items-center text-xs text-muted-foreground">
        <T>No provider is ready in this project.</T>
      </p>
    );
  }
  return (
    <ProviderModelPicker
      environmentId={environmentId}
      activeInstanceId={shown.instanceId}
      model={shown.model}
      lockedProvider={null}
      instanceEntries={providerInstanceEntriesFor(providers, settings, projectId)}
      modelOptionsByInstance={getCustomModelOptionsByInstance(
        settings,
        providers,
        shown.instanceId,
        shown.model,
      )}
      isComposerOwned={false}
      disabled={disabled === true}
      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
      triggerAriaLabel={gt`Model`}
      onInstanceModelChange={(instanceId, model) => {
        if (instanceId === shown.instanceId && model === shown.model) return;
        onChange(createModelSelection(instanceId, model));
      }}
    />
  );
}
