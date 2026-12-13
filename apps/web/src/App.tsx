import { useQuery } from "@tanstack/react-query";
import { fetchHealth } from "./api/health";

export function App() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    // Poll, so stopping PostgreSQL visibly flips the page without a reload.
    refetchInterval: 5000,
    // Fail fast: this page exists to show a problem, not to hide it behind retries.
    retry: false,
  });

  return (
    <main>
      <h1>Marquee</h1>
      <p className="subtitle">Event ticketing platform</p>

      <section aria-labelledby="api-status-heading">
        <h2 id="api-status-heading">API status</h2>

        {health.isPending && <p role="status">Checking…</p>}

        {health.isError && (
          <p role="alert" className="badge badge-down">
            API unreachable: {health.error.message}
          </p>
        )}

        {health.isSuccess && (
          <div role="status">
            <p className={`badge ${health.data.status === "ok" ? "badge-up" : "badge-down"}`}>
              {health.data.status === "ok" ? "All systems operational" : "Degraded"}
            </p>
            <dl>
              <dt>Version</dt>
              <dd>{health.data.version}</dd>
              <dt>Commit</dt>
              <dd>{health.data.commit}</dd>
              <dt>Uptime</dt>
              <dd>{health.data.uptimeSeconds}s</dd>
              {Object.entries(health.data.checks).map(([name, check]) => (
                <div key={name} className="check">
                  <dt>{name}</dt>
                  <dd>
                    {check.status} ({check.latencyMs} ms)
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </section>
    </main>
  );
}
