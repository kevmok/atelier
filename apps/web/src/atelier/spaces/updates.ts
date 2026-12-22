import { Atom } from "effect/reactivity";

import { onLiveSpaceUpdated } from "../queue/liveQueue";

// Counts the `space.updated` events the queue's shared connection reports while a view that reads
// one project's details is open. It subscribes once: a reader that re-subscribed on every event
// would add itself to the listener set the event is still walking, and run forever.
export const spaceUpdatesAtom = Atom.make((get) => {
  let count = 0;
  get.addFinalizer(onLiveSpaceUpdated(() => get.setSelf(++count)));
  return count;
}).pipe(Atom.withLabel("atelier-space-updates"));
