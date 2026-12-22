import { useFixtureRoute } from "../useFixtureRoute";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LoaderCircleIcon, ZapIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useSidebarMobile } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useDesk, type DeskState } from "../desk/desk";

/** Raised on the frame: the Desk button and T3's icon buttons beside it read as one row. */
const FRAME_CONTROL_SURFACE = "border border-sidebar-border bg-frame-control shadow-xs/5";

/** Frames T3's project and new-thread icon buttons when they sit beside Desk, so the row matches. */
export function SidebarFrameControl({ children }: { children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg",
        FRAME_CONTROL_SURFACE,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Opens Desk, the user's always-on assistant thread, or starts it the first time. While Desk is
 * loading or the queue is offline the button stays focusable and says why in a tooltip.
 */
export function SidebarDeskButton() {
  const gt = useGT();
  return useFixtureRoute() ? (
    <span className="min-w-0 truncate px-2 text-sm text-sidebar-muted-foreground">{gt`Atelier demo`}</span>
  ) : (
    <LiveSidebarDeskButton />
  );
}

function LiveSidebarDeskButton() {
  return <DeskButton desk={useDesk()} />;
}

/** The button for a given state of Desk. */
export function DeskButton({ desk }: { desk: DeskState }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [starting, setStarting] = useState(false);

  const open = (ref: ScopedThreadRef) => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };

  const reason = starting
    ? gt`Starting Desk…`
    : desk.status === "loading"
      ? gt`Desk is loading…`
      : desk.status === "offline"
        ? gt`Desk keeps its thread in the queue server, which isn't reachable.`
        : null;

  const handleClick = async () => {
    if (reason !== null) return;
    if (desk.status === "ready" && desk.ref !== null) {
      open(desk.ref);
      return;
    }
    setStarting(true);
    try {
      // start() reports its own failures and returns null.
      const ref = await desk.start();
      if (ref !== null) open(ref);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't start Desk`,
        description:
          error instanceof Error ? error.message : gt`Check the connection and try again.`,
      });
    } finally {
      setStarting(false);
    }
  };

  const button = (
    <button
      type="button"
      aria-disabled={reason !== null || undefined}
      onClick={() => void handleClick()}
      className={cn(
        "flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium text-sidebar-foreground select-none",
        FRAME_CONTROL_SURFACE,
        "hover:bg-frame-control-hover",
        "transition duration-150 ease-out active:scale-98 motion-reduce:transition-none motion-reduce:active:scale-100",
        "outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset",
        "aria-disabled:cursor-default aria-disabled:text-sidebar-muted-foreground aria-disabled:active:scale-100",
      )}
    >
      {starting || desk.status === "loading" ? (
        <LoaderCircleIcon
          aria-hidden
          className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
        />
      ) : (
        <ZapIcon aria-hidden className="size-3.5 shrink-0 fill-current text-warning" />
      )}
      <span className="truncate">{gt({
        context: "name of the user's assistant thread",
      })`Desk`}</span>
    </button>
  );

  // Always wrapped, so the button keeps focus when the reason comes and goes.
  return (
    <Tooltip disabled={reason === null}>
      <TooltipTrigger render={button} />
      <TooltipPopup side="bottom">{reason}</TooltipPopup>
    </Tooltip>
  );
}
