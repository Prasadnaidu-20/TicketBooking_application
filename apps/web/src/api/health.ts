// Mirrors the response of GET /health (docs/API.md). Written by hand for now; when the shared
// contracts package exists, this type will be inferred from the same Zod schema the API uses.
export interface HealthResponse {
  status: "ok" | "unavailable";
  version: string;
  commit: string;
  uptimeSeconds: number;
  checks: Record<string, { status: "up" | "down"; latencyMs: number }>;
}

export async function fetchHealth(signal: AbortSignal): Promise<HealthResponse> {
  const response = await fetch("/api/health", { signal });

  // 503 is a real answer ("running, but a dependency is down") with the same body shape.
  // Anything else means we did not reach the API at all (for example the proxy's 502 when
  // nothing listens on the API port), so that is an error.
  if (response.status !== 200 && response.status !== 503) {
    throw new Error(`Could not reach the API (HTTP ${response.status})`);
  }

  return (await response.json()) as HealthResponse;
}
