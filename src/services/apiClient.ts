import type { SubmissionMode } from "../types";

export const API_CONFIG = {
  baseUrl: (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, ""),
  mode: "remote" as "local_demo" | "remote",
};

export interface ServiceResult<T> {
  readonly ok: true;
  readonly mode: SubmissionMode;
  readonly data: T;
  readonly notice: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: Record<string, string>;

  constructor(message: string, status = 500, fieldErrors: Record<string, string> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const { token, headers: customHeaders, ...rest } = options;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(rest.body ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(customHeaders as Record<string, string> | undefined),
  };

  let response: Response;
  try {
    response = await fetch(`${API_CONFIG.baseUrl}${path}`, {
      ...rest,
      headers,
    });
  } catch {
    throw new ApiError(
      "Unable to reach the KYORP backend server right now. Please try again shortly.",
      0,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  let body: Record<string, unknown> | null = null;
  if (contentType.includes("application/json")) {
    try {
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const message =
      typeof body?.error === "string"
        ? body.error
        : `Request failed with status ${response.status}.`;
    const fieldErrors =
      body?.errors && typeof body.errors === "object" && !Array.isArray(body.errors)
        ? (body.errors as Record<string, string>)
        : {};
    throw new ApiError(message, response.status, fieldErrors);
  }

  if (!body) {
    throw new ApiError(
      "Unable to reach the KYORP backend API on this host. Configure VITE_API_BASE_URL to connect your server.",
      503,
    );
  }

  return body as T;
}
