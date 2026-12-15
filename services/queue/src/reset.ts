// DEV ONLY. Wipes cards, dismissals and the learning log; --all also wipes
// Spaces and meetings. Run inside the container:
//   docker compose -f services/docker-compose.yml exec queue node src/reset.ts --yes-delete-cards [--all]
// Open Home pages do not get an SSE event for this; reload them.

import { openDb } from "./db.ts";
import { createStore } from "./store.ts";

const args = new Set(process.argv.slice(2));
if (!args.has("--yes-delete-cards")) {
  console.error(
    "Refusing to run. This deletes every card. Pass --yes-delete-cards (and --all to also delete Spaces).",
  );
  process.exit(2);
}
const dbPath = process.env.QUEUE_DB ?? "queue.db";
const db = openDb(dbPath);
const deleted = createStore({ db }).reset(args.has("--all"));
db.close();
console.log(JSON.stringify({ db: dbPath, deleted }));
