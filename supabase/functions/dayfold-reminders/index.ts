import { run } from "./worker.ts";

const env = (key: string) => Deno.env.get(key);

async function rpc(name: string, args = {}) {
  const key = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}").default ||
    env("SUPABASE_SERVICE_ROLE_KEY");
  const url = env("SUPABASE_URL");
  if (!url || !key) throw new Error("Missing server credentials");
  const headers = new Headers({ "content-type": "application/json", apikey: key });
  if (!key.startsWith("sb_secret_")) headers.set("authorization", "Bearer " + key);
  const response = await fetch(url + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers,
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw new Error("RPC failed");
  return response.status === 204 ? null : await response.json();
}

Deno.serve((req) => run(req, env, rpc, fetch));
