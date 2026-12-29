// Keep credentials out of command arguments, error messages and Docker logs.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function dumpSource(source, run = spawnSync) {
  const url = new URL(source.DATABASE_URL);
  const database = decodeURIComponent(url.pathname.slice(1));
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const verify = !loopback || source.REQUIRE_REMOTE_TLS === "true";
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username ||
      !/^[\w.-]+$/.test(database) || url.hash || url.searchParams.getAll("sslmode").length > 1 ||
      [...url.searchParams.keys()].some(k => k !== "sslmode")) {
    throw Error("Unsupported database URL");
  }
  const env = {
    PATH: source.PATH,
    PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: database,
    PGCONNECT_TIMEOUT: "15",
    PGSSLMODE: verify ? "verify-full" : url.searchParams.get("sslmode") || "prefer",
    PGOPTIONS: "-c default_transaction_read_only=on",
  };
  if (verify) env.PGSSLROOTCERT = "system";
  const args = ["pg_dump", "--no-password", "--format=custom", "--no-owner", "--no-privileges"];
  if (source.PG_CONTAINER) {
    const keys = Object.keys(env).filter(k => k.startsWith("PG"));
    args.unshift("docker", "exec", ...keys.flatMap(k => ["-e", k]), source.PG_CONTAINER);
  }
  const { status } = run(args[0], args.slice(1), { env, stdio: ["ignore", "inherit", "ignore"] });
  if (status !== 0) throw Error("Export failed");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    dumpSource(process.env);
  } catch {
    // URL parser errors can include the full source URL.
    process.exitCode = 1;
  }
}
