import { useSellerProducts } from "../../../../../Backend/hooks/useSellerProducts";
import { useI18n, t } from "../../../../../i18n";
import EmptyCatalogState from "./EmptyCatalogState";
import ProductManagementList from "./ProductManagementList";
import ProductSummaryGrid from "./ProductSummaryGrid";
import TopSellingProducts from "./TopSellingProducts";
import SellerLoadError from "../SellerLoadError";
import { SellerStoreSkeleton } from "../SellerDashboardSkeleton";
import { uiText as translateUi } from "../../../../../i18n/index.js";

export default function BusinessCatalog({ mode = "store", onEditProduct, onPromoteProduct, onViewInsights, onViewProduct, insightsLocked = false }) {
  useI18n();
  const {
    summary,
    products,
    availableProducts,
    draftProducts,
    topSellingProducts,
    actionMessage,
    actionError,
    handleProductAction,
    loading,
    error,
    retry,
  } = useSellerProducts();

  if (!loading && (error || !summary)) return <SellerLoadError onRetry={retry} />;
  if (loading || !summary) return <SellerStoreSkeleton mode={mode} />;

  const storeProducts = products.filter((product) => product.status !== "draft");
  const visibleProducts = mode === "catalog" ? availableProducts : mode === "drafts" ? draftProducts : storeProducts;
  const title = mode === "catalog" ? t("urmall.biz.cat.titleCatalog") : mode === "drafts" ? t("urmall.biz.cat.titleDraft") : t("urmall.biz.cat.titleStore");
  const description =
    mode === "catalog"
      ? t("urmall.biz.cat.descCatalog")
      : mode === "drafts"
        ? t("urmall.biz.cat.descDrafts")
      : t("urmall.biz.cat.descStore");
  const emptyState =
    mode === "catalog"
      ? {
        title: t("urmall.biz.cat.emptyCatalogT"),
        description: t("urmall.biz.cat.emptyCatalogD"),
      }
      : mode === "drafts"
        ? {
          title: t("urmall.biz.cat.emptyDraftsT"),
          description: t("urmall.biz.cat.emptyDraftsD"),
        }
        : {
          title: t("urmall.biz.cat.emptyStoreT"),
          description: t("urmall.biz.cat.emptyStoreD"),
        };

  return (
    <section className="space-y-4">
      <div>
        <h3 className="text-xl font-black text-gray-950">{translateUi(title)}</h3>
        <p className="mt-1 text-sm font-medium text-gray-500">
          {translateUi(description)}
        </p>
      </div>

      {mode === "store" ? <ProductSummaryGrid summary={summary} /> : null}

      {actionMessage ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-700">
          {actionMessage}
        </div>
      ) : null}
      {actionError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">
          {actionError}
        </div>
      ) : null}

      {mode === "store" && topSellingProducts.length > 0 ? (
        <TopSellingProducts products={topSellingProducts} />
      ) : null}

      {visibleProducts.length === 0 ? (
        <EmptyCatalogState title={translateUi(emptyState.title)} description={translateUi(emptyState.description)} />
      ) : (
        <ProductManagementList
          mode={mode}
          products={visibleProducts}
          insightsLocked={insightsLocked}
          onViewProduct={onViewProduct}
          // Hosts without a product detail, editor or insights screen (the
          // Seller Board) don't offer those actions rather than dead buttons.
          canView={Boolean(onViewProduct)}
          canEdit={Boolean(onEditProduct)}
          canViewInsights={Boolean(onViewInsights)}
          onAction={(product, action) => {
            if (action === "view-product") {
              onViewProduct?.(product);
              return;
            }
            if (action === "edit-listing") {
              onEditProduct?.(product);
              return;
            }
            if (action === "insights") {
              onViewInsights?.(product);
              return;
            }
            if (action === "promote") {
              if (onPromoteProduct) {
                onPromoteProduct(product);
                return;
              }
            }
            handleProductAction(product, action);
          }}
        />
      )}
    </section>
  );
}
