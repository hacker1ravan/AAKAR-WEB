import { logger } from "./lib/logger";

// Next.js calls register() on runtime startup and onRequestError() for unexpected server exceptions.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    logger.info("runtime.initialized", {
      otelConfigured: Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()),
      redisConfigured: Boolean(
        (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) ||
          (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) ||
          process.env.REDIS_URL
      ),
    });
  }
}

export async function onRequestError(err: unknown, request: { path: string; method: string }) {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [{ reportError }, { withSpan }] = await Promise.all([
      import("./lib/monitor"),
      import("./lib/telemetry"),
    ]);
    await withSpan(
      `error ${request.method} ${request.path}`,
      { kind: "INTERNAL", attributes: { "http.request.method": request.method, "url.path": request.path } },
      async (span) => {
        span.recordError(err);
        await reportError(err, `${request.method} ${request.path}`);
      }
    );
  }
}
