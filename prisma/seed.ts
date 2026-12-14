import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

// In production (incl. Vercel builds) the owner credentials MUST come
// from SEED_OWNER_EMAIL / SEED_OWNER_PASSWORD. The defaults below are
// local-development only and must never create a production login.
const IS_PRODUCTION =
  process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
if (
  IS_PRODUCTION &&
  (!process.env.SEED_OWNER_EMAIL || !process.env.SEED_OWNER_PASSWORD)
) {
  throw new Error(
    "Refusing to seed in production without SEED_OWNER_EMAIL and " +
      "SEED_OWNER_PASSWORD set (default credentials are local-dev only).",
  );
}
const OWNER_EMAIL = process.env.SEED_OWNER_EMAIL ?? "owner@socialshub.local";
const OWNER_PASSWORD = process.env.SEED_OWNER_PASSWORD ?? "socialshub-dev-123";

const CLIENTS = [
  {
    name: "Krishi Bazar",
    slug: "krishi-bazar",
    tagline: "কৃষকের পাশে, প্রতিদিন — স্মার্ট কৃষি সরঞ্জাম",
    website: "https://krishibazar.si",
    whatsapp: "+8801647221566",
    brand: {
      voice: "Bangla, practical, farmer-first. Benefit-led, no invented claims or prices beyond the website.",
      audience: "Farmers and smallholders in Bangladesh, especially Rangpur region.",
      language: "bn",
      colors: "Green / earth tones",
      guidelines: "Always use the real KrishiBazar logo and real product photos. Cross-post Facebook + Instagram with adapted captions.",
      restrictedTerms: "Do not invent discounts, delivery promises, or customer counts.",
    },
  },
  {
    name: "TurfFlow",
    slug: "turfflow",
    tagline: "টার্ফ বুকিং এখন আরও সহজ — নিজের ব্র্যান্ডে নিজের বুকিং ওয়েবসাইট",
    website: "https://turfflow.si",
    whatsapp: "+8801647221566",
    brand: {
      voice: "Bangla, professional SaaS tone. Speak to turf owners, not slot bookers.",
      audience: "Football turf owners in Bangladesh.",
      language: "bn",
      colors: "Green / black",
      guidelines: "Never invent prices; pricing depends on scope, invite to WhatsApp for a demo.",
      restrictedTerms: "Do not promise fully automatic comment replies or inbox messages.",
    },
  },
  {
    name: "Raifa's Mart",
    slug: "raifas-mart",
    tagline: "ছোট্ট ছোট্ট জিনিসে সাজুক আপনার প্রিয় মুহূর্তগুলো 🌸",
    website: "https://raifasmart.com",
    whatsapp: "+8801647221566",
    brand: {
      voice: "Bangla, warm, emoji-led, benefit bullets, inbox-to-order CTA.",
      audience: "Home-decor and lifestyle shoppers in Bangladesh.",
      language: "bn",
      colors: "Soft pink / pastel",
      guidelines: "No prices in magnet posts; inbox/WhatsApp CTA only.",
      restrictedTerms: "Do not repeat unverified website claims (customer counts, ratings).",
    },
  },
  {
    name: "Rafiq Rides",
    slug: "rafiq-rides",
    tagline: "রংপুরে নিরাপদ ও আরামদায়ক যাতায়াত",
    website: null,
    whatsapp: null,
    brand: {
      voice: "Bangla, friendly and local.",
      audience: "Riders in Rangpur.",
      language: "bn",
      colors: null,
      guidelines: "Confirm service details with the owner before publishing offers.",
      restrictedTerms: null,
    },
  },
  {
    name: "Tasty Club",
    slug: "tasty-club",
    tagline: "প্রতিদিনের খাবারে নতুন স্বাদ",
    website: null,
    whatsapp: null,
    brand: {
      voice: "Bangla, appetising, short and punchy.",
      audience: "Food lovers in Rangpur.",
      language: "bn",
      colors: null,
      guidelines: "Use real food photos only; confirm menu/prices before posting.",
      restrictedTerms: null,
    },
  },
];

const SAVED_REPLIES: Record<
  string,
  { title: string; body: string; category: string }[]
> = {
  turfflow: [
    {
      title: "Price / demo",
      category: "price",
      body: "আসসালামু আলাইকুম! দামটা নির্ভর করে আপনার টার্ফের প্রয়োজন ও ফিচারের ওপর। ফ্রি ডেমো দেখতে WhatsApp করুন: +880 1647-221566 — আমরা শীঘ্রই আপনাকে ইনবক্সে মেসেজ পাঠাচ্ছি, অনুগ্রহ করে ইনবক্স চেক করুন।",
    },
    {
      title: "Slot booking clarification",
      category: "info",
      body: "আসসালামু আলাইকুম! TurfFlow টার্ফ মালিকদের জন্য নিজের ব্র্যান্ডে বুকিং ওয়েবসাইট তৈরি করে — এখানে সরাসরি স্লট বুকিং হয় না। আপনার পছন্দের টার্ফের পেজ/নম্বরে যোগাযোগ করুন। ধন্যবাদ!",
    },
    {
      title: "Thank you",
      category: "general",
      body: "ধন্যবাদ আপনার আগ্রহের জন্য! আরো জানতে turfflow.si দেখুন অথবা WhatsApp করুন: +880 1647-221566",
    },
  ],
  "krishi-bazar": [
    {
      title: "Price / order",
      category: "price",
      body: "আসসালামু আলাইকুম! দাম ও অর্ডারের জন্য অনুগ্রহ করে ইনবক্স করুন অথবা WhatsApp করুন: +880 1647-221566। বিস্তারিত দেখুন krishibazar.si — আমরা শীঘ্রই আপনাকে ইনবক্সে মেসেজ পাঠাচ্ছি, অনুগ্রহ করে ইনবক্স চেক করুন।",
    },
    {
      title: "Delivery question",
      category: "order",
      body: "আসসালামু আলাইকুম! আপনার জেলা ও ঠিকানা ইনবক্সে পাঠান, ডেলিভারির বিস্তারিত জানিয়ে দিচ্ছি। WhatsApp: +880 1647-221566",
    },
    {
      title: "Thank you",
      category: "general",
      body: "ধন্যবাদ! কৃষকের পাশে, প্রতিদিন — Krishi Bazar। আরো পণ্য দেখুন krishibazar.si",
    },
  ],
};

async function main() {
  const passwordHash = await bcrypt.hash(OWNER_PASSWORD, 12);

  const owner = await prisma.user.upsert({
    where: { email: OWNER_EMAIL },
    update: { name: "Rafiqul Islam", passwordHash },
    create: { name: "Rafiqul Islam", email: OWNER_EMAIL, passwordHash },
  });

  const workspace = await prisma.workspace.upsert({
    where: { slug: "rafiq-agency" },
    // M10: owner workspace is on the agency plan so plan limits never
    // block the owner (new self-serve workspaces default to free).
    update: { name: "Rafiq Agency", plan: "agency" },
    create: { name: "Rafiq Agency", slug: "rafiq-agency", type: "agency", timezone: "Asia/Dhaka", plan: "agency" },
  });

  await prisma.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId: workspace.id, userId: owner.id } },
    update: { role: "owner" },
    create: { workspaceId: workspace.id, userId: owner.id, role: "owner" },
  });

  for (const c of CLIENTS) {
    const client = await prisma.client.upsert({
      where: { workspaceId_slug: { workspaceId: workspace.id, slug: c.slug } },
      update: { name: c.name, tagline: c.tagline, website: c.website, whatsapp: c.whatsapp },
      create: {
        workspaceId: workspace.id,
        name: c.name,
        slug: c.slug,
        tagline: c.tagline,
        website: c.website,
        whatsapp: c.whatsapp,
      },
    });
    await prisma.brandProfile.upsert({
      where: { clientId: client.id },
      update: { ...c.brand },
      create: { clientId: client.id, ...c.brand },
    });

    // M6 saved replies for the two brands with live comment traffic.
    // Honest wording only — no invented prices; price/demo/order go to
    // WhatsApp/inbox where a human confirms the details.
    const savedReplies = SAVED_REPLIES[c.slug] ?? [];
    for (const reply of savedReplies) {
      const existing = await prisma.savedReply.findFirst({
        where: { clientId: client.id, title: reply.title },
      });
      if (!existing) {
        await prisma.savedReply.create({
          data: { workspaceId: workspace.id, clientId: client.id, ...reply },
        });
      }
    }
  }

  console.log(`Seeded workspace "${workspace.name}" with ${CLIENTS.length} clients.`);
  console.log(`Owner login: ${OWNER_EMAIL} (password not logged).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
