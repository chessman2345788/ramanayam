import type { Metadata } from "next";
import HomePage from "./(shop)/home/page";

export const metadata: Metadata = {
  title: "Ramayanam — Sacred Rituals, Modern Living",
  description:
    "A premium spiritual lifestyle brand. Handcrafted puja essentials, artisan idols, brass diyas, rudraksha malas, and sacred décor — curated for the modern devotee. Delivered pan-India with reverence.",
  alternates: {
    canonical: "https://ramayanam.in",
  },
  openGraph: {
    title: "Ramayanam — Sacred Rituals, Modern Living",
    description:
      "A premium spiritual lifestyle brand. Handcrafted puja essentials curated for the modern devotee.",
    url: "https://ramayanam.in",
  },
};

export default function Home() {
  return <HomePage />;
}
