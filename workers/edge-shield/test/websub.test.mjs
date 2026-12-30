import assert from "node:assert/strict";
import test from "node:test";
import { handleWebSub } from "../src/index.js";

test("WebSub GET handshake echoes hub.challenge", async () => {
  const req = new Request(
    "https://ultra-news-edge.emma-moghalu.workers.dev/webhooks/websub?hub.mode=subscribe&hub.challenge=abc123xyz&hub.topic=https://example.com/feed"
  );
  const res = await handleWebSub(req, {});
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "abc123xyz");
});

test("WebSub POST stores valid XML payload into R2 websub-inbox/", async () => {
  const puts = [];
  const env = {
    SNAPSHOT_BUCKET: {
      async put(key, body, opts) {
        puts.push({ key, bytes: body.byteLength, opts });
      },
    },
  };
  const xml = `<?xml version="1.0"?><feed><entry><title>Breaking</title></entry></feed>`;
  const req = new Request("https://ultra-news-edge.emma-moghalu.workers.dev/webhooks/websub", {
    method: "POST",
    body: xml,
    headers: { "Content-Type": "application/atom+xml" },
  });
  const res = await handleWebSub(req, env);
  assert.equal(res.status, 202);
  const data = await res.json();
  assert.equal(data.accepted, true);
  assert.equal(puts.length, 1);
  assert.ok(puts[0].key.startsWith("websub-inbox/"));
});

test("WebSub POST rejects non-XML payload", async () => {
  const req = new Request("https://ultra-news-edge.emma-moghalu.workers.dev/webhooks/websub", {
    method: "POST",
    body: JSON.stringify({ hello: "world" }),
  });
  const res = await handleWebSub(req, {});
  assert.equal(res.status, 400);
});
