export interface ProductVariant {
  id: string;
  sku: string;
  variantName: string;
  attributes: Record<string, string>;
  price: number;
  compareAtPrice?: number;
  stock: number;
  isDefault: boolean;
  isActive: boolean;
  needsPricing: boolean;
}

export interface Product {
  id: string;
  slug: string;
  name: string;
  nameHi: string;
  description: string;
  price: number;
  mrp: number;
  image: string;
  images: string[] | Array<{ id: string; url: string; altText?: string; isPrimary?: boolean }>;
  category: string;
  categorySlug: string;
  variantType?: string;
  tags: string[];
  badges: string[];
  rating: number;
  reviewCount: number;
  inStock: boolean;
  isFeatured: boolean;
  material?: string;
  weight?: string;
  pujaGuide?: string;
  ingredients?: string[];
  variants?: ProductVariant[];
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  nameHi: string;
  nameSanskrit: string;
  description: string;
  image: string;
  productCount: number;
}

export interface Occasion {
  id: string;
  slug: string;
  name: string;
  nameHi: string;
  description: string;
  image: string;
  date: string;
  products: string[];
}

export interface Review {
  id: string;
  userName: string;
  city: string;
  rating: number;
  comment: string;
  date: string;
  verified: boolean;
  image?: string;
}

export interface CartItem {
  product: Product;
  variantId: string;
  variantName: string;
  sku: string;
  price: number;
  quantity: number;
}

export type LiveDarshanStatus = "OFFLINE" | "SCHEDULED" | "LIVE" | "ENDED";

export interface AartiScheduleItem {
  name: string;
  time: string;
  active: boolean;
}

export interface LiveDarshan {
  id: string;
  slug?: string;
  title: string;
  temple: string;
  templeName?: string;
  deity: string;
  location: string;
  currentAarti?: string | null;
  description?: string | null;
  status?: LiveDarshanStatus;
  isLive: boolean;
  scheduledAt: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  viewerCount: number;
  thumbnailUrl: string;
  playbackId?: string | null;
  streamUrl?: string | null;
  aartiSchedule?: AartiScheduleItem[];
  reactionCounts?: Record<string, number>;
  isFeatured?: boolean;
}
