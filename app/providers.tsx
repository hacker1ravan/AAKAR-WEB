"use client";
import { SessionProvider } from "next-auth/react";
import { CartProvider } from "@/components/CartProvider";
import { WishlistProvider } from "@/components/WishlistProvider";
import NavigationFeedback from "@/components/NavigationFeedback";

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider refetchOnWindowFocus={false}>
      <CartProvider>
        <WishlistProvider>
          <NavigationFeedback />
          {children}
        </WishlistProvider>
      </CartProvider>
    </SessionProvider>
  );
}
