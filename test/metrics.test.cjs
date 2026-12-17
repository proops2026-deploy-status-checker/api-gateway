// Day 31: RED metrics — http_requests_total + http_request_duration_seconds, route TEMPLATE labels
// (bounded cardinality), upstream failures counted as 5xx, /metrics served on its own port only.
const assert = require("node:assert/strict");
const http = require("node:http");
const { describe, test, before, after } = require("node:test");
const { createApp } = require("../dist/app.js");
const { createMetrics, createMetricsServer } = require("../dist/metrics.js");

const CI_API_KEY = "dsc-test-ci-key";
const deployId = "3f1c2a4e-1111-4222-8333-444455556666";

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}
const urlFor = (server) => `http://127.0.0.1:${server.address().port}`;
const close = (server) => new Promise((resolve) => server.close(resolve));

describe("RED metrics (Day 31)", () => {
  let upstream;
  let gateway;
  let metricsServer;
  let metrics;

  before(async () => {
    upstream = await listen(
      http.createServer((_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
      })
    );
    metrics = createMetrics();
    gateway = await listen(
      http.createServer(
        createApp({
          jwtSecret: "secret",
          ciApiKey: CI_API_KEY,
          deployServiceUrl: urlFor(upstream),
          logServiceUrl: "http://127.0.0.1:1", // nothing listens on port 1 → upstream unreachable → 502
          metrics
        })
      )
    );
    metricsServer = await listen(createMetricsServer(metrics.registry));
  });

  after(async () => {
    await Promise.all([close(gateway), close(upstream), close(metricsServer)]);
  });

  test("counts by route template, status and method; failures show as 5xx", async () => {
    const base = urlFor(gateway);
    await fetch(`${base}/health`);
    await fetch(`${base}/deploys/${deployId}`); // no JWT → 401
    await fetch(`${base}/nope`); // 404
    const failed = await fetch(`${base}/deploys/${deployId}/logs`, { headers: { "x-api-key": CI_API_KEY } });
    assert.equal(failed.status, 502);

    const body = await metrics.registry.metrics();
    assert.match(body, /http_requests_total\{method="GET",route="\/health",status="200"\} 1/);
    assert.match(body, /http_requests_total\{method="GET",route="\/deploys\/:id",status="401"\} 1/);
    assert.match(body, /http_requests_total\{method="GET",route="unmatched",status="404"\} 1/);
    assert.match(body, /http_requests_total\{method="GET",route="\/deploys\/:id\/logs",status="502"\} 1/);
    assert.match(body, /http_request_duration_seconds_bucket\{le="\+Inf",method="GET",route="\/health"\} 1/);
    assert.doesNotMatch(body, new RegExp(deployId), "raw ids must never become label values");
  });

  test("metrics server: GET /metrics → Prometheus text, anything else → 404", async () => {
    const base = urlFor(metricsServer);
    const ok = await fetch(`${base}/metrics`);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-type"), /text\/plain/);
    assert.match(await ok.text(), /# TYPE http_requests_total counter/);
    assert.equal((await fetch(`${base}/other`)).status, 404);
    assert.equal((await fetch(`${base}/metrics`, { method: "POST" })).status, 404);
  });

  test("gateway port does not expose /metrics", async () => {
    const res = await fetch(`${urlFor(gateway)}/metrics`);
    assert.equal(res.status, 404);
  });
});
