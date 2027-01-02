import { z } from "zod";
import { isStateCode } from "./gst";
import { cleanSingleLine, stripControlChars } from "./sanitize";

const line = (min = 0, max = 120) =>
  z.string().transform(cleanSingleLine).pipe(z.string().min(min).max(max));
const multi = (min = 0, max = 5000) =>
  z.string().transform((v) => stripControlChars(v, true)).pipe(z.string().min(min).max(max));

const httpUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((v) => /^https?:\/\//i.test(v), "URL must start with http:// or https://");
const isValidDateOnly = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const dateOnly = z.string().refine(isValidDateOnly, "Enter a valid date (YYYY-MM-DD)");
const MAX_INT4 = 2_000_000_000;

export const productSchema = z
  .object({
    name: line(1, 120),
    description: multi(1, 5000),
    price: z.number().int().positive().max(MAX_INT4), // paise
    comparePrice: z.number().int().min(0).max(MAX_INT4), // MRP in paise, 0 = no sale
    category: line(1, 40),
    images: z.array(httpUrl).min(1).max(20),
    codAvailable: z.boolean(),
    active: z.boolean(),
    gstRate: z.number().int().min(0).max(40),
    hsnCode: z.string().trim().regex(/^(\d{4,8})?$/, "HSN code must be 4 to 8 digits"),
    variants: z
      .array(
        z.object({
          id: z.string().optional(),
          size: line(1, 40),
          color: line(1, 40),
          stock: z.number().int().min(0).max(100_000),
        })
      )
      .min(1)
      .max(100),
  })
  .refine((d) => d.comparePrice === 0 || d.comparePrice > d.price, {
    path: ["comparePrice"],
    message: "MRP must be higher than the selling price",
  })
  .refine(
    (d) => {
      const seen = new Set<string>();
      for (const v of d.variants) {
        const k = `${v.size.toLowerCase()}\0${v.color.toLowerCase()}`;
        if (seen.has(k)) return false;
        seen.add(k);
      }
      return true;
    },
    { path: ["variants"], message: "Each size and color combination must be unique" }
  );

export const categorySchema = z.object({
  name: line(1, 40),
  imageUrl: z.union([httpUrl, z.literal("")]),
  position: z.number().int().min(0).max(100_000),
  active: z.boolean(),
  codAvailable: z.boolean(),
  sizeChart: multi(0, 3000),
});

export const couponSchema = z
  .object({
    code: z.string().trim().regex(/^[A-Za-z0-9]{3,20}$/, "letters and numbers only"),
    type: z.enum(["percent", "fixed"]),
    value: z.number().int().positive().max(MAX_INT4),
    minOrder: z.number().int().min(0).max(MAX_INT4),
    maxDiscount: z.number().int().min(0).max(MAX_INT4),
    usageLimit: z.number().int().min(0).max(MAX_INT4),
    perUserLimit: z.number().int().min(0).max(MAX_INT4),
    expiresAt: dateOnly.nullable(),
    active: z.boolean(),
  })
  .refine((d) => d.type !== "percent" || d.value <= 100, { path: ["value"], message: "max 100" });

export const couponData = (b: z.infer<typeof couponSchema>) => ({
  ...b,
  code: b.code.toUpperCase(),
  expiresAt: b.expiresAt ? new Date(`${b.expiresAt}T23:59:59+05:30`) : null,
});

// must start with / (not //) or http(s)://, so javascript: links are impossible
const link = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === "" || /^(\/(?!\/)|https?:\/\/)/.test(v), "Link must start with / or https://");

export const bannerSchema = z
  .object({
    imageUrl: httpUrl,
    title: line(0, 80),
    subtitle: line(0, 160),
    buttonText: line(0, 30),
    linkUrl: link,
    position: z.number().int().min(0).max(100_000),
    active: z.boolean(),
    startsAt: dateOnly.nullable(),
    endsAt: dateOnly.nullable(),
  })
  .refine((d) => !d.startsAt || !d.endsAt || d.startsAt <= d.endsAt, {
    path: ["endsAt"],
    message: "End date must be after start date",
  });

export const bannerData = (b: z.infer<typeof bannerSchema>) => ({
  ...b,
  startsAt: b.startsAt ? new Date(`${b.startsAt}T00:00:00+05:30`) : null,
  endsAt: b.endsAt ? new Date(`${b.endsAt}T23:59:59+05:30`) : null,
});

export const addressSchema = z.object({
  label: line(0, 30),
  name: line(1, 80),
  phone: z.string().regex(/^[6-9]\d{9}$/, "Mobile number must be 10 digits"),
  pincode: z.string().regex(/^[1-9]\d{5}$/, "Pincode must be 6 digits"),
  state: z.string().refine(isStateCode, "Choose a state"),
  address: z.string().transform((v) => stripControlChars(v, true)).pipe(z.string().min(10, "Enter the full address").max(300)),
  isDefault: z.boolean(),
});
