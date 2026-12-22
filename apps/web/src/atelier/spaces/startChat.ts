import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useProjects, useQuietThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import type { CardActionResult } from "../NeedsYouCard";
import { openCapture } from "../work/CaptureDialogHost";
import { useDescribeQueueError } from "../work/fields";
import { useLiveThreadLauncher } from "../work/launcher";
import { defaultProjectKey, deriveTitle } from "../work/work.logic";
import { groupForSpace, toWorkProject } from "../work/world";
import type { LeadAttachment } from "./leadMessage";
import type { Space } from "./model";
import { newChatMessage } from "./projects.logic";
import { useLiveSpacesStore } from "./store";

/** Starts a chat in a project, in the folder its other chats use, and opens it. */
export function useStartChat(open: (ref: ScopedThreadRef) => void) {
  const gt = useGT();
  const describe = useDescribeQueueError();
  const folders = useProjects();
  const threads = useQuietThreadShells();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const store = useLiveSpacesStore();
  const launch = useLiveThreadLauncher();
  return async (
    space: Space,
    text: string,
    attachments: ReadonlyArray<LeadAttachment>,
  ): Promise<CardActionResult> => {
    const projects = folders.filter(({ archivedAt }) => archivedAt == null).map(toWorkProject);
    const key = defaultProjectKey({ projects, space, threads, primaryEnvironmentId });
    const project = projects.find((candidate) => candidate.key === key);
    if (project === undefined) {
      // Nothing says which folder, and the dialog asks. It takes no files.
      if (attachments.length > 0)
        return { ok: false, error: gt`Pick a chat first. A new one needs a folder for files.` };
      openCapture({ text, spaceId: space.id });
      return { ok: false, error: null };
    }
    let group;
    try {
      group = await groupForSpace(store, space);
    } catch (cause) {
      return { ok: false, error: describe(cause) };
    }
    const result = await launch({
      project,
      modelSelection: null,
      group,
      text: newChatMessage(space, text),
      title: deriveTitle(text) || space.name,
      attachments,
    });
    if (!result.ok) return result;
    open(result.ref);
    return { ok: true };
  };
}
