// Database connection settings (used by the app and the migrate script)
import { readFileSync } from "node:fs";
import path from "node:path";

export function poolConfig() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("Missing DATABASE_URL in .env");
  }

  // Remove sslmode from the URL because we set up SSL ourselves below
  const url = new URL(databaseUrl);
  url.searchParams.delete("sslmode");

  // Aiven needs SSL, so we load their CA certificate. DATABASE_CA_CERT is either the certificate itself
  // (hosts like Netlify only take environment variables, and the .pem file is gitignored) or a path to it
  const setting = process.env.DATABASE_CA_CERT?.trim();
  let ca;
  if (setting?.startsWith("-----BEGIN")) {
    // Some dashboards keep line breaks as literal \n
    ca = setting.replace(/\\n/g, "\n");
  } else {
    const certPath = path.resolve(process.cwd(), setting || "certs/aiven-ca.pem");
    try {
      ca = readFileSync(certPath, "utf8");
    } catch {
      throw new Error(
        "Could not find the Aiven CA certificate at " + certPath + ". On a host, set DATABASE_CA_CERT to the certificate's contents",
      );
    }
  }

  return {
    connectionString: url.toString(),
    ssl: { ca: ca, rejectUnauthorized: true },
    max: 5,
    // Opening a connection to the hosted database takes over a second and sometimes stalls, so keep
    // open connections for 5 minutes instead of pg's default 10 seconds, with TCP keep-alive so the
    // network doesn't drop them while they wait
    idleTimeoutMillis: 300_000,
    keepAlive: true,
    // A healthy connect takes about 1.5s. A stalled one never finishes, so give up after 5s and let
    // query() retry instead of waiting 30s
    connectionTimeoutMillis: 5_000,
    query_timeout: 60_000,
  };
}
