import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import BrowserPushSettings from "@/components/BrowserPushSettings";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "Marketplace",
  description: "The Campus Tent Marketplace is coming soon.",
};

export default function MarketplacePage() {
  return (
    <>
      <Navbar />
      <main className={styles.page}>
        <div className={styles.card}>
          <span className={styles.icon} aria-hidden="true">
            <i className="fa-solid fa-store" />
          </span>
          <h1>Marketplace</h1>
          <p>Coming soon</p>
          <BrowserPushSettings marketplace />
          <Link href="/">Back to Explore</Link>
        </div>
      </main>
    </>
  );
}
