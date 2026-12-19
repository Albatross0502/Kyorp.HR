const DEFAULT_TIMEOUT_MS = 10_000;

export function isSupabaseConfigComplete(env = process.env) {
  const url = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim() : "";
  const serviceRoleKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return url.length > 0 && serviceRoleKey.length > 0;
}

export function normalizeSupabaseUrl(rawUrl, { allowInsecureHttp = false } = {}) {
  const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("SUPABASE_URL is required.");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL.");
  }
  if (parsed.protocol !== "https:" && !(allowInsecureHttp && parsed.protocol === "http:")) {
    throw new Error("SUPABASE_URL must use https://.");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

export function sanitizePostgrestLikeTerm(raw) {
  return String(raw || "")
    .trim()
    .slice(0, 80)
    .replace(/[(),.*%\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseContentRangeCount(headerValue) {
  if (typeof headerValue !== "string") return null;
  const match = /\/(\d+)$/.exec(headerValue.trim());
  return match ? Number.parseInt(match[1], 10) : null;
}

export class SupabaseApiError extends Error {
  constructor(message, status = 502, code = "SUPABASE_ERROR") {
    super(message);
    this.name = "SupabaseApiError";
    this.status = status;
    this.code = code;
  }
}

export function createSupabaseClient({
  url,
  serviceRoleKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  allowInsecureHttp = false,
}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required for Supabase client.");
  }
  const baseUrl = normalizeSupabaseUrl(url, { allowInsecureHttp });
  const key = String(serviceRoleKey || "").trim();
  if (!key) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");
  }

  async function request(path, options = {}) {
    const {
      method = "GET",
      query,
      body,
      prefer,
      headers: extraHeaders = {},
    } = options;

    const target = new URL(`${baseUrl}${path}`);
    if (query instanceof URLSearchParams) {
      target.search = query.toString();
    } else if (query && typeof query === "object") {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== "") {
          target.searchParams.set(k, String(v));
        }
      }
    }

    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
      ...extraHeaders,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(target.toString(), {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      const msg =
        err?.name === "AbortError"
          ? "Supabase request timed out."
          : "Unable to reach external Supabase server.";
      throw new SupabaseApiError(msg, 503, "SUPABASE_UNREACHABLE");
    } finally {
      clearTimeout(timer);
    }

    const contentType = response.headers.get("content-type") || "";
    const text = await response.text();
    let data = null;
    if (text && contentType.includes("application/json")) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const detail =
        (data && typeof data.message === "string" && data.message) ||
        (data && typeof data.hint === "string" && data.hint) ||
        `Supabase request failed with status ${response.status}.`;
      throw new SupabaseApiError(detail, response.status, data?.code || "SUPABASE_HTTP_ERROR");
    }

    return {
      data,
      headers: response.headers,
      status: response.status,
    };
  }

  async function select(table, query, { count = false } = {}) {
    return request(`/rest/v1/${table}`, {
      method: "GET",
      query,
      prefer: count ? "count=exact" : undefined,
    });
  }

  async function headCount(table, query = {}) {
    const res = await request(`/rest/v1/${table}`, {
      method: "HEAD",
      query: { select: "*", ...query },
      prefer: "count=exact",
    });
    return parseContentRangeCount(res.headers.get("content-range")) ?? 0;
  }

  async function insert(table, payload, { upsert = false, onConflict, returnRepresentation = true } = {}) {
    const preferParts = [];
    if (upsert) preferParts.push("resolution=merge-duplicates");
    preferParts.push(returnRepresentation ? "return=representation" : "return=minimal");
    return request(`/rest/v1/${table}`, {
      method: "POST",
      query: onConflict ? { on_conflict: onConflict } : undefined,
      body: payload,
      prefer: preferParts.join(","),
    });
  }

  async function update(table, query, payload, { returnRepresentation = true } = {}) {
    return request(`/rest/v1/${table}`, {
      method: "PATCH",
      query,
      body: payload,
      prefer: returnRepresentation ? "return=representation" : "return=minimal",
    });
  }

  async function rpc(fnName, args = {}) {
    return request(`/rest/v1/rpc/${fnName}`, {
      method: "POST",
      body: args,
    });
  }

  async function verifySchema() {
    const [divisionsCount, productsTotal, productsLive, productsDev, liveMissingPrice, summaryRes] =
      await Promise.all([
        headCount("divisions"),
        headCount("products"),
        headCount("products", { status: "eq.live" }),
        headCount("products", { status: "eq.development" }),
        headCount("products", { status: "eq.live", price_inr: "lte.0" }),
        select("public_division_summary_view", { select: "id,num", order: "num.asc" }),
      ]);

    const summaryRows = Array.isArray(summaryRes.data) ? summaryRes.data : [];
    const checks = {
      divisionsCount,
      productsTotal,
      productsLive,
      productsDev,
      liveMissingPrice,
      divisionSummaryViewRows: summaryRows.length,
    };

    const matchesExpected =
      divisionsCount === 15 &&
      productsTotal === 429 &&
      productsLive === 287 &&
      productsDev === 142 &&
      liveMissingPrice === 0 &&
      summaryRows.length === 15;

    return {
      verified: true,
      matchesExpectedCatalog: matchesExpected,
      checkedAt: new Date().toISOString(),
      checks,
    };
  }

  return {
    baseUrl,
    request,
    select,
    headCount,
    insert,
    update,
    rpc,
    verifySchema,
  };
}
