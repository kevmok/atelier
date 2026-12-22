import { profile } from "../profile";
import { useFixtureRoute } from "../useFixtureRoute";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ActivityIcon, HouseIcon, LayoutGridIcon, type LucideIcon } from "lucide-react";

import { useSidebarMobile } from "../../components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { SHOW_NEEDS } from "../home/home.logic";
import { isNavItemSelected, type SidebarNavItem } from "./sidebar.logic";

/** One sidebar row: Atelier's nav, Needs me and Spaces share its hover, focus and press. */
export const SIDEBAR_ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center rounded-lg text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset";

const ITEMS: ReadonlyArray<{ id: SidebarNavItem; href: string; icon: LucideIcon }> = [
  { id: "home", href: "/home", icon: HouseIcon },
  { id: "spaces", href: "/spaces", icon: LayoutGridIcon },
  { id: "pulse", href: "/pulse", icon: ActivityIcon },
];

/** Home, Spaces and Pulse. The page you're on is filled. */
export function SidebarNav({ needsCount = 0 }: { needsCount?: number }) {
  const gt = useGT();
  const navigate = useNavigate();
  const keepSamples = useFixtureRoute() && !profile.demo;
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const labels: Record<SidebarNavItem, string> = {
    home: gt({ context: "sidebar link to the Atelier Home page" })`Home`,
    spaces: gt({ context: "sidebar link to the list of projects" })`Projects`,
    pulse: gt({ context: "sidebar link to the Pulse status page" })`Pulse`,
  };
  return (
    <nav aria-label={gt`Atelier`} className="mt-2">
      <ul className="flex flex-col gap-px">
        {ITEMS.map(({ id, href, icon: Icon }) => {
          const selected = isNavItemSelected(id, pathname);
          const showCount = id === "home" && needsCount > 0;
          const button = (
            <button
              type="button"
              aria-current={selected ? "page" : undefined}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                if (id === "home") window.dispatchEvent(new Event(SHOW_NEEDS));
                // An href, so the Spaces index needs no generated route type to link here.
                void navigate({ href: keepSamples ? `${href}?fixtures=1` : href });
              }}
              className={cn(
                SIDEBAR_ROW_CLASS,
                "h-8 gap-2.5 px-2",
                selected && "bg-frame-selected hover:bg-frame-selected",
              )}
            >
              <Icon
                aria-hidden
                className={cn(
                  "size-4 shrink-0",
                  selected ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
                )}
              />
              <span className="truncate">{labels[id]}</span>
              {showCount ? (
                <span className="ms-auto inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-attention px-1.5 text-xs font-semibold text-black tabular-nums">
                  <span className="sr-only">
                    {gt`Needs you`} {needsCount}
                  </span>
                  <span aria-hidden>{needsCount > 99 ? "99+" : needsCount}</span>
                </span>
              ) : null}
            </button>
          );
          return (
            <li key={id} className="list-none">
              {id === "home" ? (
                <Tooltip disabled={!showCount}>
                  <TooltipTrigger render={button} />
                  <TooltipPopup side="right">{gt`Open Needs you`}</TooltipPopup>
                </Tooltip>
              ) : (
                button
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
