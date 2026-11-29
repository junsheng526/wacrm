// ============================================================
// Local Malaysian Payment Gateway Adapter (Billplz / ToyyibPay / Curlec)
//
// Billplz is implemented out of the box (FPX + cards, MYR sen,
// X-Signature HMAC-SHA256 webhook verification). Set these env vars:
//   BILLPLZ_API_KEY
//   BILLPLZ_COLLECTION_ID
//   BILLPLZ_X_SIGNATURE_KEY
//   BILLPLZ_SANDBOX=true   (optional, uses billplz-sandbox.com)
// ============================================================

import crypto from "crypto";
import type { BillingCycle, PlanCode } from "./plans";

export interface CreateCheckoutBillInput {
  accountId: string;
  email: string;
  name: string;
  planCode: Exclude<PlanCode, "trial">;
  billingCycle: BillingCycle;
  amountMyrSen: number;
  callbackUrl: string;
  redirectUrl: string;
}

export interface CreateCheckoutBillResult {
  provider: "billplz";
  billId: string;
  checkoutUrl: string;
}

export interface VerifiedWebhookPayment {
  provider: "billplz";
  providerRef: string;
  accountId: string;
  planCode: Exclude<PlanCode, "trial">;
  billingCycle: BillingCycle;
  amountMyrSen: number;
  paid: boolean;
  paidAt: string | null;
}

function getBillplzBaseUrl(): string {
  return process.env.BILLPLZ_SANDBOX === "true"
    ? "https://www.billplz-sandbox.com/api/v3"
    : "https://www.billplz.com/api/v3";
}

export function isBillplzConfigured(): boolean {
  return Boolean(
    process.env.BILLPLZ_API_KEY?.trim() &&
      process.env.BILLPLZ_COLLECTION_ID?.trim() &&
      process.env.BILLPLZ_X_SIGNATURE_KEY?.trim(),
  );
}

/**
 * Create a Billplz bill in MYR sen. We pack `accountId`, `planCode`,
 * and `billingCycle` into `reference_1` / `reference_2` so the
 * callback webhook can reconcile deterministically.
 */
export async function createBillplzCheckout(
  input: CreateCheckoutBillInput,
): Promise<CreateCheckoutBillResult> {
  const apiKey = process.env.BILLPLZ_API_KEY?.trim();
  const collectionId = process.env.BILLPLZ_COLLECTION_ID?.trim();
  if (!apiKey || !collectionId) {
    throw new Error(
      "Billplz is not configured (missing BILLPLZ_API_KEY or BILLPLZ_COLLECTION_ID)",
    );
  }

  const form = new URLSearchParams();
  form.set("collection_id", collectionId);
  form.set("email", input.email);
  form.set("name", input.name.slice(0, 100) || "Customer");
  form.set("amount", String(input.amountMyrSen));
  form.set("callback_url", input.callbackUrl);
  form.set("redirect_url", input.redirectUrl);
  form.set(
    "description",
    `CRM ${input.planCode.toUpperCase()} (${input.billingCycle})`,
  );
  form.set("reference_1_label", "Account");
  form.set("reference_1", input.accountId);
  form.set("reference_2_label", "Plan");
  form.set("reference_2", `${input.planCode}:${input.billingCycle}`);

  const auth = Buffer.from(`${apiKey}:`).toString("base64");
  const res = await fetch(`${getBillplzBaseUrl()}/bills`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Billplz bill creation failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as { id?: string; url?: string };
  if (!data.id || !data.url) {
    throw new Error("Billplz returned an invalid bill response");
  }

  return {
    provider: "billplz",
    billId: data.id,
    checkoutUrl: data.url,
  };
}

/**
 * Verify Billplz callback X-Signature (HMAC-SHA256 over sorted
 * `key + value` pairs joined by `|`, excluding `x_signature`).
 */
export function verifyBillplzWebhook(
  params: Record<string, string>,
): VerifiedWebhookPayment | null {
  const xSigKey = process.env.BILLPLZ_X_SIGNATURE_KEY?.trim();
  if (!xSigKey) return null;

  const providedSig = params.x_signature ?? "";
  if (!providedSig) return null;

  const sourceString = Object.keys(params)
    .filter((k) => k !== "x_signature")
    .sort()
    .map((k) => `${k}${params[k] ?? ""}`)
    .join("|");

  const expectedSig = crypto
    .createHmac("sha256", xSigKey)
    .update(sourceString)
    .digest("hex");

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  const accountId = (params.reference_1 ?? "").trim();
  const [planRaw, cycleRaw] = (params.reference_2 ?? "").split(":");
  if (
    !accountId ||
    (planRaw !== "starter" && planRaw !== "pro" && planRaw !== "business") ||
    (cycleRaw !== "monthly" && cycleRaw !== "annual")
  ) {
    return null;
  }

  const amountMyrSen = Number.parseInt(params.amount ?? "0", 10) || 0;
  const paid = params.paid === "true";

  return {
    provider: "billplz",
    providerRef: params.id ?? "",
    accountId,
    planCode: planRaw,
    billingCycle: cycleRaw,
    amountMyrSen,
    paid,
    paidAt: params.paid_at || (paid ? new Date().toISOString() : null),
  };
}
