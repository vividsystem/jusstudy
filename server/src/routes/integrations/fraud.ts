import { Hono, type Env } from "hono";

const robertIntegrationRoute = new Hono<Env>()
	.post("/webhook", async (c) => {
		return c.json({ message: "Not implemented yet" }, 500)
	})

export default robertIntegrationRoute;
