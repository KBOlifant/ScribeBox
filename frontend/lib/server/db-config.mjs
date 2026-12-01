// Database connection settings (used by the app and the migrate script)
import { readFileSync } from "node:fs";
import path from "node:path";

// Dashboards mangle a pasted certificate's line breaks: Netlify's field turns them into spaces, others
// keep them as literal \n. Node quietly ignores a certificate that isn't laid out as PEM, and the
// connection then fails with SELF_SIGNED_CERT_IN_CHAIN, so rebuild each certificate's lines
function normalizePem(text) {
  const blocks = text.replace(/\\n/g, "\n").match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  if (!blocks) throw new Error("DATABASE_CA_CERT doesn't contain a certificate");
  return blocks
    .map((block) => {
      const body = block
        .replace("-----BEGIN CERTIFICATE-----", "")
        .replace("-----END CERTIFICATE-----", "")
        .replace(/\s+/g, "");
      const lines = body.match(/.{1,64}/g) ?? [];
      return ["-----BEGIN CERTIFICATE-----", ...lines, "-----END CERTIFICATE-----"].join("\n");
    })
    .join("\n");
}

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
    ca = normalizePem(setting);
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
