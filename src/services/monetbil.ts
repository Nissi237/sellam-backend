// Monetbil Mobile Money integration (MTN MoMo + Orange Money, Cameroon).
// Docs: https://api.monetbil.com/payment/v1/{placePayment,checkPayment}
//
// SECURITY: we never trust a webhook body to credit an order. The authoritative
// source of truth is checkPayment(paymentId), called server-side before an order
// is confirmed. This also avoids depending on the notification signature.

const BASE = "https://api.monetbil.com/payment/v1";

export function isMonetbilMode(): boolean {
  return (process.env.PAYMENTS_MODE || "demo").toLowerCase() === "monetbil";
}

function serviceKey(): string {
  const k = process.env.MONETBIL_SERVICE_KEY;
  if (!k) throw new Error("MONETBIL_SERVICE_KEY is not set");
  return k;
}

function serviceSecret(): string {
  const s = process.env.MONETBIL_SERVICE_SECRET;
  if (!s) throw new Error("MONETBIL_SERVICE_SECRET is not set");
  return s;
}

/** Map the app's provider label to a Monetbil operator code. */
function operatorFor(provider: string): string | undefined {
  if (provider === "MTN MoMo") return "CM_MTNMOBILEMONEY";
  if (provider === "Orange Money") return "CM_ORANGEMONEY";
  return undefined;
}

export interface PlaceResult {
  ok: boolean;
  paymentId?: string;
  message?: string;
  channelUssd?: string;
  raw: unknown;
}

/** Initiate a Mobile Money charge — sends a payment prompt to the payer's phone. */
export async function placePayment(params: {
  amount: number;
  phone: string;
  provider: string;
  paymentRef: string;
  user?: string;
  notifyUrl?: string;
}): Promise<PlaceResult> {
  const body = new URLSearchParams({
    service: serviceKey(),
    phonenumber: params.phone,
    amount: String(Math.round(params.amount)),
    currency: "XAF",
    country: "CM",
    payment_ref: params.paymentRef,
  });
  const op = operatorFor(params.provider);
  if (op) body.set("operator", op);
  if (params.user) body.set("user", params.user);
  if (params.notifyUrl) body.set("notify_url", params.notifyUrl);

  const res = await fetch(`${BASE}/placePayment`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data: any = await res.json().catch(() => ({}));
  return {
    ok: data?.status === "REQUEST_ACCEPTED",
    paymentId: data?.paymentId,
    message: data?.message,
    channelUssd: data?.channel_ussd,
    raw: data,
  };
}

export interface DisburseResult {
  ok: boolean;
  transactionId?: string;
  operatorTransactionId?: string;
  message?: string;
  raw: unknown;
}

// Monetbil Disbursements API (pay out to a wallet). Same host/mode model as the
// payment API — the service's TEST/LIVE mode (set in the dashboard) decides
// whether real money moves. Overridable via env for sandbox testing.
// Docs: https://www.monetbil.company/doc/sandbox/disbursement
const DISBURSE_URL =
  process.env.MONETBIL_DISBURSE_URL || "https://api.monetbil.com/v1/payouts/withdrawal";

/**
 * Disburse (pay out) funds to a seller's Mobile Money wallet.
 * Authenticated with service_key + service_secret. `ref` is sent as
 * processing_number (our order id) so notifications can be reconciled.
 */
export async function disburse(params: {
  amount: number;
  phone: string;
  provider: string;
  ref: string;
  user?: string;
  notifyUrl?: string;
}): Promise<DisburseResult> {
  const body = new URLSearchParams({
    service_key: serviceKey(),
    service_secret: serviceSecret(),
    phonenumber: params.phone,
    amount: String(Math.round(params.amount)),
    processing_number: params.ref,
  });
  const op = operatorFor(params.provider);
  if (op) body.set("operator", op);
  if (params.user) body.set("user", params.user);
  if (params.notifyUrl) body.set("payout_notification_url", params.notifyUrl);

  const res = await fetch(DISBURSE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data: any = await res.json().catch(() => ({}));
  return {
    ok: res.ok && data?.success === true,
    transactionId: data?.transaction,
    operatorTransactionId: data?.operator_transaction_id,
    message: data?.message,
    raw: data,
  };
}

/** Parse a Monetbil payout notification into a final outcome + our order id. */
export function parsePayoutNotification(body: any): {
  orderId?: string;
  outcome: "paid" | "failed" | "unknown";
  transactionId?: string;
  message?: string;
} {
  const orderId = body?.processing_number;
  const s = body?.success;
  const status = String(body?.status ?? "").toLowerCase();
  let outcome: "paid" | "failed" | "unknown" = "unknown";
  if (s === true || s === "true" || s === 1 || s === "1" || status === "success") outcome = "paid";
  else if (s === false || s === "false" || s === 0 || s === "0" || status === "failed" || status === "error")
    outcome = "failed";
  return { orderId, outcome, transactionId: body?.transaction, message: body?.message };
}

export type PaymentOutcome = "pending" | "success" | "failed" | "cancelled" | "refunded";

/** Authoritatively check a payment's status. */
export async function checkPayment(paymentId: string): Promise<{ outcome: PaymentOutcome; raw: unknown }> {
  const res = await fetch(`${BASE}/checkPayment`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ paymentId }),
  });
  const data: any = await res.json().catch(() => ({}));

  // Status can live in a few shapes depending on Monetbil's response envelope.
  const raw =
    data?.transaction?.status ?? data?.payment?.status ?? data?.status ?? undefined;
  const code = typeof raw === "string" ? parseInt(raw, 10) : raw;

  let outcome: PaymentOutcome = "pending";
  if (code === 1) outcome = "success";
  else if (code === 0) outcome = "failed";
  else if (code === -1) outcome = "cancelled";
  else if (code === -2) outcome = "refunded";
  // A non-final/unknown code is treated as still pending.

  return { outcome, raw: data };
}
