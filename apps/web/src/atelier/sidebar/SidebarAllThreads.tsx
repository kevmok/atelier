import { useFixtureRoute } from "../useFixtureRoute";
import * as Schema from "effect/Schema";
import { T } from "gt-react";

import { CollapsibleSectionHeader } from "../../components/ui/collapsible-section-header";
import { useLocalStorage } from "../../hooks/useLocalStorage";

const EXPANDED_KEY = "atelier:sidebar-all-threads-expanded";

/**
 * Whether T3's own project and thread list shows under "All threads". Closed by default. The
 * sidebar hides the list instead of unmounting it, so T3's shortcuts and row state keep working.
 */
export function useAllThreadsExpanded() {
  const key = useFixtureRoute() ? EXPANDED_KEY + ":sample" : EXPANDED_KEY;
  return useLocalStorage(key, false, Schema.Boolean);
}

/** The "All threads" header at the bottom of the sidebar; T3's list follows it when open. */
export function SidebarAllThreadsHeader() {
  const [expanded, setExpanded] = useAllThreadsExpanded();
  return (
    <div className="mx-0.5 mt-1 border-t border-sidebar-border/70 pt-2">
      <CollapsibleSectionHeader expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        <T>All threads</T>
      </CollapsibleSectionHeader>
    </div>
  );
}
