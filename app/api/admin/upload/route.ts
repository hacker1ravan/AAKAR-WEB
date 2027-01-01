import cloudinary from "@/lib/cloudinary";
import { adminRoute, ok, fail } from "@/lib/api";

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export const POST = adminRoute(async (req) => {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Invalid upload request");
  }
  const file = form.get("file");
  if (!(file instanceof File) || !ALLOWED_TYPES.has(file.type)) {
    return fail("Upload a JPG, PNG, WebP, GIF, or AVIF image");
  }
  if (file.size > 5 * 1024 * 1024) return fail("Max 5MB");

  const buffer = Buffer.from(await file.arrayBuffer());
  const url = await new Promise<string>((resolve, reject) => {
    cloudinary.uploader
      .upload_stream(
        // Very large originals are scaled down on upload (the shop serves smaller copies anyway).
        // resource_type:"image" + allowed_formats makes Cloudinary reject SVG/non-raster payloads.
        {
          folder: "clothing-store",
          resource_type: "image",
          allowed_formats: ["jpg", "jpeg", "png", "webp", "gif", "avif"],
          transformation: [{ width: 2000, height: 2000, crop: "limit" }],
        },
        (err, result) => (err || !result ? reject(err) : resolve(result.secure_url))
      )
      .end(buffer);
  });
  return ok({ url });
});
