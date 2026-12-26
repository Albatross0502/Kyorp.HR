import React from "react";
import { WifiOff } from "lucide-react";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 border border-[#DFC38D]/40 bg-[#121D17] px-3.5 py-2 text-[12px] font-medium text-[#F6F1E7] shadow-lg"
    >
      <WifiOff className="h-3.5 w-3.5 text-[#DFC38D]" aria-hidden="true" />
      <span>Offline mode — showing cached app shell</span>
    </div>
  );
};
