# Payments (Mobile Money via Monetbil)

Sellam charges buyers with **MTN MoMo** and **Orange Money** through **Monetbil**,
holding funds in **escrow** until delivery. The mode is controlled by one env var.

## Modes

`PAYMENTS_MODE` in `.env`:

| Value      | Behaviour                                                                 |
|------------|---------------------------------------------------------------------------|
| `demo`     | **No real money.** Checkout instantly succeeds → `held_escrow`. Default.   |
| `monetbil` | Real Mobile Money. Checkout prompts the payer's phone via Monetbil.        |

**Keep `demo` for all normal development.** Only switch to `monetbil` when you
deliberately want to test/collect real (or Monetbil TEST-mode) payments.

## Money flow (escrow)

```
buyer checks out
   └─ demo:     payment = held_escrow, order = confirmed         (instant)
   └─ monetbil: payment = pending,     order = placed
                 → Monetbil prompts phone → buyer enters PIN
                 → checkPayment() confirms → held_escrow, confirmed
order delivered  → payment = released   (escrow released)
                 → seller_payout created + disbursed to the seller's wallet
order cancelled  → payment = refunded   (and stock restored)
```

Payment states: `pending → held_escrow → released | refunded | failed`.

## Seller payouts (settlement)

When an order is **delivered** (by the seller advancing status, or a delivery
agent marking it delivered), the escrow is released and the net proceeds are
disbursed to the **seller's default linked Mobile Money wallet**. Every
disbursement is recorded in the `seller_payouts` ledger (one row per order).

```
payout status:  pending → paid           (disbursement succeeded)
                        → failed          (rejected — retryable)
                skipped                   (seller has no linked wallet — retryable
                                           once they link one)
```

- **Amount:** `net = gross − commission`, where commission =
  `gross × PLATFORM_COMMISSION_RATE` (env, `0..1`, default `0`).
- **Demo mode:** payouts are marked `paid` with a `DEMO-PO-…` ref; **no real
  transfer**. Verified end-to-end (deliver → payout `paid`).
- **monetbil mode:** calls Monetbil's **Disbursements API**,
  `POST https://api.monetbil.com/v1/payouts/withdrawal`
  ([docs](https://www.monetbil.company/doc/sandbox/disbursement)), authenticated
  with `service_key` + `service_secret`, sending `phonenumber`, `amount`,
  `operator`, `processing_number` (= our order id) and `payout_notification_url`.
  Success is `success:true` with a `transaction` id. Override the URL with
  `MONETBIL_DISBURSE_URL` only for sandbox; TEST vs LIVE money is decided by the
  service's mode in your dashboard.
- **Async confirmation:** Monetbil calls `POST /payments/monetbil/payout-notify`
  (set `MONETBIL_NOTIFY_BASE`); the handler reconciles a still-`pending` payout to
  `paid`/`failed` by `processing_number`.
- **Idempotent** (UNIQUE `order_id`); the network call runs *after* the delivery
  transaction commits, so a payout hiccup never rolls back a delivery.

Payout endpoints:

| Method | Path                                  | Purpose                              |
|--------|---------------------------------------|--------------------------------------|
| GET    | `/payments/payouts/mine`              | Seller's payout ledger.              |
| POST   | `/payments/payouts/:orderId/retry`    | Retry a `failed`/`skipped` payout (owner or admin). |
| GET    | `/admin/payouts?status=`              | Admin: totals + recent payouts (filterable). |
| POST   | `/admin/payouts/:orderId/retry`       | Admin: retry a payout.               |
| POST   | `/payments/monetbil/payout-notify`    | Monetbil payout webhook (reconciles the ledger). |

Sellers see/retry their payouts on the **Seller Dashboard** (`/sell`); admins get a
platform-wide **Versements vendeurs** overview with retry in the **Admin** console.

## Design guarantees (why it's safe)

- The webhook body is **never trusted** to credit an order. `settleMonetbilOrder`
  always re-checks via `checkPayment(paymentId)` server-side.
- Settlement is **idempotent** — safe to call from both the webhook and the
  frontend poll; only `pending` payments transition.
- On failure/cancel the order is cancelled and **stock is restored**.

## Going live with real Mobile Money — safe checklist

1. **Set the Monetbil service to TEST mode** in the Monetbil dashboard first, so
   no real money moves while you validate the flow.
2. **Expose the backend for webhooks.** Monetbil must reach
   `POST /payments/monetbil/notify`. In dev, run a tunnel:
   ```
   ngrok http 5000        # or: npx localtunnel --port 5000
   ```
   Put the public URL in `.env`:
   ```
   MONETBIL_NOTIFY_BASE=https://<your-tunnel>.ngrok-free.app
   ```
3. Flip the mode and restart:
   ```
   PAYMENTS_MODE=monetbil
   ```
4. Test a checkout with a **Monetbil TEST number** (see Monetbil test docs).
   Watch the order go `placed → confirmed` and payment `pending → held_escrow`.
   The frontend polls `POST /orders/:id/verify-payment` and also settles on the
   webhook.
5. **Production:** switch the Monetbil service to LIVE mode, set
   `MONETBIL_NOTIFY_BASE` to your deployed backend's HTTPS URL, and keep
   `MONETBIL_SERVICE_KEY` / `MONETBIL_SERVICE_SECRET` only in the (gitignored)
   `.env`.

## Endpoints

| Method | Path                              | Purpose                                  |
|--------|-----------------------------------|------------------------------------------|
| POST   | `/orders`                         | Create order; initiates the MoMo charge. |
| POST   | `/orders/:id/verify-payment`      | Poll/settle a charge (frontend polling). |
| POST   | `/payments/monetbil/notify`       | Monetbil webhook (re-verifies, idempotent). |

## Not yet done

- Run the disbursement once against a **TEST-mode** Monetbil service to confirm
  live field mapping end-to-end (endpoint, params and webhook are implemented to
  the published spec and verified in demo mode; a real TEST call is the last check).
- Perceptual-hash duplicate image detection (currently SHA-256 content hash).
