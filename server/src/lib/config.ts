import 'dotenv/config';
import { z } from 'zod';

const logLevelSchema = z.literal(["fatal", "error", "warn", "info", "debug", "trace"])

export const STAGING = process.env.JUSSTUDY_STAGING === "true";

const envSchema = z.object({
	BETTER_AUTH_SECRET: z.string().min(32),
	DATABASE_URL: z.url(),
	CORS_ORIGIN: z.url(),
	CLIENT_URL: z.url(),
	SERVER_URL: z.url(),
	START_DATE: z.coerce.date(),
	BOT_HOST: z.url(),
	BOT_ACCESS_TOKEN: z.string().nonempty(),
	FRAUD_API_KEY: z.string().nonempty(),
	FRAUD_SIGNING_SECRET: z.string().nonempty(),
	HACKCLUB_AUTH_CLIENT_ID: z.string().nonempty(),
	HACKCLUB_AUTH_CLIENT_SECRET: z.string().nonempty(),
	AWS_ACCESS_KEY_ID: z.string().nonempty(),
	AWS_SECRET_ACCESS_KEY: z.string().nonempty(),
	AWS_DEFAULT_REGION: z.string().nonempty().default("auto"),
	AWS_ENDPOINT_URL_S3: z.url().nonempty(),
	CDN_PUBLIC_ENDPOINT: z.url().nonempty(),
	HACKATIME_UID: z.string().nonempty(),
	HACKATIME_SECRET: z.string().nonempty(),
	LOG_LEVEL: logLevelSchema.default(process.env.NODE_ENV === "development" ? "debug" : "info"),
	OTEL_SERVICE_NAME: z.string().nonempty().optional().default("jusstudy-server"),
	OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
	OTEL_RESOURCE_ATTRIBUTES: z.string().nonempty().optional().default(process.env.NODE_ENV === "development" ? "deployment.environment.name=development" : "deployment.environment.name=production").transform((attrs) => Object.fromEntries(attrs.split(",").map(att => att.split("="))) as Record<string, string>),
	RATE_LIMIT_SHORT_WINDOW_DURATION: z.coerce.number().positive().default(60),
	RATE_LIMIT_LONG_WINDOW_DURATION: z.coerce.number().positive().default(3600),
	RATE_LIMIT_USER_SHORT_WINDOW_HITS: z.coerce.number().positive().default(60),
	RATE_LIMIT_USER_LONG_WINDOW_HITS: z.coerce.number().positive().default(940),
	RATE_LIMIT_IP_SHORT_WINDOW_HITS: z.coerce.number().positive().default(10),
	RATE_LIMIT_IP_LONG_WINDOW_HITS: z.coerce.number().positive().default(60),
	REDIS_URL: z.url()

});

type Env = z.infer<typeof envSchema>;

const stagingIntegrationDefaults = {
	BOT_HOST: "https://disabled.invalid",
	BOT_ACCESS_TOKEN: "disabled",
	FRAUD_API_KEY: "disabled",
	FRAUD_SIGNING_SECRET: "disabled",
	HACKCLUB_AUTH_CLIENT_ID: "disabled",
	HACKCLUB_AUTH_CLIENT_SECRET: "disabled",
	AWS_ACCESS_KEY_ID: "disabled",
	AWS_SECRET_ACCESS_KEY: "disabled",
	AWS_ENDPOINT_URL_S3: "https://disabled.invalid",
	CDN_PUBLIC_ENDPOINT: "https://disabled.invalid",
	HACKATIME_UID: "disabled",
	HACKATIME_SECRET: "disabled",
	REDIS_URL: "redis://disabled.invalid:6379",
};

export const ENV: Env = envSchema.parse(
	STAGING ? { ...process.env, ...stagingIntegrationDefaults, OTEL_EXPORTER_OTLP_ENDPOINT: undefined } : process.env
);

if (STAGING) {
	const database = new URL(ENV.DATABASE_URL);
	const origin = new URL(ENV.SERVER_URL);
	const stagingDatabase = /^pg-jusstudy-staging-rw\.ysws-jus-study-staging-[a-f0-9]+\.svc\.cluster\.local$/;
	const localTest = process.env.NODE_ENV === "test" && database.hostname === "127.0.0.1";
	if (!localTest && (!stagingDatabase.test(database.hostname) || database.pathname !== "/ysws_jus_study_staging_jusstudy_staging")) {
		throw new Error("Staging requires the dedicated Orchard staging database");
	}
	if (origin.protocol !== "https:" || !origin.hostname.endsWith(".k.hackclub.dev") ||
		origin.origin !== ENV.SERVER_URL || ENV.SERVER_URL !== ENV.CLIENT_URL || ENV.SERVER_URL !== ENV.CORS_ORIGIN) {
		throw new Error("Staging requires one Orchard HTTPS origin");
	}
}
