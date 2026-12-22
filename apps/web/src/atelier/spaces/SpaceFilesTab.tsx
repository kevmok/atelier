import { useSearch } from "@tanstack/react-router";
import { T } from "gt-react";
import { FolderPlusIcon } from "lucide-react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { normalizeSpaceFolders } from "./files/fileTypes.logic";
import { useSpaceFolderListings } from "./files/liveFolders";
import { SpaceFilesBrowser } from "./files/SpaceFilesBrowser";

export interface SpaceFilesTabProps {
  /** Absolute host folders that belong to the Space. */
  readonly folders: readonly string[];
}

export function SpaceFilesTab(props: SpaceFilesTabProps) {
  const folders = normalizeSpaceFolders(props.folders);
  if (folders.length === 0) return <SpaceFilesEmpty />;
  return <LiveSpaceFiles folders={folders} />;
}

function LiveSpaceFiles(props: { readonly folders: ReadonlyArray<string> }) {
  // The folders are paths on this machine, which the primary environment's server reads.
  const { file } = useSearch({ strict: false });
  const environmentId = usePrimaryEnvironmentId();
  const { listings, refresh } = useSpaceFolderListings(environmentId, props.folders);
  return (
    <SpaceFilesBrowser
      key={file}
      initialPath={file}
      listings={listings}
      environmentId={environmentId}
      onRefresh={refresh}
    />
  );
}

function SpaceFilesEmpty() {
  return (
    <div className="rounded-2xl border border-border/70 bg-card">
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderPlusIcon aria-hidden />
          </EmptyMedia>
          <EmptyTitle>
            <T>No folders yet</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>Add folders in Edit project to see their files here.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}
