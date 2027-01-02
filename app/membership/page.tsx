import PricingProposalPage from "@/app/components/public/PricingProposalPage";
import { createPublicPageMetadata } from "@/app/lib/public-page-metadata";

export const metadata = createPublicPageMetadata(
  "JoyHeart Membership & Boost Pricing",
  "Compare proposed JoyHeart Free, Premium and Elite membership plans and optional profile Boost packages. Payments are not yet available.",
  "/membership",
  false,
);

export default function Page() {
  return <PricingProposalPage />;
}
