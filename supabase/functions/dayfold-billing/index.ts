import { run } from "./billing.mjs";

function setting(key: string) {
  const configured = Deno.env.get(key);
  if (key === "DAYFOLD_SITE_URL" && !configured &&
      Deno.env.get("SUPABASE_URL") === "https://sbvesugznhwsojrrtktw.supabase.co") {
    return "https://tejeshdevdas-py.github.io/dayfold/";
  }
  return configured;
}
Deno.serve((request) => run(request, setting));
