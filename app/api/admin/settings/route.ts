import { revalidatePath } from "next/cache";
import { z } from "zod";
import { GSTIN_PATTERN } from "@/lib/gst";
import { couriersProblem } from "@/lib/couriers";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok } from "@/lib/api";
import { getFreshSettings, revalidateSettings } from "@/lib/settings";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const httpUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((v) => /^https?:\/\//i.test(v), "URL must start with http:// or https://");
const optUrl = z.union([httpUrl, z.literal("")]);

const schema = z.object({
  siteName: z.string().trim().min(1).max(120),
  tagline: z.string().max(240),
  logoUrl: optUrl,
  faviconUrl: optUrl,
  primaryColor: hex,
  secondaryColor: hex,
  accentColor: hex,
  backgroundColor: hex,
  surfaceColor: hex,
  textColor: hex,
  borderColor: hex,
  metaTitle: z.string().max(70),
  metaDescription: z.string().max(160),
  metaKeywords: z.string().max(500),
  ogImageUrl: optUrl,
  siteUrl: httpUrl,
  allowIndexing: z.boolean(),
  googleAnalyticsId: z.string().trim().regex(/^(G-[A-Z0-9]+|GT-[A-Z0-9]+|AW-\d+|UA-\d+-\d+)?$/i, "Enter a valid GA ID"),
  searchConsoleCode: z.string().max(200),
  contactEmail: z.string().email().max(200),
  contactPhone: z.string().max(40),
  address: z.string().max(500),
  instagramUrl: optUrl,
  facebookUrl: optUrl,
  announcement: z.string().max(300),
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string().max(500),
  returnWindowDays: z.number().int().min(0).max(90),
  returnPolicy: z.string().max(4000),
  shippingFlatRate: z.number().int().min(0).max(100_000_000),
  freeShippingAbove: z.number().int().min(0).max(100_000_000),
  lowStockThreshold: z.number().int().min(0).max(1000),
  codEnabled: z.boolean(),
  codFee: z.number().int().min(0).max(100_000_000),
  codMaxOrder: z.number().int().min(0).max(100_000_000),
  deliveryPincodes: z.string().max(50_000),
  codPincodes: z.string().max(50_000),
  gstin: z.string().trim().toUpperCase().refine((v) => v === "" || GSTIN_PATTERN.test(v), "Enter a valid 15-character GSTIN"),
  couriers: z.string().max(2000).superRefine((v, ctx) => {
    const problem = couriersProblem(v);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  }),
  invoicePrefix: z.string().trim().max(10).regex(/^[A-Za-z0-9_-]*$/, "Use letters, numbers, - or _ only"),
  gstOnShipping: z.number().int().min(0).max(40),
  whatsappNumber: z.string().regex(/^\d{0,15}$/, "digits only"),
});

export const GET = adminRoute(async () => ok(await getFreshSettings()), { permission: "settings:read" });

export const PUT = adminRoute(async (_, { body }) => {
  const data = { ...body, siteUrl: body.siteUrl.replace(/\/$/, "") };
  const saved = await prisma.siteSettings.upsert({
    where: { id: "main" },
    update: data,
    create: { id: "main", ...data },
  });
  revalidateSettings();
  revalidatePath("/", "layout");
  return ok(saved);
}, { schema, permission: "settings:write" });
