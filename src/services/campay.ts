// CamPay Mobile Money integration (MTN MoMo + Orange Money, Cameroon).
// Docs: https://documenter.getpostman.com/view/2391374/T1LV8PVA
//
// SECURITY: we never trust a webhook body to credit an order. The authoritative
// source of truth is getTransactionStatus(reference), called server-side before
// an order is confirmed. This also avoids depending on the webhook signature.
//
// CamPay auto-detects the operator (MTN/Orange) from the payer's phone number,
// so — unlike the previous aggregator — we do not send an operator code.

// Base URL: demo (sandbox, no real money) by default; set CAMPAY_BASE_URL to
// https://www.campay.net/api for production once the account is verified.
function baseUrl(): string {
  return (process.env.CAMPAY_BASE_URL || "https://demo.campay.net/api").replace(/\/+$/, "");
}

/** Live CamPay mode is on only when explicitly selected; otherwise demo (no real charges). */
export function isLivePaymentMode(): boolean {
  const mode = (process.env.PAYMENTS_MODE || "demo").toLowerCase();
  return mode === "campay" || mode === "live";
}

// CamPay's sandbox (demo.campay.net) rejects any charge above 25 XAF with
// "This is a demo system. Maximum amount is 25.00 XAF". So that a full-price
// order still settles through the sandbox during demos/presentations, we send
// the sandbox the capped amount (25 XAF) while the order keeps its real total
// in our database and UI. Against a production CamPay base URL the true amount
// is charged unchanged.
const CAMPAY_DEMO_MAX_XAF = 25;
function isDemoSandbox(): boolean {
  return /demo\.campay\.net/i.test(baseUrl());
}
/** Amount (XAF, rounded) actually sent to CamPay — capped on the demo sandbox. */
export function campayChargeAmount(amount: number): number {
  const rounded = Math.round(amount);
  return isDemoSandbox() ? Math.min(rounded, CAMPAY_DEMO_MAX_XAF) : rounded;
}

// --- authentication ---------------------------------------------------------
// Either a permanent access token (APP KEYS in the dashboard) OR an app
// username/password pair from which we fetch a short-lived token via /token/.
// The temporary token is cached in-process until shortly before it expires.
let cachedToken: { value: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  const permanent = process.env.CAMPAY_PERMANENT_TOKEN;
  if (permanent) return permanent;

  const username = process.env.CAMPAY_APP_USERNAME;
  const password = process.env.CAMPAY_APP_PASSWORD;
  if (!username || !password) {
    throw new Error(
      "CamPay credentials missing: set CAMPAY_PERMANENT_TOKEN, or CAMPAY_APP_USERNAME + CAMPAY_APP_PASSWORD"
    );
  }

  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now + 30_000) return cachedToken.value;

  const res = await fetch(`${baseUrl()}/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data?.token) {
    throw new Error(`CamPay token request failed: ${data?.detail || res.status}`);
  }
  const ttlSeconds = Number(data?.expires_in) || 3600;
  cachedToken = { value: data.token, expiresAt: now + ttlSeconds * 1000 };
  return cachedToken.value;
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getToken();
  return { "Content-Type": "application/json", Authorization: `Token ${token}` };
}

/**
 * Normalise a Cameroonian Mobile Money number to CamPay's required format:
 * the international MSISDN without a plus, e.g. 237650000000.
 */
export function normalizePhone(input: string): string {
  let digits = String(input).replace(/\D/g, "");
  if (digits.startsWith("237")) return digits;
  if (digits.startsWith("0")) digits = digits.slice(1);
  return `237${digits}`;
}

// --- collection (charge a buyer) --------------------------------------------
export interface CollectResult {
  ok: boolean;
  reference?: string;
  message?: string;
  ussd?: string;
  operator?: string;
  raw: unknown;
}

/** Initiate a Mobile Money charge — prompts the payer's phone to confirm. */
export async function collect(params: {
  amount: number;
  phone: string;
  externalRef: string;
  description?: string;
}): Promise<CollectResult> {
  const res = await fetch(`${baseUrl()}/collect/`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({
      amount: String(campayChargeAmount(params.amount)),
      currency: "XAF",
      from: normalizePhone(params.phone),
      description: params.description || `SELLAM order ${params.externalRef}`,
      external_reference: params.externalRef,
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  return {
    ok: res.ok && !!data?.reference,
    reference: data?.reference,
    ussd: data?.ussd_code,
    operator: data?.operator,
    message: data?.message || data?.detail,
    raw: data,
  };
}

export type PaymentOutcome = "pending" | "success" | "failed" | "cancelled" | "refunded";

/** Map a CamPay status string to our internal outcome. */
function outcomeFromStatus(status: unknown): PaymentOutcome {
  switch (String(status ?? "").toUpperCase()) {
    case "SUCCESSFUL":
      return "success";
    case "FAILED":
      return "failed";
    default:
      return "pending"; // PENDING or anything non-final
  }
}

/** Authoritatively check a transaction's status by its CamPay reference. */
export async function getTransactionStatus(
  reference: string
): Promise<{ outcome: PaymentOutcome; raw: unknown }> {
  const res = await fetch(`${baseUrl()}/transaction/${encodeURIComponent(reference)}/`, {
    method: "GET",
    headers: await authHeaders(),
  });
  const data: any = await res.json().catch(() => ({}));
  return { outcome: outcomeFromStatus(data?.status), raw: data };
}

// --- disbursement (pay out to a seller) -------------------------------------
export interface WithdrawResult {
  ok: boolean;
  reference?: string;
  message?: string;
  raw: unknown;
}

/** Disburse (pay out) funds to a seller's Mobile Money wallet. */
export async function withdraw(params: {
  amount: number;
  phone: string;
  externalRef: string;
  description?: string;
}): Promise<WithdrawResult> {
  const res = await fetch(`${baseUrl()}/withdraw/`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({
      amount: String(campayChargeAmount(params.amount)),
      currency: "XAF",
      to: normalizePhone(params.phone),
      description: params.description || `SELLAM payout ${params.externalRef}`,
      external_reference: params.externalRef,
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  return {
    ok: res.ok && !!data?.reference,
    reference: data?.reference,
    message: data?.message || data?.detail,
    raw: data,
  };
}

/**
 * Parse a CamPay webhook body into a final outcome + our external reference
 * (the order id). We still re-verify via getTransactionStatus before acting,
 * so this is only used to identify WHICH order to re-check.
 */
export function parsePayoutNotification(body: any): {
  orderId?: string;
  outcome: "paid" | "failed" | "unknown";
  transactionId?: string;
  message?: string;
} {
  const orderId = body?.external_reference;
  const status = String(body?.status ?? "").toUpperCase();
  let outcome: "paid" | "failed" | "unknown" = "unknown";
  if (status === "SUCCESSFUL") outcome = "paid";
  else if (status === "FAILED") outcome = "failed";
  return { orderId, outcome, transactionId: body?.reference, message: body?.reason || body?.message };
}
