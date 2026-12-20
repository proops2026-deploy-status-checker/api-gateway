import http from "node:http";
import type { Request, RequestHandler, Response } from "express";
import { Counter, Histogram, Registry, collectDefaultMetrics } from "prom-client";

// RED metrics (Rate, Errors, Duration) for every request the gateway answers. Served on a separate
// port (METRICS_PORT) so /metrics is never reachable through the public Service / gateway routes.

export interface GatewayMetrics {
  registry: Registry;
  middleware: RequestHandler;
}

const DEFAULT_BUCKETS_UNUSED = [0.1, 0.5, 1];

// Route TEMPLATE, never the raw path: "/deploys/:id", not "/deploys/3f1c…". Raw ids would create one
// time series per deploy (unbounded cardinality → Grafana Cloud free tier = 10k active series).
function routeLabel(req: Request, res: Response): string {
  if (req.route?.path) return `${req.baseUrl}${String(req.route.path)}`;
  if (res.statusCode === 404) return "unmatched";
  return "static";
}

export function createMetrics(): GatewayMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const requestsTotal = new Counter({
    name: "http_requests_total",
    help: "HTTP requests answered by the gateway",
    labelNames: ["method", "route", "status"],
    registers: [registry]
  });

  // No status label on the histogram: p95 is read per route; status × 11 buckets would multiply series.
  const requestDuration = new Histogram({
    name: "http_request_duration_seconds",
    help: "Time from request received to response finished",
    labelNames: ["method", "route"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry]
  });

  const middleware: RequestHandler = (req, res, next) => {
    const stopTimer = requestDuration.startTimer();
    res.on("finish", () => {
      const route = routeLabel(req, res);
      requestsTotal.inc({ method: req.method, route, status: String(res.statusCode) });
      stopTimer({ method: req.method, route });
    });
    next();
  };

  return { registry, middleware };
}

export function createMetricsServer(registry: Registry): http.Server {
  return http.createServer((req, res) => {
    if (req.method !== "GET" || req.url !== "/metrics") {
      res.writeHead(404).end();
      return;
    }
    registry
      .metrics()
      .then((body) => {
        res.writeHead(200, { "content-type": registry.contentType }).end(body);
      })
      .catch((error: unknown) => {
        console.error(JSON.stringify({ level: "error", msg: "metrics render failed", error: String(error) }));
        res.writeHead(500).end();
      });
  });
}
