// SPDX-License-Identifier: Apache-2.0
//
// Node-only JSON file persistence for the FARGO store order registry
// (hackathon-speed alternative to SQLite/PostgreSQL; swap via OrderPersistence).

import fs from "node:fs";
import path from "node:path";
import type { OrderPersistence, StoreOrder } from "./store.js";

export function createJsonFilePersistence(filePath: string): OrderPersistence {
  const resolved = path.resolve(filePath);
  return {
    load() {
      try {
        const raw = fs.readFileSync(resolved, "utf8");
        const parsed = JSON.parse(raw) as { orders?: StoreOrder[] };
        return Array.isArray(parsed.orders) ? parsed.orders : [];
      } catch {
        return [];
      }
    },
    save(orders) {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      const tmp = `${resolved}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, orders }, null, 2), "utf8");
      fs.renameSync(tmp, resolved);
    },
  };
}
