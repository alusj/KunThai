import { useSellerOverview } from "../../../../../Backend/hooks/useSellerOverview";
import { sellerSetupComplete } from "../../../../../Backend/services/marketplace/sellerDashboardShape";
import BusinessProfileCard from "./BusinessProfileCard";
import HealthScoreCard from "./HealthScoreCard";

export default function MyBizDashboardHeader({
  canEditPictures = false,
  onEditProfile,
  onOpenSection,
  onOpenPlans,
  overview,
  planName = "Free",
  planCode = "free",
  planAvailable = false,
}) {
  const fallbackOverview = useSellerOverview({ enabled: !overview });
  const { business, storeStatus, health, today, loading } = overview || fallbackOverview;

  // Not a loading surface: SellerDashboardSkeleton draws these cards' outline
  // until their real values exist.
  if (loading || !business || !storeStatus || !health || !today) return null;

  // Everything submitted: the setup card goes and the profile shows Trusted.
  const setupComplete = sellerSetupComplete(health);

  return (
    <div className="space-y-4">
      {setupComplete ? null : <HealthScoreCard health={health} onEditProfile={onEditProfile} />}
      <BusinessProfileCard
        business={business}
        canEditPictures={canEditPictures}
        setupComplete={setupComplete}
        status={storeStatus}
        onEditProfile={onEditProfile}
        onOpenSection={onOpenSection}
        onOpenPlans={onOpenPlans}
        planName={planName}
        planCode={planCode}
        planAvailable={planAvailable}
      />
    </div>
  );
}
