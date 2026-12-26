import type { Metadata } from "next";
import WishlistPage from "../../features/wishlist/WishlistPage";
import { OG_IMAGE } from "../../lib/seo";
import "../../features/wishlist/wishlist.css";

const DESCRIPTION =
  "Leave an email if you want Buildsys updates. The workspace is already free to use.";

export const metadata: Metadata = {
  title: "Wishlist",
  description: DESCRIPTION,
  alternates: { canonical: "/wishlist" },
  robots: { index: false, follow: false },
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
