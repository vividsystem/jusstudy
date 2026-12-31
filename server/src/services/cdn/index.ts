import { createHash } from "node:crypto"
import { externalTracer, withSpan } from "@server/services/observability"
import { ENV, STAGING } from "@server/lib/config"
import { HTTPException } from "hono/http-exception"
import { SpanKind, SpanStatusCode } from "@opentelemetry/api"
import { S3Client } from "bun"

const s3 = new S3Client({
	region: ENV.AWS_DEFAULT_REGION,
	endpoint: ENV.AWS_ENDPOINT_URL_S3,
	accessKeyId: ENV.AWS_ACCESS_KEY_ID,
	secretAccessKey: ENV.AWS_SECRET_ACCESS_KEY
})

export function validImageFormats(files: File[]) {
	const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"]
	return !files.some((f) => !ALLOWED_TYPES.includes(f.type))
}

export function publicUrl(name: string) {
	const path = name.split("/").map(encodeURIComponent).join("/");
	return `${ENV.CDN_PUBLIC_ENDPOINT.replace(/\/$/, "")}/${path}`;
}

const uploadSingleFile = async (file: File, name: string, spanName: string) => {
	if (STAGING) throw new HTTPException(503, { message: "File uploads are disabled in staging" });
	return withSpan(externalTracer, SpanKind.CLIENT, spanName, async (span) => {
		const bytes = await s3.file(name, { type: file.type }).write(file, {
			partSize: 8 * 1024 * 1024,
			queueSize: 4,
			retry: 3,
		});
		if (bytes != file.size) {
			span.setAttributes({
				"request.file.type": file.type,
				"request.file.name": file.name,
			})
			span.setStatus({ code: SpanStatusCode.ERROR })
			throw new Error(JSON.stringify({ message: "Not enough bytes written", expected: file.size, actual: bytes }))
		}
		span.setAttributes({ "peer.service": "cdn" })

		span.setStatus({ code: SpanStatusCode.OK })
		return { name, bytes, url: publicUrl(name) }
	})
}


export async function uploadDevlogAttachmentToCDN(files: File[]) {
	return uploadMultipleFiles(files, "da_")
}

export async function uploadMultipleFiles(files: File[], keyPrefix: string, concurrency = 4) {
	const results: { name: string; bytes: number, url: string }[] = new Array(files.length);
	let next = 0;

	async function worker() {
		while (next < files.length) {
			const i = next++;
			const checksum = await makeFileChecksum(files[i]!)
			results[i] = await uploadSingleFile(files[i]!, `${keyPrefix}${checksum}`, "cdn.upload_devlog_attachment")
		}
	}

	await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
	return results;
}
const makeFileChecksum = async (file: File) => createHash("sha256").update(await file.bytes()).digest("hex")

export const uploadProjectBannerToCDN = async (file: File) => {
	const checksum = await makeFileChecksum(file)
	return await uploadSingleFile(file, `pb_${checksum}`, "cdn.upload_project_banner")
}

export const uploadItemIcon = async (file: File) => {
	const checksum = await makeFileChecksum(file)
	return await uploadSingleFile(file, `ii_${checksum}`, "cdn.upload_item_icon")
}
