import { timingSafeEqual } from "node:crypto";
import { generateRequestDetails } from "npm:web-push@4.0.0";

type Config = {
  secret: string;
  subject: string;
  privateKey: string;
  publicKey: string;
};

type Job = {
  lease: string;
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
  payload: { id: string; title: string; at: number };
};

type Outcome = "sent" | "expired" | "retry" | "discard";
type RPC = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
type Environment = (key: string) => string | undefined;
type Transport = (url: string, init: RequestInit) => Promise<Response>;

const encoder = new TextEncoder();
const batchSize = 6;
const secretFormat = /^[a-f0-9]{64}$/;
// This contact goes to push providers. A public support URL can keep the
// operator's personal email address out of delivery requests.
export function validContact(value: string) {
  if (/^mailto:[^\s@]+@[^\s@]+$/.test(value)) return true;
  if (!/^https:\/\/[^\s@?#]+$/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.hostname.includes(".") && !url.port && !url.username && !url.password;
}

const endpointPattern =
  /^https:\/\/(fcm\.googleapis\.com\/(fcm\/send|wp)|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\/[a-zA-Z0-9_~%/:?&+=-]+$/;

async function settings(env: Environment, rpc: RPC): Promise<Config> {
  const local = {
    secret: env("DAYFOLD_CRON_SECRET"),
    subject: env("DAYFOLD_VAPID_SUBJECT"),
    privateKey: env("DAYFOLD_VAPID_PRIVATE"),
    publicKey: env("DAYFOLD_VAPID_PUBLIC"),
  };
  // Treat partial configuration as an error rather than mixing key pairs.
  const config = Object.values(local).some(Boolean)
    ? local
    : await rpc("dayfold_worker_config") as Config;
  if (
    !config.secret || !secretFormat.test(config.secret) ||
    !config.subject || !validContact(config.subject) ||
    !config.privateKey || !/^[\w-]{43}$/.test(config.privateKey) ||
    !config.publicKey || !/^B[\w-]{86}$/.test(config.publicKey)
  ) {
    throw new Error("Missing configuration");
  }
  return config as Config;
}

async function deliver(job: Job, config: Config, send: Transport): Promise<Outcome> {
  const url = job.subscription.endpoint;
  const ttl = Math.ceil((job.payload.at + 15 * 60_000 - Date.now()) / 1000);
  // Check again at the actual network boundary. Refuse URL normalization,
  // credentials, alternate ports, redirects and caller-selected hosts.
  if (
    ttl <= 0 || ttl > 900 || url.length > 2048 || !endpointPattern.test(url) ||
    new URL(url).href !== url
  ) return "discard";
  try {
    const { subject, publicKey, privateKey } = config;
    const message = generateRequestDetails(job.subscription, JSON.stringify(job.payload), {
      TTL: ttl,
      urgency: "high",
      vapidDetails: { subject, publicKey, privateKey },
    });
    const response = await send(url, {
      method: "POST",
      headers: message.headers,
      body: new Uint8Array(message.body),
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    await response.body?.cancel();
    if (response.ok) return "sent";
    if (response.status === 404 || response.status === 410) return "expired";
    if ([400, 413].includes(response.status)) return "discard";
  } catch {
    // Network exceptions and provider responses can contain endpoint tokens.
    // Retry through the bounded queue without logging them.
  }
  return "retry";
}

export async function run(
  req: Request,
  env: Environment,
  rpc: RPC,
  send: Transport,
): Promise<Response> {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return new Response(null, { status: 401 });
  try {
    const config = await settings(env, rpc);
    if (!timingSafeEqual(encoder.encode(token), encoder.encode(config.secret))) {
      return new Response(null, { status: 401 });
    }
    // Neither destinations nor messages come from the HTTP request.
    const jobs = await rpc("dayfold_claim") as Job[];
    let sent = 0, retry = 0;
    for (let i = 0; i < jobs.length; i += batchSize) {
      const batch = jobs.slice(i, i + batchSize);
      const eligible = await rpc("dayfold_eligible", { leases: batch.map((job) => job.lease) });
      if (!Array.isArray(eligible)) throw new Error("Missing delivery authorization");
      const results = await Promise.all(
        batch.map(async (job) => {
          const outcome = eligible.includes(job.lease) ? await deliver(job, config, send) : "discard";
          return { lease: job.lease, outcome };
        }),
      );
      // Commit each group before sending more. A later outage must not replay
      // already acknowledged pushes when the two-minute leases expire.
      await rpc("dayfold_finish", { results });
      sent += results.filter((r) => r.outcome === "sent").length;
      retry += results.filter((r) => r.outcome === "retry").length;
    }
    return Response.json({ processed: jobs.length, sent, retry });
  } catch {
    return new Response("Worker unavailable", { status: 503 });
  }
}
