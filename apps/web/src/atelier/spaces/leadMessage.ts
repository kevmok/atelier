// Text plus attachments to a Space's lead thread, the way the composer sends them: images inline
// as data URLs (startTurn persists them), other files through T3's attachment upload queue.

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type ChatAttachment,
  type EnvironmentId,
  type ScopedThreadRef,
  type UploadChatAttachment,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { getMessages, msg, useGT, useMessages } from "gt-react";

import type { ComposerFileAttachment } from "../../composerDraftStore";
import {
  classifyComposerAttachmentFile,
  composerFileAttachmentMimeType,
  environmentFileAttachmentBytes,
  fileAttachmentCapabilityBlockReason,
  normalizeComposerImageFileMimeType,
} from "../../components/chat/composerAttachmentFiles";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
  releaseAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { prepareImageForAttachment, readFileAsDataUrl } from "../../lib/imageCompression";
import { newMessageId, randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShell } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { readPreparedConnection } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import type { CardActionResult } from "../NeedsYouCard";

export interface LeadAttachment {
  readonly id: string;
  readonly kind: "image" | "file";
  readonly name: string;
  readonly sizeBytes: number;
  readonly file: File;
}

export type LeadIntakeError = "unsupported-image" | "empty" | "too-many";

/** Files from a paste, drop or the picker, as attachments; the rest are refused with a reason. */
export function intakeLeadFiles(
  files: ReadonlyArray<File>,
  attached: number,
): { readonly accepted: ReadonlyArray<LeadAttachment>; readonly error: LeadIntakeError | null } {
  const accepted: LeadAttachment[] = [];
  let error: LeadIntakeError | null = null;
  for (const file of files) {
    const kind = classifyComposerAttachmentFile(file);
    if (kind === "unsupported-image") {
      error = "unsupported-image";
      continue;
    }
    if (file.size === 0) {
      error = "empty";
      continue;
    }
    if (attached + accepted.length >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      error = "too-many";
      continue;
    }
    const prepared = kind === "image" ? normalizeComposerImageFileMimeType(file) : file;
    accepted.push({
      id: randomUUID(),
      kind: kind === "image" ? "image" : "file",
      name: prepared.name || (kind === "image" ? "image" : "file"),
      sizeBytes: prepared.size,
      file: prepared,
    });
  }
  return { accepted, error };
}

async function uploadFiles(
  environmentId: EnvironmentId,
  files: ReadonlyArray<ComposerFileAttachment>,
): Promise<ReadonlyArray<ChatAttachment>> {
  if (files.length === 0) return [];
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId) ?? null;
  const blocked = fileAttachmentCapabilityBlockReason({
    files,
    environmentId,
    attachmentUploadsCapabilityKnown: config !== null,
    supportsAttachmentUploads: config !== null,
    maxFileAttachmentBytes: environmentFileAttachmentBytes(
      config,
      readPreparedConnection(environmentId),
    ),
  });
  if (blocked !== null) throw new Error(blocked);
  for (const image of files) startAttachmentUpload({ environmentId, image });
  await awaitAttachmentUploads(files.map((file) => file.id));
  await refreshExpiredAttachmentUploads({ environmentId, images: files });
  const uploaded = getUploadedAttachments({ environmentId, images: files });
  if (uploaded === null) {
    for (const file of files) releaseAttachmentUpload(file.id);
    const m = await getMessages();
    throw new Error(m(msg("A file didn't upload. Try sending again.")));
  }
  return uploaded;
}

/** The attachments for `startTurn`: images compressed and inline, files uploaded first. */
export async function prepareLeadAttachments(
  environmentId: EnvironmentId,
  attachments: ReadonlyArray<LeadAttachment>,
): Promise<ReadonlyArray<ChatAttachment | UploadChatAttachment>> {
  const images = await Promise.all(
    attachments
      .filter((attachment) => attachment.kind === "image")
      .map(async (attachment): Promise<UploadChatAttachment> => {
        const result = await prepareImageForAttachment(
          attachment.file,
          PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
        ).catch(() => ({ ok: false }) as const);
        if (!result.ok) {
          const m = await getMessages();
          throw new Error(
            m(msg`'${{ name: attachment.name }}' is too large or could not be read as an image.`),
          );
        }
        return {
          type: "image",
          name: attachment.name,
          mimeType: result.file.type,
          sizeBytes: result.file.size,
          dataUrl: await readFileAsDataUrl(result.file),
        };
      }),
  );
  const files = await uploadFiles(
    environmentId,
    attachments
      .filter((attachment) => attachment.kind === "file")
      .map((attachment) => ({
        type: "file",
        id: attachment.id,
        name: attachment.name,
        mimeType: composerFileAttachmentMimeType(attachment.file),
        sizeBytes: attachment.sizeBytes,
        file: attachment.file,
      })),
  );
  return [...images, ...files];
}

/**
 * Sends a message to a lead thread, queued behind its run like the composer's queue. Unlike the
 * composer it never declines pending approvals: those are answered on their card.
 */
export function useLeadMessageSender() {
  const gt = useGT();
  const resolve = useMessages();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return async (
    lead: EnvironmentThreadShell,
    text: string,
    attachments: ReadonlyArray<LeadAttachment>,
  ): Promise<CardActionResult> => {
    const ref: ScopedThreadRef = { environmentId: lead.environmentId, threadId: lead.id };
    let prepared: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
    try {
      prepared = await prepareLeadAttachments(ref.environmentId, attachments);
    } catch (cause) {
      return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
    }
    const shell = readThreadShell(ref) ?? lead;
    const result = await startTurn({
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: prepared },
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        dispatchMode: "queue",
        createdAt: new Date().toISOString(),
      },
    });
    if (result._tag === "Success") return { ok: true };
    if (isAtomCommandInterrupted(result)) return { ok: false, error: null };
    return {
      ok: false,
      error:
        thrownErrorMessage(squashAtomCommandFailure(result), resolve) ??
        gt`Failed to send the message.`,
    };
  };
}
