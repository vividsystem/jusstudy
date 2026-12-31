import "@server/services/observability/instrumentation"; // keep this in the first line. DO NOT MOVE
import { Hono } from "hono";
import { Scalar } from "@scalar/hono-api-reference";
import { cors } from "hono/cors";
import { csrf } from "hono/csrf";
import { auth } from "./auth";
import { usersRoutes } from "./routes/users";
import { projectsRoute } from "./routes/projects";
import type { hc } from "hono/client";
import { shopRoute } from "./routes/shop";
import { reviewsRoute } from "./routes/reviews";
import { shipsRoute } from "./routes/ships";
import { voteRoute } from "./routes/vote";
import { adminRoute } from "./routes/admin";
import { requestId, type RequestIdVariables } from "hono/request-id";
import type { Logger } from "pino";
import { requestLogger } from "./middleware/logger";
import { devlogsRoute } from "./routes/devlogs";
import { openAPIRouteHandler } from "hono-openapi";
import { HTTPException } from "hono/http-exception"
import { ENV, STAGING } from "@server/lib/config";
import { prepareStagingDatabase } from "./lib/staging";
import { httpInstrumentationMiddleware } from "@hono/otel"
import { trace } from "@opentelemetry/api"
import { logger as rootLogger } from "./logger"
import seed from "@server/services/db/seed";
import db from "@server/services/db";
import { startBackgroundWorkers } from "./lib/workers";
import integrationsRoute from "./routes/integrations";
import type { StaffPermission } from "@shared/staff"
import { fulfilmentRoute } from "./routes/fulfilment"
import { fulfilmentAuthRoute } from "./routes/fulfilment-auth"
import { rateLimiter } from "./middleware/rate-limiter";


export type Env = {
	Variables: {
		logger: Logger
		user: typeof auth.$Infer.Session.user | null;
		session: typeof auth.$Infer.Session.session | null
		staffGrants: StaffPermission[]
	} & RequestIdVariables
}

const app = new Hono<Env>().basePath("/api")
	.use("*", requestId())
	.use(httpInstrumentationMiddleware({
		captureRequestHeaders: ["user-agent"],
	}))
	.use(
		cors({
			origin: ENV.CORS_ORIGIN,
			allowHeaders: ["Content-Type", "Authorization"],
			allowMethods: ["POST", "GET", "OPTIONS", "PATCH", "PUT", "DELETE"],
			exposeHeaders: ["Content-Length"],
			maxAge: 600,
			credentials: true,
		}),
	)
	.use(csrf({ origin: ENV.CORS_ORIGIN }))
	.use(
		async (c, next) => {
			const session = await auth.api.getSession({ headers: c.req.raw.headers });

			if (!session) {
				c.set("user", null);
				c.set("session", null);
				await next();
				return;
			}

			c.set("user", session.user);
			c.set("session", session.session);
			trace.getActiveSpan()?.setAttribute("user.id", session.user.id)
			await next();
		})
	.use(requestLogger())
	.on(["POST", "GET"], "/auth/*", (c) => {
		return auth.handler(c.req.raw)
	})

	.get("/status", (c) => {
		return c.json({ message: "Up and running!" }, 200)
	})
	.use(STAGING ? async (_c, next) => next() : rateLimiter())
	.use("/integrations/*", async (c, next) => STAGING ? c.notFound() : next())
	.route("/projects", projectsRoute)
	.route("/users", usersRoutes)
	.route("/shop", shopRoute)
	.route("/reviews", reviewsRoute)
	.route("/ships", shipsRoute)
	.route("/vote", voteRoute)
	.route("/admin", adminRoute)
	.route("/fulfilment-auth", fulfilmentAuthRoute)
	.route("/fulfilment", fulfilmentRoute)
	.route("/devlogs", devlogsRoute)
	.route("/integrations", integrationsRoute)
app.get("/openapi", openAPIRouteHandler(app, {
	documentation: {
		info: {
			title: "Jus'Study API",
			version: "1.0.0",
			description: "The API for the Jus'Study YSWS"
		}
	}
}))
app.get(
	"/docs",
	Scalar(() => {
		return {
			url: "/api/openapi",
			pageTitle: "Jus'Study API Docs",
		}

	})
)

app.onError((err, c) => {
	if (err instanceof HTTPException) {
		return c.json({ message: err.message }, err.status)
	}
	const logger = c.get("logger") ?? rootLogger
	logger.error({ err, url: c.req.url }, err.message)

	return c.json({ message: "Something went wrong" }, 500)
})


export type Client = ReturnType<typeof hc<AppType>>;
export type AppType = typeof app;

if (STAGING) {
	await prepareStagingDatabase();
	await seed(db);
} else {
	seed(db);
	startBackgroundWorkers();
}

export default app;
