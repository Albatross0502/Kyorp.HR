import type { Router } from "express";

export function createApiRouter(options?: { dbPath?: string }): {
  router: Router;
  db: unknown;
};
