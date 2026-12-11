import type { Env } from "@server/index";
import { Hono } from "hono";
import robertIntegrationRoute from "./fraud";

const integrationsRoute = new Hono<Env>()
	.route("/robert", robertIntegrationRoute)


export default integrationsRoute;
