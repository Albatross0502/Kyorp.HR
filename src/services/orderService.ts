import type {
  CartItem,
  CurrencyCode,
  OrderCustomerDetails,
  OrderRequestPayload,
} from "../types";
import { apiRequest, type ServiceResult } from "./apiClient";

export const orderService = {
  async submitOrderRequest(
    cart: readonly CartItem[],
    customer: OrderCustomerDetails,
    currencyPreference: CurrencyCode,
  ): Promise<ServiceResult<OrderRequestPayload>> {
    const items = cart.map((item) => ({
      sku: item.sku,
      quantity: item.qty,
    }));

    const res = await apiRequest<{
      ok: true;
      mode: "server_saved";
      notice: string;
      data: OrderRequestPayload;
    }>("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        customer,
        currencyPreference,
        items,
      }),
    });

    return {
      ok: true,
      mode: res.mode,
      data: res.data,
      notice: res.notice,
    };
  },

  async lookupOrder(referenceId: string, email: string): Promise<OrderRequestPayload> {
    const ref = encodeURIComponent(referenceId.trim().toUpperCase());
    const em = encodeURIComponent(email.trim());
    const res = await apiRequest<{ ok: true; data: OrderRequestPayload }>(
      `/api/orders/${ref}?email=${em}`,
    );
    return res.data;
  },
};
