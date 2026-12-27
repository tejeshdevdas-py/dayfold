// One-time, local Vault provisioning. Query values use parameters and no secrets
// are written to files or echoed. Existing credentials are never replaced.
import postgres from "npm:postgres@3.4.7";
import { generateVAPIDKeys } from "npm:web-push@4.0.0";
import { randomBytes } from "node:crypto";
import { validContact } from "./functions/dayfold-reminders/worker.ts";

async function provision() {
  const subject = Deno.env.get("DAYFOLD_VAPID_SUBJECT") || "";
  const url = Deno.env.get("DAYFOLD_PROJECT_URL") || "";
  const database = new URL(Deno.env.get("DATABASE_URL") || "");
  const ref = url.match(/^https:\/\/([a-z0-9]+)\.supabase\.co$/)?.[1];
  if (!ref || !validContact(subject)) throw new Error();
  const direct = database.hostname === "db." + ref + ".supabase.co";
  const pool = database.hostname.endsWith(".pooler.supabase.com") &&
    database.username === "postgres." + ref;
  if (
    (!direct && !pool) || database.search || !database.password ||
    !["postgres:", "postgresql:"].includes(database.protocol)
  ) throw new Error();

  const ca = Deno.env.get("DAYFOLD_DB_CA");
  const sql = postgres(database.href, {
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    max: 1,
    connect_timeout: 15,
    onnotice: () => {},
  });
  try {
    const keys = generateVAPIDKeys();
    const settings = {
      dayfold_project_url: url,
      dayfold_cron_secret: randomBytes(32).toString("hex"),
      dayfold_vapid_subject: subject,
      dayfold_vapid_private: keys.privateKey,
      dayfold_vapid_public: keys.publicKey,
    };
    await sql.begin(async (tx) => {
      for (const [name, value] of Object.entries(settings)) {
        await tx`select vault.create_secret(${value}, ${name})`;
      }
    });
    console.log("Vault configured. Public vapidKey for config.js", keys.publicKey);
  } finally {
    await sql.end();
  }
}

try {
  await provision();
} catch {
  console.error(
    "Vault provisioning failed. Check the URL, owner credentials, TLS certificate, contact and existing Vault names.",
  );
  Deno.exitCode = 1;
}
