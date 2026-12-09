/**
 * Regression tests for `public/_routes.json`.
 *
 * Cloudflare Pages only invokes Functions for paths listed in the
 * `_routes.json` include list. A proxy function can exist and pass its
 * handler tests while being unreachable in production if its route is
 * missing there — this is exactly what happened to the BeatLeader proxy
 * (added in PR #29 without a matching `_routes.json` entry, so every
 * `/api/beatleader/*` request fell through to the SPA 404 page and the
 * category features silently degraded to the BeatSaver NPS fallback).
 *
 * These tests pin the invariant: every proxy directory under
 * `functions/api/` has a corresponding include pattern in `_routes.json`.
 *
 * Run with: npm run test:functions   (Node's built-in test runner)
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const routesUrl = new URL("../../public/_routes.json", import.meta.url);
const apiDirUrl = new URL("../../functions/api/", import.meta.url);

interface RoutesConfig {
  version: number;
  include: string[];
  exclude: string[];
}

const routes = JSON.parse(
  readFileSync(routesUrl, "utf8"),
) as RoutesConfig;

const proxyNames = readdirSync(apiDirUrl, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe("_routes.json coverage of Pages Functions proxies", () => {
  it("finds at least one proxy under functions/api/", () => {
    assert.ok(proxyNames.length > 0);
  });

  it("parses as a version 1 routes config with an include list", () => {
    assert.equal(routes.version, 1);
    assert.ok(Array.isArray(routes.include));
  });

  for (const name of proxyNames) {
    it(`routes /api/${name}/* to the ${name} proxy function`, () => {
      assert.ok(
        routes.include.includes(`/api/${name}/*`),
        `public/_routes.json include is missing "/api/${name}/*" ` +
          `(current include: ${JSON.stringify(routes.include)}). ` +
          `Without it, requests to the ${name} proxy never reach the ` +
          `function in production.`,
      );
    });
  }
});
