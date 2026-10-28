import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const { topic = "", creatorHandle = "", platform = "YouTube" } = await req.json();

    const lowerTopic = (topic || "").toLowerCase();

    let brief = {
      productName: topic || "Web3 Protocol",
      keyMessage: "Decentralized escrow secures creator compensation;\nPayment unlocks upon real-time proof of reach;\nNo invoices, no intermediaries, instant settlement.",
      link: "https://trust-protocol.io/escrow",
      mention: creatorHandle.replace(/^@/, "") || "trust_protocol",
      suggestedViews: 10000,
    };

    if (lowerTopic.includes("autoencoder") || lowerTopic.includes("gen ai") || lowerTopic.includes("ai")) {
      brief = {
        productName: "Generative AI Autoencoder Suite",
        keyMessage: "Explain latent space compression vs generative reconstruction;\nHighlight real-time anomaly detection in social engagement data;\nShow how autoencoders filter synthetic bot spam from actual human reach.",
        link: "https://trust-protocol.io/gen-ai",
        mention: creatorHandle.replace(/^@/, "") || "TrustAI",
        suggestedViews: 15000,
      };
    } else if (lowerTopic.includes("metamask") || lowerTopic.includes("wallet")) {
      brief = {
        productName: "MetaMask Smart Wallet",
        keyMessage: "Self-custodial onboarding in 30 seconds with no seed phrase anxiety;\nDirect browser extension support for decentralized dApps;\nFull EVM threshold signature support for instant escrow releases.",
        link: "https://metamask.io/download",
        mention: "MetaMask",
        suggestedViews: 12000,
      };
    } else if (lowerTopic.includes("bda") || lowerTopic.includes("hadoop") || lowerTopic.includes("big data")) {
      brief = {
        productName: "Hadoop & Hive Analytics Lakehouse",
        keyMessage: "Distributed MapReduce for Shannon comment entropy calculation;\nBi-directional Sqoop ETL pipeline between relational stores and HDFS;\nServerless HiveQL querying over terabytes of social media engagement partitions.",
        link: "https://trust-protocol.io/bigdata",
        mention: "ApacheHadoop",
        suggestedViews: 20000,
      };
    }

    return NextResponse.json({ success: true, brief });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to generate AI brief" }, { status: 500 });
  }
}
