import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { FileIcon, FolderIcon, ListTodoIcon } from "lucide-react";
import { useStore } from "zustand";
import type { CommandPaletteActionItem } from "~/components/CommandPalette.logic";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useFixtureRoute } from "./useFixtureRoute";
import { useLiveQueueStore } from "./queue/liveQueue";
import { visibleCards } from "./queue/store";
import { useLiveSpacesStore } from "./spaces/store";
import { useSpaceFolderListings } from "./spaces/files/liveFolders";
import { normalizeSpaceFolders } from "./spaces/files/fileTypes.logic";

export function useAtelierActions(query: string): CommandPaletteActionItem[] {
  const navigate = useNavigate();
  const gt = useGT();
  const sample = useFixtureRoute();
  const queue = useLiveQueueStore();
  const cards = useStore(queue, (s) => s.cards);
  const hidden = useStore(queue, (s) => s.hidden);
  const spaces = useStore(useLiveSpacesStore(), (s) => s.spaces);
  const folders =
    !sample && query.trim().length >= 2
      ? normalizeSpaceFolders(spaces.flatMap((s) => s.folders))
      : [];
  const { listings } = useSpaceFolderListings(usePrimaryEnvironmentId(), folders);
  if (sample || !query.trim()) return [];
  const actions: CommandPaletteActionItem[] = [];
  for (const space of spaces) {
    if (space.status === "dropped") continue;
    actions.push({
      kind: "action",
      value: "atelier-space:" + space.id,
      title: space.name,
      description: gt`Project`,
      searchTerms: [space.name, "space", "project"],
      icon: <FolderIcon className="size-4" />,
      run: async () => {
        await navigate({ to: "/spaces/$spaceId", params: { spaceId: space.id } });
      },
    });
  }
  for (const card of visibleCards(cards, hidden)) {
    const name = spaces.find((s) => s.id === card.space_id)?.name;
    actions.push({
      kind: "action",
      value: "atelier-card:" + card.id,
      title: card.title,
      description: name ?? gt`Home card`,
      searchTerms: [card.title, name ?? "", "card"],
      icon: <ListTodoIcon className="size-4" />,
      run: async () => {
        await navigate({ to: "/home", search: { card: card.id } });
      },
    });
  }
  const terms = query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "file");
  const seen = new Set<string>();
  for (const listing of listings) {
    if (listing.status !== "ready") continue;
    const space = spaces.find((s) => normalizeSpaceFolders(s.folders).includes(listing.folder));
    if (!space) continue;
    for (const file of listing.files) {
      if (seen.size >= 50) return actions;
      if (seen.has(file.absolutePath)) continue;
      const search = (file.name + " " + space.name).toLowerCase();
      if (!terms.every((term) => search.includes(term))) continue;
      seen.add(file.absolutePath);
      actions.push({
        kind: "action",
        value: "atelier-file:" + file.absolutePath,
        title: file.name,
        description: space.name,
        searchTerms: [file.name, space.name, "file"],
        icon: <FileIcon className="size-4" />,
        run: async () => {
          await navigate({
            to: "/spaces/$spaceId",
            params: { spaceId: space.id },
            search: { tab: "files", file: file.absolutePath },
          });
        },
      });
    }
  }
  return actions;
}
