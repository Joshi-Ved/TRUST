/** npm run lake:export: writes creators, posts and escrow events to .data/lake/raw/ as input for services/spark. */
import { exportRaw } from "../lib/server/lake";

exportRaw().then(
  (dir) => {
    console.log(`Wrote creators, posts and escrow_events to ${dir}`);
    process.exit(0);
  },
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
