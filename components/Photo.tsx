import { cld, cldSet } from "@/lib/img";

// A responsive, lazy-loaded image with explicit intrinsic dimensions to minimize Cumulative Layout Shift (CLS).
export default function Photo({
  src, alt, width, height, sizes, className, priority = false,
}: {
  src: string;
  alt: string;
  width: number;
  height?: number;
  sizes?: string;
  className?: string;
  priority?: boolean;
}) {
  return (
    <img
      src={cld(src, width)}
      srcSet={cldSet(src, [Math.round(width / 2), width, width * 2])}
      sizes={sizes}
      alt={alt}
      width={width}
      height={height ?? Math.round((width * 4) / 3)}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding={priority ? "sync" : "async"}
      className={className}
    />
  );
}
