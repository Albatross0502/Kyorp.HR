import React from "react";
import { useApp } from "./context/AppContext";
import { AnnouncementBar } from "./components/AnnouncementBar";
import { Header } from "./components/Header";
import { SearchOverlay } from "./components/SearchOverlay";
import { PreferencesModal } from "./components/PreferencesModal";
import { ReceiptModal } from "./components/ReceiptModal";
import { Toast } from "./components/Toast";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { Footer } from "./components/Footer";
import { HomePage } from "./pages/HomePage";
import { AboutPage } from "./pages/AboutPage";
import { CollectionsPage } from "./pages/CollectionsPage";
import { CategoryPage } from "./pages/CategoryPage";
import { ProductDetailPage } from "./pages/ProductDetailPage";
import { InstitutionalPage } from "./pages/InstitutionalPage";
import { ContactPage } from "./pages/ContactPage";
import { CartPage } from "./pages/CartPage";
import { WishlistPage } from "./pages/WishlistPage";
import { OrderTrackPage } from "./pages/OrderTrackPage";
import { AdminPage } from "./pages/AdminPage";
import { PolicyPage } from "./pages/PolicyPage";

export const App: React.FC = () => {
  const { route } = useApp();

  const renderView = () => {
    switch (route.view) {
      case "about":
        return <AboutPage />;
      case "collections":
        return <CollectionsPage />;
      case "category":
        return <CategoryPage />;
      case "product":
        return <ProductDetailPage />;
      case "institutional":
        return <InstitutionalPage />;
      case "contact":
        return <ContactPage />;
      case "cart":
        return <CartPage />;
      case "wishlist":
        return <WishlistPage />;
      case "track":
        return <OrderTrackPage />;
      case "admin":
        return <AdminPage />;
      case "shipping":
      case "returns":
      case "privacy":
      case "terms":
        return <PolicyPage policyKey={route.view} />;
      case "home":
      default:
        return <HomePage />;
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F6F1E7] text-[#12100E]">
      <div className="print:hidden">
        <AnnouncementBar />
        <Header />
      </div>
      <main id="app-viewport" className="flex-1">
        {renderView()}
      </main>
      <div className="print:hidden">
        <Footer />
      </div>
      <SearchOverlay />
      <PreferencesModal />
      <ReceiptModal />
      <Toast />
      <OfflineIndicator />
    </div>
  );
};
