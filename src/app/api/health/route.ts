import { db } from "@/lib/db";
import { createHealthRepository } from "@/lib/health-repository";
import { log } from "@/lib/log";

const DB_CHECK_TIMEOUT_MS = 2_000;

const NO_STORE = { "Cache-Control": "no-store" };

const health = createHealthRepository(db);

/**
 * Readiness probe for the container orchestrator and load balancer: 200 when the web process can
 * reach PostgreSQL, 503 otherwise. Unauthenticated by design, so the body carries no detail: no
 * version, no host, no error text. The cause goes to the structured log as a fixed code.
 */
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      health.ping(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), DB_CHECK_TIMEOUT_MS);
      }),
    ]);
    return Response.json({ status: "ok" }, { headers: NO_STORE });
  } catch {
    log.error({ event: "health.failed", code: "db_unavailable" });
    return Response.json({ status: "unavailable" }, { status: 503, headers: NO_STORE });
  } finally {
    clearTimeout(timer);
  }
}
