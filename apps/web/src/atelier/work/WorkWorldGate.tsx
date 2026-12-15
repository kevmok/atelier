import type { ReactNode } from "react";

import { useRouteFixtureWorkWorld } from "./fixtures";
import { useFixtureRoute, useLiveWorkWorld, useProvidedWorkWorld, type WorkWorld } from "./world";

type RenderWorld = (world: WorkWorld) => ReactNode;

function LiveWorld({ render }: { render: RenderWorld }) {
  return render(useLiveWorkWorld());
}

function RouteFixtureWorld({ render }: { render: RenderWorld }) {
  return render(useRouteFixtureWorkWorld());
}

/**
 * Picks the world for a dialog: a provided one (tests), sample data on `?fixtures=1`, else the
 * running app. Mounted only while a dialog is open, so closed cards hold no subscriptions.
 */
export function WorkWorldGate({ render }: { render: RenderWorld }) {
  const provided = useProvidedWorkWorld();
  const fixtures = useFixtureRoute();
  if (provided !== null) return render(provided);
  return fixtures ? <RouteFixtureWorld render={render} /> : <LiveWorld render={render} />;
}
