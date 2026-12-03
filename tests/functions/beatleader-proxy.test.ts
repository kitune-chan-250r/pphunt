/**
 * Tests for the BeatLeader Pages Function proxy.
 *
 * The Cloudflare Pages route for this function is `/api/beatleader/*`, so the
 * catch-all `params.path` contains only the remainder after that prefix
 * (e.g. `/api/beatleader/map/hash/X` -> ["map", "hash", "X"]). The handler
 * mirrors the BeatSaver proxy (see beatsaver-proxy.test.ts) and must keep the
 * same remainder-based behaviour.
 *
 * Run with: npm run test:functions   (Node's built-in test runner)
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { onRequestGet } from "../../functions/api/beatleader/[[path]].ts";

const HASH = "b7085b936cf693370b59d728de7bdbdd42a18d51";

const realFetch = globalThis.fetch;
let fetchCalls: string[];
let upstreamStatus: number;
let upstreamBody: string;

beforeEach(() => {
  fetchCalls = [];
  upstreamStatus = 200;
  upstreamBody = JSON.stringify({ id: "3af69", difficulties: [] });
  globalThis.fetch = (input: RequestInfo | URL) => {
    fetchCalls.push(String(input));
    return Promise.resolve(
      new Response(upstreamBody, {
        status: upstreamStatus,
        headers: { "content-type": "application/json" },
      }),
    );
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const call = (path: string[], search = "") =>
  onRequestGet({
    request: new Request(
      `https://pphunt.rakas.cc/api/beatleader/${path.join("/")}${search}`,
    ),
    params: { path },
  });

describe("BeatLeader proxy handler (remainder path)", () => {
  it("forwards the app-shaped remainder path to BeatLeader", async () => {
    const res = await call(["map", "hash", HASH]);
    assert.equal(res.status, 200);
    assert.deepEqual(fetchCalls, [
      `https://api.beatleader.xyz/map/hash/${HASH}`,
    ]);
    assert.equal(await res.text(), upstreamBody);
    assert.equal(res.headers.get("content-type"), "application/json");
  });

  it("forwards the query string to the upstream", async () => {
    await call(["map", "hash", HASH], "?foo=bar");
    assert.deepEqual(fetchCalls, [
      `https://api.beatleader.xyz/map/hash/${HASH}?foo=bar`,
    ]);
  });

  it("passes through the upstream status code", async () => {
    upstreamStatus = 404;
    upstreamBody = "Not Found";
    const res = await call(["map", "hash", HASH]);
    assert.equal(res.status, 404);
    assert.equal(fetchCalls.length, 1);
  });

  it("returns 404 without calling upstream for an empty path", async () => {
    const res = await call([]);
    assert.equal(res.status, 404);
    assert.deepEqual(fetchCalls, []);
  });

  it("rejects paths containing dot segments", async () => {
    for (const path of [["..", "x"], ["map", ".", "hash", HASH]]) {
      const res = await call(path);
      assert.equal(res.status, 404);
    }
    assert.deepEqual(fetchCalls, []);
  });

  it("URI-encodes each segment when forwarding", async () => {
    await call(["map", "hash", "a b"]);
    assert.deepEqual(fetchCalls, ["https://api.beatleader.xyz/map/hash/a%20b"]);
  });
});
