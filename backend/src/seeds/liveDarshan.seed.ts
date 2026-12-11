import { LiveStreamStatus } from "@prisma/client";
import { prisma } from "../prisma";
import logger from "../components/logger";

const DEFAULT_AARTI_SCHEDULE = [
  { name: "Mangla Aarti", time: "03:00 AM", active: false },
  { name: "Morning Aarti", time: "05:30 AM", active: false },
  { name: "Bhog Aarti", time: "11:15 AM", active: false },
  { name: "Sandhya Aarti", time: "07:00 PM", active: false },
  { name: "Shayan Aarti", time: "10:30 PM", active: false },
];

export async function seedLiveDarshanStreams(): Promise<void> {
  const streams = [
    {
      slug: "kashi-vishwanath",
      title: "Kashi Vishwanath Mangala Aarti",
      templeName: "Kashi Vishwanath Temple",
      location: "Varanasi, Uttar Pradesh",
      deity: "Lord Shiva",
      currentAarti: "Morning Aarti",
      description:
        "Sacred daily darshan and scheduled aarti stream from Shri Kashi Vishwanath Dham, Varanasi.",
      thumbnailUrl:
        "https://images.unsplash.com/photo-1627894483216-2138af692e32?q=80&w=800&auto=format&fit=crop",
      playbackId: null,
      streamUrl: null,
      status: LiveStreamStatus.SCHEDULED,
      scheduledAt: new Date(Date.now() + 3600 * 1000),
      aartiSchedule: DEFAULT_AARTI_SCHEDULE,
      isFeatured: true,
      isActive: true,
    },
    {
      slug: "tirupati-balaji",
      title: "Tirupati Balaji Suprabhatam",
      templeName: "Tirumala Tirupati Devasthanams",
      location: "Tirupati, Andhra Pradesh",
      deity: "Lord Venkateswara",
      currentAarti: "Suprabhatam Seva",
      description:
        "Scheduled Suprabhatam and sacred darshan broadcast from Tirumala Venkateswara Temple.",
      thumbnailUrl:
        "https://images.unsplash.com/photo-1567591414240-e14b533d3958?q=80&w=800&auto=format&fit=crop",
      playbackId: null,
      streamUrl: null,
      status: LiveStreamStatus.SCHEDULED,
      scheduledAt: new Date(Date.now() + 7200 * 1000),
      aartiSchedule: [
        { name: "Suprabhatam", time: "03:00 AM", active: false },
        { name: "Thomala Seva", time: "04:30 AM", active: false },
        { name: "Archana", time: "05:30 AM", active: false },
        { name: "Night Ekanta Seva", time: "11:30 PM", active: false },
      ],
      isFeatured: false,
      isActive: true,
    },
    {
      slug: "siddhivinayak",
      title: "Siddhivinayak Evening Aarti",
      templeName: "Siddhivinayak Temple",
      location: "Mumbai, Maharashtra",
      deity: "Lord Ganesh",
      currentAarti: "Shej Aarti",
      description:
        "Daily darshan and evening aarti broadcast from Shree Siddhivinayak Ganapati Temple, Prabhadevi.",
      thumbnailUrl:
        "https://images.unsplash.com/photo-1567591376020-f56b009e5ff4?q=80&w=800&auto=format&fit=crop",
      playbackId: null,
      streamUrl: null,
      status: LiveStreamStatus.OFFLINE,
      scheduledAt: new Date(Date.now() + 14400 * 1000),
      aartiSchedule: [
        { name: "Kakad Aarti", time: "05:30 AM", active: false },
        { name: "Naivedya", time: "12:05 PM", active: false },
        { name: "Dhoop Aarti", time: "07:00 PM", active: false },
        { name: "Shej Aarti", time: "09:50 PM", active: false },
      ],
      isFeatured: false,
      isActive: true,
    },
  ];

  for (const s of streams) {
    await prisma.liveStream.upsert({
      where: { slug: s.slug },
      update: {},
      create: s,
    });
  }

  logger.info("Live Darshan default temple streams verified/seeded.");
}
