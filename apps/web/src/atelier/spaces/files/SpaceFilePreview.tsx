import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AssetResource, EnvironmentId } from "@t3tools/contracts";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import { useGT, useMessages } from "gt-react";
import { FolderOpenIcon, SquarePenIcon } from "lucide-react";
import { useState } from "react";

import { AttachmentFilePreview } from "~/components/files/AttachmentFilePreview";
import { FileSurfaceAction } from "~/components/files/fileSurfaceChrome";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { useOpenInPreferredEditor } from "~/editorPreferences";
import { useFileContextMenu } from "~/fileContextMenu";
import { primaryServerConfigAtom } from "~/state/server";
import { displayHostPath, fileExtension, joinFolderPath, type SpaceFile } from "./fileTypes.logic";

/**
 * The asset T3 serves the file through. The server previews an absolute host path inline only
 * for the types it can render in a frame or media element; anything else (text, markdown, CSV)
 * has to be asked for as a download, which the previewer then reads as text.
 */
export function spaceFileAssetResource(
  file: SpaceFile,
): Extract<AssetResource, { _tag: "draft-workspace-file" }> {
  const extension = fileExtension(file.name);
  const inline = extension !== "" && hostPreviewMimeTypeFromExtension(`.${extension}`) !== null;
  return {
    _tag: "draft-workspace-file",
    cwd: file.folder,
    path: file.absolutePath,
    ...(inline ? {} : { disposition: "attachment" as const }),
  };
}

export function SpaceFilePreview(props: {
  readonly file: SpaceFile;
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const { file, environmentId } = props;
  const gt = useGT();
  const resolve = useMessages();
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const availableEditors = useAtomValue(primaryServerConfigAtom)?.availableEditors ?? [];
  const openInEditor = useOpenInPreferredEditor(environmentId, availableEditors);
  const fileContextMenu = useFileContextMenu(environmentId);
  const revealLabel = fileContextMenu.capabilities.revealLabel;
  const extension = fileExtension(file.name);
  // Rebuilt only when the file changes: the previewer keys its URL request on this object.
  const [asset, setAsset] = useState(() => ({
    path: file.absolutePath,
    value: { environmentId, resource: spaceFileAssetResource(file) },
  }));
  if (asset.path !== file.absolutePath) {
    setAsset({
      path: file.absolutePath,
      value: { environmentId, resource: spaceFileAssetResource(file) },
    });
  }

  const openFile = () => {
    void openInEditor(file.absolutePath, { exactPath: true }).then((result) => {
      if (result._tag === "Success") return;
      toastManager.add({
        type: "error",
        title: gt`Unable to open the file`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), resolve) ?? file.absolutePath,
      });
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-14 shrink-0 items-center gap-2 bg-accent/40 ps-4 pe-2">
        {extension !== "" ? (
          <span className="inline-flex h-5.5 shrink-0 items-center rounded-md border border-border px-1.5 font-mono text-2xs text-muted-foreground uppercase">
            {extension}
          </span>
        ) : null}
        {/* The full name and path, which truncate in the list and here. */}
        <SharedTooltipTrigger
          render={<div className="flex min-w-0 flex-1 flex-col gap-0.5" />}
          label={file.absolutePath}
          variant="path"
        >
          <span className="truncate text-body font-medium text-foreground">{file.name}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">
            {displayHostPath(
              file.directory === "" ? file.folder : joinFolderPath(file.folder, file.directory),
            )}
          </span>
        </SharedTooltipTrigger>
        <FileSurfaceAction label={gt`Open in editor`} onPress={openFile}>
          <SquarePenIcon className="size-3.5" />
        </FileSurfaceAction>
        {revealLabel ? (
          <FileSurfaceAction
            label={revealLabel}
            onPress={() =>
              void fileContextMenu.activate("reveal-in-folder", {
                environmentId,
                filePath: file.relativePath,
                workspaceRoot: file.folder,
              })
            }
          >
            <FolderOpenIcon className="size-3.5" />
          </FileSurfaceAction>
        ) : null}
        {/* The previewer renders its own actions (source toggle, copy, save, close) here. */}
        <div ref={setActionsSlot} className="contents" />
      </div>
      <AttachmentFilePreview
        key={file.absolutePath}
        name={file.name}
        mimeType="application/octet-stream"
        sizeBytes={0}
        asset={asset.value}
        actionsTarget={actionsSlot}
        onClose={props.onClose}
      />
    </div>
  );
}
