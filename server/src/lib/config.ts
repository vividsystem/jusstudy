import 'dotenv/config';
import { z } from 'zod';

const logLevelSchema = z.literal(["fatal", "error", "warn", "info", "debug", "trace"])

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

export const ENV: Env = envSchema.parse(process.env);
