import type { Metadata } from "next";
import WishlistPage from "../../features/wishlist/WishlistPage";
import { OG_IMAGE } from "../../lib/seo";
import "../../features/wishlist/wishlist.css";

const DESCRIPTION =
  "Join the Buildsys wishlist to receive early access when your spot opens up.";

export const metadata: Metadata = {
  title: "Wishlist",
  description: DESCRIPTION,
  alternates: { canonical: "/wishlist" },
  openGraph: {
    title: "Wishlist - Buildsys",
    description: DESCRIPTION,
    url: "https://buildsys.xyz/wishlist",
    type: "website",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "Wishlist - Buildsys",
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

export default function WishlistRoute() {
  return <WishlistPage />;
}
