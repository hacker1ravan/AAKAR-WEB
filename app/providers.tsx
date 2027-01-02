"use client";
import { SessionProvider } from "next-auth/react";
import { CartProvider } from "@/components/CartProvider";
import { WishlistProvider } from "@/components/WishlistProvider";
import NavigationFeedback from "@/components/NavigationFeedback";
import { ToastProvider } from "@/components/ToastProvider";

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider refetchOnWindowFocus={false}>
      <ToastProvider>
        <CartProvider>
          <WishlistProvider>
            <NavigationFeedback />
            {children}
          </WishlistProvider>
        </CartProvider>
      </ToastProvider>
    </SessionProvider>
  );
}
