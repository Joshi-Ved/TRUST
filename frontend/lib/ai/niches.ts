/**
 * Content niches. `keywords` detect a creator's niche from their posts; `voice` is how sponsored
 * content is usually framed in that niche, used when the creator's own posts cannot be analysed.
 */
export interface Niche {
  id: string;
  label: string;
  keywords: string[];
  voice: {
    audience: string; // who is reading
    cta: string;
  };
}

export const NICHES: Niche[] = [
  {
    id: "crypto",
    label: "Crypto / Web3",
    keywords: ["crypto", "web3", "eth", "ethereum", "bitcoin", "btc", "defi", "onchain", "on-chain", "token", "wallet", "nft", "l2", "dao", "solana", "staking", "airdrop", "blockchain"],
    voice: {
      audience: "builders and on-chain users",
      cta: "DYOR, then try it:",
    },
  },
  {
    id: "tech",
    label: "Tech / Software",
    keywords: ["ai", "app", "software", "code", "coding", "developer", "startup", "saas", "product", "launch", "api", "gadget", "iphone", "android", "laptop", "build", "shipping"],
    voice: {
      audience: "people who build and buy tech",
      cta: "Try it here:",
    },
  },
  {
    id: "finance",
    label: "Finance / Investing",
    keywords: ["money", "invest", "investing", "stocks", "market", "finance", "savings", "budget", "income", "wealth", "portfolio", "trading", "fed", "rates", "tax"],
    voice: {
      audience: "people managing their money",
      cta: "Details here (not financial advice):",
    },
  },
  {
    id: "gaming",
    label: "Gaming",
    keywords: ["game", "gaming", "gamer", "stream", "twitch", "fps", "rpg", "console", "ps5", "xbox", "nintendo", "esports", "patch", "ranked", "speedrun"],
    voice: {
      audience: "players and stream viewers",
      cta: "Go check it out:",
    },
  },
  {
    id: "fitness",
    label: "Fitness / Health",
    keywords: ["fitness", "gym", "workout", "training", "health", "protein", "run", "running", "lift", "diet", "nutrition", "sleep", "wellness", "yoga", "steps"],
    voice: {
      audience: "people working on their health",
      cta: "See it here:",
    },
  },
  {
    id: "beauty",
    label: "Beauty / Fashion",
    keywords: ["beauty", "skincare", "makeup", "fashion", "outfit", "style", "hair", "glow", "routine", "ootd", "lipstick", "serum", "wardrobe"],
    voice: {
      audience: "followers who trust your taste",
      cta: "Linking it here:",
    },
  },
  {
    id: "food",
    label: "Food / Cooking",
    keywords: ["food", "recipe", "cook", "cooking", "kitchen", "eat", "restaurant", "chef", "bake", "baking", "meal", "dinner", "taste", "coffee"],
    voice: {
      audience: "people who love to eat and cook",
      cta: "Find it here:",
    },
  },
  {
    id: "travel",
    label: "Travel",
    keywords: ["travel", "trip", "flight", "hotel", "beach", "city", "explore", "visa", "airport", "backpacking", "itinerary", "vacation", "nomad"],
    voice: {
      audience: "people planning their next trip",
      cta: "Plan yours here:",
    },
  },
  {
    id: "education",
    label: "Education / Explainers",
    keywords: ["learn", "explain", "explained", "how", "why", "thread", "guide", "lesson", "study", "science", "history", "facts", "tutorial"],
    voice: {
      audience: "people who want to understand things",
      cta: "Learn more:",
    },
  },
  {
    id: "lifestyle",
    label: "Lifestyle / Entertainment",
    keywords: ["life", "day", "vlog", "family", "funny", "music", "movie", "weekend", "friends", "love", "home", "challenge"],
    voice: {
      audience: "your community",
      cta: "Check it out:",
    },
  },
];

/** The niche with this id, or null. */
export const nicheById = (id?: string | null) => NICHES.find((n) => n.id === id) ?? null;

/** Picks the niche whose keywords appear most across the given texts. Null when nothing matches. */
export function detectNiche(texts: string[]): Niche | null {
  const words = texts.join(" ").toLowerCase().match(/[a-z0-9$#-]+/g) ?? [];
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w.replace(/^[#$]/, ""), (counts.get(w.replace(/^[#$]/, "")) ?? 0) + 1);
  let best: Niche | null = null;
  let bestScore = 0;
  for (const n of NICHES) {
    const score = n.keywords.reduce((a, k) => a + (counts.get(k) ?? 0), 0);
    if (score > bestScore) [best, bestScore] = [n, score];
  }
  return bestScore >= 3 ? best : null;
}
