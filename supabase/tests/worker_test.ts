import { generateVAPIDKeys } from "npm:web-push@4.0.0";
import { run } from "../functions/dayfold-reminders/worker.ts";

function check(ok: unknown, message: string) {
  if (!ok) throw new Error(message);
}

const secret = "b".repeat(64);
const config = { ...generateVAPIDKeys(), secret, subject: "mailto:test@example.org" };
const endpoint = "https://fcm.googleapis.com/fcm/send/testing";
const keys = { p256dh: generateVAPIDKeys().publicKey, auth: "A".repeat(22) };

function invocation(token = secret, method = "POST") {
  return new Request("https://example.test/functions/v1/dayfold-reminders", {
    method,
    headers: { authorization: "Bearer " + token },
  });
}

function queue(status = 201, destination = endpoint, authorized = true) {
  const calls: string[] = [];
  let outcome: unknown;
  let sent: Request | undefined;
  function rpc(name: string, args?: Record<string, unknown>) {
    calls.push(name);
    if (name === "dayfold_worker_config") return Promise.resolve(config);
    if (name === "dayfold_claim") {
      return Promise.resolve([{
        lease: "test",
        subscription: { endpoint: destination, keys },
        payload: { id: "task", title: "Test reminder", at: Date.now() - 15000 },
      }]);
    }
    if (name === "dayfold_eligible") {
      check(JSON.stringify(args?.leases) === '["test"]', "recheck the claimed lease");
      return Promise.resolve(authorized ? ["test"] : []);
    }
    if (name === "dayfold_finish") {
      outcome = (args?.results as { outcome: string }[])[0].outcome;
    }
    return Promise.resolve();
  }
  function send(url: string, init: RequestInit) {
    sent = new Request(url, init);
    if (!status) return Promise.reject(new Error("offline"));
    return Promise.resolve(new Response(null, { status }));
  }
  return {
    calls,
    run: (req: Request, env: Record<string, string> = {}) => run(req, (k) => env[k], rpc, send),
    outcome: () => outcome,
    sent: () => sent,
  };
}

Deno.test("reject wrong methods, malformed credentials and forged cron calls", async () => {
  const q = queue();
  check((await q.run(invocation(secret, "GET"))).status === 405, "GET rejected");
  check((await q.run(invocation("bad"))).status === 401, "bad format");
  check(!q.calls.length, "do not look up malformed credentials");
  check((await q.run(invocation("c".repeat(64)))).status === 401, "bad secret");
  check(!q.calls.includes("dayfold_claim") && !q.sent(), "no job or network activity");
});

Deno.test("use complete function secrets or Vault without combining sources", async () => {
  const q = queue();
  const rejected = await q.run(invocation(), { DAYFOLD_CRON_SECRET: secret });
  check(rejected.status === 503 && !q.calls.length, "reject partial configuration");
  check(!(await rejected.text()).includes(secret), "omit credentials from error responses");
  const response = await q.run(invocation(), {
    DAYFOLD_CRON_SECRET: secret,
    DAYFOLD_VAPID_SUBJECT: config.subject,
    DAYFOLD_VAPID_PRIVATE: config.privateKey,
    DAYFOLD_VAPID_PUBLIC: config.publicKey,
  });
  check(response.ok && q.outcome() === "sent", "function configuration");
  check(!q.calls.includes("dayfold_worker_config"), "no Vault access");
});

Deno.test("sign push with a public support URL and reject malformed contacts", async () => {
  const env = {
    DAYFOLD_CRON_SECRET: secret,
    DAYFOLD_VAPID_SUBJECT: "https://github.com/tejeshdevdas-py/dayfold/issues",
    DAYFOLD_VAPID_PRIVATE: config.privateKey,
    DAYFOLD_VAPID_PUBLIC: config.publicKey,
  };
  const q = queue();
  const response = await q.run(invocation(), env);
  check(response.ok && q.outcome() === "sent", "HTTPS contact");
  check(q.sent()?.headers.get("authorization")?.startsWith("vapid "), "signed push");
  for (
    const contact of [
      "http://example.org",
      "https://user:pass@example.org",
      "https://localhost",
      "https://",
      "https://example.org/?token=test",
    ]
  ) {
    const invalid = queue();
    const result = await invalid.run(invocation(), { ...env, DAYFOLD_VAPID_SUBJECT: contact });
    check(result.status === 503 && !invalid.sent(), "reject invalid contact");
  }
});

Deno.test("generate a real encrypted, signed push and acknowledge only its lease", async () => {
  const q = queue();
  const response = await q.run(invocation());
  const sent = q.sent();
  check(response.ok && q.outcome() === "sent", "delivery acknowledged");
  check(sent?.url === endpoint && sent?.redirect === "error", "fixed destination");
  check(sent?.headers.get("authorization")?.startsWith("vapid "), "VAPID header");
  check(sent?.headers.get("content-encoding") === "aes128gcm", "encrypted");
  check(!(await sent?.text())?.includes("Test reminder"), "no plaintext title");
  check(!JSON.stringify(await response.json()).includes("testing"), "no endpoint disclosure");
});

Deno.test("skip a claimed delivery if Premium expires before dispatch", async () => {
  const q = queue(201, endpoint, false);
  const response = await q.run(invocation());
  check(response.ok && q.outcome() === "discard" && !q.sent(), "expired Premium");
});

Deno.test("do not contact untrusted destinations even if stored in a queue", async () => {
  for (
    const destination of [
      "https://fcm.googleapis.com.evil.example/fcm/send/testing",
      "https://web.push.apple.com@127.0.0.1/secret",
      "http://fcm.googleapis.com/fcm/send/a",
      "https://fcm.googleapis.com/fcm/send/%2e%2e/%2e%2e/secret",
      "https://fcm.googleapis.com:8000/fcm/send/a",
    ]
  ) {
    const q = queue(201, destination);
    await q.run(invocation());
    check(!q.sent() && q.outcome() === "discard", "unsafe destination");
  }
});

Deno.test("distinguish expired subscriptions, rejected payloads and transient failures", async () => {
  const cases = [
    [404, "expired"],
    [410, "expired"],
    [413, "discard"],
    [429, "retry"],
    [503, "retry"],
    [0, "retry"],
  ] as const;
  for (const [status, result] of cases) {
    const q = queue(status);
    await q.run(invocation());
    check(q.outcome() === result, "response " + status);
  }
});

async function runGroups(count: number, failAt?: string) {
  const jobs = Array.from({ length: count }, (_, i) => ({
    lease: String(i),
    subscription: { endpoint: endpoint + i, keys },
    payload: { id: String(i), title: "Test", at: Date.now() - 15000 },
  }));
  const events: string[] = [];
  const acknowledged: string[] = [];
  let sends = 0;
  const response = await run(
    invocation(),
    () => undefined,
    (name, args) => {
      if (name === "dayfold_worker_config") return Promise.resolve(config);
      if (name === "dayfold_claim") return Promise.resolve(jobs);
      const leases = args?.leases as string[];
      const results = args?.results as { lease: string; outcome: string }[];
      const event = name === "dayfold_eligible" ? "check " + leases[0] : "finish " + results[0].lease;
      events.push(event);
      if (event === failAt) return Promise.reject(new Error("RPC unavailable"));
      if (name === "dayfold_eligible") return Promise.resolve(leases);
      acknowledged.push(...results.map((r) => r.lease + ":" + r.outcome));
      return Promise.resolve();
    },
    () => Promise.resolve(new Response(null, { status: sends++ % 6 === 0 ? 429 : 201 })),
  );
  return { response, events, acknowledged, sends };
}

Deno.test("acknowledge four groups in order and summarize the entire claim", async () => {
  const { response, events, acknowledged, sends } = await runGroups(24);
  check(response.ok && sends === 24, "dispatch the full claim");
  check(
    events.join(",") === "check 0,finish 0,check 6,finish 6,check 12,finish 12,check 18,finish 18",
    "finish each group before checking the next",
  );
  check(acknowledged.length === 24 && new Set(acknowledged).size === 24, "one result per lease");
  const summary = await response.json();
  check(summary.processed === 24 && summary.sent === 20 && summary.retry === 4, "aggregate outcomes");
});

Deno.test("preserve earlier acknowledgements when a later eligibility check fails", async () => {
  const { response, events, acknowledged, sends } = await runGroups(13, "check 6");
  check(response.status === 503 && sends === 6, "stop at the failed check");
  check(events.join(",") === "check 0,finish 0,check 6", "first group already finished");
  check(acknowledged.join(",") === "0:retry,1:sent,2:sent,3:sent,4:sent,5:sent", "retain results");
});

Deno.test("stop sending if a group cannot be acknowledged", async () => {
  const { response, events, acknowledged, sends } = await runGroups(13, "finish 6");
  check(response.status === 503 && sends === 12, "avoid more unacknowledged pushes");
  check(events.join(",") === "check 0,finish 0,check 6,finish 6", "leave later leases for retry");
  check(acknowledged.length === 6, "first group remains acknowledged");
});

Deno.test("an empty claim needs no eligibility checks or acknowledgements", async () => {
  const { response, events, sends } = await runGroups(0);
  check(response.ok && !events.length && !sends, "empty queue");
  check((await response.json()).processed === 0, "no jobs processed");
});
