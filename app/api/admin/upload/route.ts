import cloudinary from "@/lib/cloudinary";
import { adminRoute, ok, fail } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { cleanSingleLine } from "@/lib/sanitize";
import { withCircuitBreaker } from "@/lib/circuitBreaker";
import { withSpan } from "@/lib/telemetry";

export const maxDuration = 30;

type ImgKind = "jpeg" | "png" | "webp" | "gif" | "avif";

const MIME_TO_KIND: Record<string, ImgKind> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

const EXT_TO_KIND: Record<string, ImgKind> = {
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  webp: "webp",
  gif: "gif",
  avif: "avif",
};

function detectImageKind(buf: Buffer): ImgKind | null {
  if (buf.length < 12) return null;

  // Explicitly block text/markup payloads (SVG, XML, HTML) regardless of MIME type.
  const headText = buf.subarray(0, 128).toString("utf8").trimStart().toLowerCase();
  if (headText.startsWith("<svg") || headText.startsWith("<?xml") || headText.startsWith("<!doctype") || headText.startsWith("<html") || headText.startsWith("<script")) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }

  // GIF: GIF87a or GIF89a
  const sig6 = buf.subarray(0, 6).toString("ascii");
  if (sig6 === "GIF87a" || sig6 === "GIF89a") return "gif";

  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "webp";
  }

  // AVIF (ISO BMFF): ....ftyp(avif|avis|mif1)
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const boxSize = buf.readUInt32BE(0);
    const brand = buf.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis") return "avif";
    if (brand === "mif1" && boxSize >= 16 && boxSize <= Math.min(buf.length, 512)) {
      for (let i = 16; i + 4 <= boxSize; i += 4) {
        const compat = buf.subarray(i, i + 4).toString("ascii");
        if (compat === "avif" || compat === "avis") return "avif";
      }
    }
  }

  return null;
}

export const POST = adminRoute(async (req, { session }) => {
  const me = session.user as { id?: string };
  const ip = clientIp(req);
  if (!(await rateLimit(`upload:${me.id ?? ip}`, 30, 600))) {
    return fail("Too many uploads. Please wait a few minutes.", 429);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Invalid upload request");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return fail("Upload a JPG, PNG, WebP, GIF, or AVIF image");

  const claimedKind = MIME_TO_KIND[file.type];
  if (!claimedKind) return fail("Upload a JPG, PNG, WebP, GIF, or AVIF image");
  if (file.size <= 0) return fail("Uploaded file is empty");
  if (file.size > 5 * 1024 * 1024) return fail("Max 5MB");

  const name = cleanSingleLine(file.name || "image");
  const extMatch = name.toLowerCase().match(/\.([a-z0-9]{1,8})$/);
  if (extMatch) {
    const extKind = EXT_TO_KIND[extMatch[1]];
    if (!extKind || extKind !== claimedKind) {
      return fail("File extension does not match the image content type");
    }
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const detectedKind = detectImageKind(buffer);
  if (!detectedKind || detectedKind !== claimedKind) {
    return fail("Invalid or unsupported image file contents");
  }

  const convertToWebp = detectedKind !== "gif";
  const uploaded = await withSpan(
    "cloudinary.upload",
    { kind: "CLIENT", attributes: { "net.peer.name": "api.cloudinary.com", bytes: file.size } },
    () =>
      withCircuitBreaker(
        "cloudinary",
        () =>
          new Promise<{ url: string; publicId: string }>((resolve, reject) => {
            cloudinary.uploader
              .upload_stream(
                // Scale down oversized originals and convert static raster photos to WebP on upload.
                // resource_type:"image" + allowed_formats makes Cloudinary reject SVG/non-raster payloads.
                {
                  folder: "clothing-store",
                  resource_type: "image",
                  allowed_formats: ["jpg", "jpeg", "png", "webp", "gif", "avif"],
                  ...(convertToWebp ? { format: "webp" } : {}),
                  overwrite: false,
                  unique_filename: true,
                  transformation: [{ width: 2000, height: 2000, crop: "limit", quality: "auto:good" }],
                },
                (err, result) =>
                  err || !result ? reject(err || new Error("Cloudinary upload failed")) : resolve({ url: result.secure_url, publicId: result.public_id })
              )
              .end(buffer);
          }),
        { failureThreshold: 5, cooldownMs: 30_000, timeoutMs: 20_000 }
      )
  );

  await audit({
    actor: session.user as any,
    action: "upload image",
    target: uploaded.publicId,
    details: JSON.stringify({ name: name.slice(0, 100), type: convertToWebp ? "webp" : detectedKind, bytes: file.size }),
    ip,
  });

  return ok({ url: uploaded.url });
}, { permission: "products:write" });
