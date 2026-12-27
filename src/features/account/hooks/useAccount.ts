import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useWishlistStore } from "@/store/wishlist";

export type Tab = "orders" | "wishlist" | "addresses" | "reminders" | "settings";

const VALID_TABS = new Set<Tab>(["orders", "wishlist", "addresses", "reminders", "settings"]);

export function useAccount() {
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get("tab") as Tab | null;
  const [activeTab, setActiveTab] = useState<Tab>(() =>
    initialTabParam && VALID_TABS.has(initialTabParam) ? initialTabParam : "orders"
  );
  const { items: wishlistItems } = useWishlistStore();
  const [reminders, setReminders] = useState<{ [key: string]: boolean }>({
    "Ganesh Chaturthi": true,
    "Navratri": false,
    "Diwali": true,
  });

  const toggleReminder = (festival: string) => {
    setReminders((prev) => ({ ...prev, [festival]: !prev[festival] }));
  };

  return {
    activeTab,
    setActiveTab,
    wishlistItems,
    reminders,
    toggleReminder,
  };
}
export default useAccount;
