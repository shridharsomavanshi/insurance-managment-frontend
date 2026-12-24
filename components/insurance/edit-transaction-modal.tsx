"use client";

import React, { useState } from "react";
import {
  X,
  Calendar as CalendarIcon,
  AlertCircle,
  Loader2,
  Trash2,
  CheckCircle2,
  RotateCcw,
} from "lucide-react";
import {
  PaymentTransaction,
  paymentService,
  extractApiError,
} from "@/lib/api";

const STANDARD_PAYMENT_MODES = [
  "UPI",
  "Cash",
  "Discount / Waiver",
  "Credit Card",
  "Credit Card (Visa)",
  "Debit Card",
  "Net Banking",
  "Cheque",
  "Auto-Debit (ECS)",
  "Bank Transfer",
  "Card",
];

export interface EditTransactionPolicyContext {
  recordId: number;
  policyNumber?: string;
  customerName?: string;
  vehicleNumber?: string;
  totalPremium: number;
  policyDiscount: number;
  allTransactions: PaymentTransaction[];
}

export interface EditTransactionSuccessPayload {
  action: "updated" | "deleted";
  message: string;
  total_paid?: string;
  discount?: string;
  net_premium?: string;
  outstanding?: string;
  payment_status?: string;
}

interface EditTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  transaction: PaymentTransaction | null;
  policyContext: EditTransactionPolicyContext | null;
  onSuccess: (result: EditTransactionSuccessPayload) => void | Promise<void>;
}

const toNumber = (val: number | string | undefined | null): number => {
  if (val === undefined || val === null || val === "") return 0;
  const parsed = typeof val === "number" ? val : parseFloat(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatINR = (val: number): string =>
  `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

function EditTransactionDialog({
  onClose,
  transaction,
  policyContext,
  onSuccess,
}: {
  onClose: () => void;
  transaction: PaymentTransaction;
  policyContext: EditTransactionPolicyContext;
  onSuccess: EditTransactionModalProps["onSuccess"];
}) {
  const originalAmount = toNumber(transaction.amount);
  const originalDiscount = toNumber(transaction.discount);
  const originalMethod =
    transaction.payment_method || transaction.payment_mode || "Cash";
  const originalDate = (transaction.payment_date || transaction.date || "").slice(
    0,
    10
  );
  const originalNotes = transaction.notes || transaction.note || "";

  // Totals from all *other* live transactions on this policy
  const otherTotals = policyContext.allTransactions
    .filter((tx) => String(tx.id) !== String(transaction.id))
    .reduce(
      (acc, tx) => ({
        paid: acc.paid + toNumber(tx.amount),
        discount: acc.discount + toNumber(tx.discount),
      }),
      { paid: 0, discount: 0 }
    );

  const totalPremium = policyContext.totalPremium;
  // Include any discount entered directly on the policy (not tied to payment rows)
  const policyOnlyDiscount = Math.max(
    0,
    policyContext.policyDiscount - (otherTotals.discount + originalDiscount)
  );
  const maxCombinedForThisTx = Math.max(
    0,
    totalPremium - otherTotals.paid - otherTotals.discount - policyOnlyDiscount
  );

  const [paymentDate, setPaymentDate] = useState<string>(originalDate);
  const [paymentMode, setPaymentMode] = useState<string>(originalMethod);
  const [amount, setAmount] = useState<string>(String(originalAmount));
  const [discount, setDiscount] = useState<string>(String(originalDiscount));
  const [notes, setNotes] = useState<string>(originalNotes);
  const [error, setError] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [confirmingDelete, setConfirmingDelete] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);

  const numAmount = amount.trim() === "" ? 0 : toNumber(amount);
  const numDiscount = discount.trim() === "" ? 0 : toNumber(discount);

  const paymentModeOptions = STANDARD_PAYMENT_MODES.includes(originalMethod)
    ? STANDARD_PAYMENT_MODES
    : [originalMethod, ...STANDARD_PAYMENT_MODES];

  // Live preview of resulting policy totals
  const discountDelta = numDiscount - originalDiscount;
  const previewPolicyDiscount = Math.max(
    otherTotals.discount + numDiscount,
    policyContext.policyDiscount + discountDelta
  );
  const previewNetPremium = Math.max(0, totalPremium - previewPolicyDiscount);
  const previewTotalPaid = otherTotals.paid + numAmount;
  const previewOutstanding = Math.max(0, previewNetPremium - previewTotalPaid);

  const exceedsRemaining =
    Math.round((numAmount + numDiscount) * 100) >
    Math.round(maxCombinedForThisTx * 100);
  const bothZero = numAmount <= 0 && numDiscount <= 0;
  const hasNegative = numAmount < 0 || numDiscount < 0;

  const handleRemoveDiscount = () => {
    setDiscount("0");
    setError("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (hasNegative) {
      setError("Amount and discount cannot be negative.");
      return;
    }
    if (bothZero) {
      setError(
        "Amount or discount must be greater than zero. To remove a ₹0-cash discount transaction completely, use Delete Transaction below."
      );
      return;
    }
    if (exceedsRemaining) {
      setError(
        `Amount (${formatINR(numAmount)}) plus discount (${formatINR(
          numDiscount
        )}) cannot exceed remaining balance (${formatINR(
          maxCombinedForThisTx
        )}).`
      );
      return;
    }
    if (!paymentDate) {
      setError("Please select a valid payment date.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await paymentService.update(transaction.id, {
        amount: numAmount,
        discount: numDiscount,
        payment_method: paymentMode,
        payment_date: paymentDate,
        notes: notes.trim(),
      });
      await onSuccess({
        action: "updated",
        message: res.message || "Transaction updated successfully.",
        total_paid: res.total_paid,
        discount: res.discount,
        net_premium: res.net_premium,
        outstanding: res.outstanding,
        payment_status: res.payment_status,
      });
      onClose();
    } catch (err: unknown) {
      const info = extractApiError(err, "Failed to update transaction.");
      setError(info.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    setError("");
    setDeleting(true);
    try {
      const res = await paymentService.delete(
        policyContext.recordId,
        transaction.id
      );
      await onSuccess({
        action: "deleted",
        message:
          res.message || "Transaction deleted and policy totals recalculated.",
      });
      onClose();
    } catch (err: unknown) {
      const info = extractApiError(err, "Failed to delete transaction.");
      setError(info.message);
      setConfirmingDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const titleSubtitle = [
    policyContext.policyNumber ? `Policy #${policyContext.policyNumber}` : null,
    policyContext.customerName || null,
    policyContext.vehicleNumber || null,
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting && !deleting) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200/80 w-full max-w-lg flex flex-col max-h-[calc(100vh-2rem)] sm:max-h-[90vh] overflow-hidden animate-in zoom-in-95 duration-150 my-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-transaction-title"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0 bg-slate-50/50">
          <div className="min-w-0 pr-2">
            <div className="flex items-center gap-2">
              <h2
                id="edit-transaction-title"
                className="text-base sm:text-lg font-bold text-slate-900 tracking-tight"
              >
                View / Edit Transaction
              </h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-200/70 text-slate-700 text-[10px] font-bold uppercase tracking-wider">
                RCP-{transaction.id}
              </span>
            </div>
            {titleSubtitle && (
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {titleSubtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting || deleting}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1"
        >
          {/* Policy & Impact Preview Card */}
          <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-600">
                Updated Policy Preview
              </span>
              <span className="text-slate-500">
                Max for this entry:{" "}
                <span className="font-bold text-slate-800">
                  {formatINR(maxCombinedForThisTx)}
                </span>
              </span>
            </div>
            {policyOnlyDiscount > 0 && (
              <p className="text-[11px] text-amber-700 bg-amber-50/80 border border-amber-200/70 rounded-lg px-2.5 py-1.5">
                Includes {formatINR(policyOnlyDiscount)} policy-level discount already applied to this policy.
              </p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="bg-white p-2 rounded-lg border border-slate-100">
                <span className="block text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                  Premium
                </span>
                <span className="text-xs font-bold text-slate-900">
                  {formatINR(totalPremium)}
                </span>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-100">
                <span className="block text-[10px] font-medium text-amber-600 uppercase tracking-wider">
                  Discount
                </span>
                <span className="text-xs font-bold text-amber-700">
                  {formatINR(previewPolicyDiscount)}
                </span>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-100">
                <span className="block text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                  Total Paid
                </span>
                <span className="text-xs font-bold text-emerald-600">
                  {formatINR(previewTotalPaid)}
                </span>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-100">
                <span className="block text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                  Outstanding
                </span>
                <span
                  className={`text-xs font-bold ${
                    previewOutstanding === 0
                      ? "text-emerald-600"
                      : "text-red-500"
                  }`}
                >
                  {formatINR(previewOutstanding)}
                </span>
              </div>
            </div>
          </div>

          {/* Discount reversal hint */}
          {numDiscount < originalDiscount && numDiscount >= 0 && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-start gap-2">
              <RotateCcw className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Reducing discount by{" "}
                <span className="font-bold">
                  {formatINR(originalDiscount - numDiscount)}
                </span>{" "}
                will also lower the policy discount and move that amount back to
                Outstanding.
              </span>
            </div>
          )}

          {/* Error banner */}
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Discount Field */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Discount (₹)
              </label>
              {numDiscount > 0 && (
                <button
                  type="button"
                  onClick={handleRemoveDiscount}
                  className="text-[11px] text-amber-700 hover:text-amber-800 hover:underline font-semibold cursor-pointer"
                >
                  Remove Discount (Set to ₹0)
                </button>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-semibold text-sm">
                ₹
              </span>
              <input
                type="number"
                step="any"
                min="0"
                max={maxCombinedForThisTx}
                value={discount}
                onChange={(e) => {
                  setDiscount(e.target.value);
                  if (error) setError("");
                }}
                placeholder="0.00"
                className="w-full pl-8 pr-3.5 py-2 text-sm font-semibold rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              Discount granted in this transaction (synced automatically with
              the policy discount).
            </p>
          </div>

          {/* Amount Received Field */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Amount Received (₹) <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-semibold text-sm">
                ₹
              </span>
              <input
                type="number"
                step="any"
                min="0"
                max={maxCombinedForThisTx}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  if (error) setError("");
                }}
                placeholder="0.00"
                className={`w-full pl-8 pr-3.5 py-2 text-sm font-semibold bg-white border rounded-xl text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 transition-all ${
                  exceedsRemaining || hasNegative
                    ? "border-red-400 focus:ring-red-500/20 focus:border-red-500"
                    : "border-slate-200 focus:ring-blue-500/20 focus:border-blue-500"
                }`}
              />
            </div>
            {exceedsRemaining && (
              <p className="text-[11px] text-red-500 mt-1 font-medium">
                Amount plus discount exceeds the remaining limit of{" "}
                {formatINR(maxCombinedForThisTx)}.
              </p>
            )}
          </div>

          {/* Payment Mode & Date Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Payment Mode <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs sm:text-sm font-medium bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer appearance-none pr-9"
                >
                  {paymentModeOptions.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-400">
                  <svg className="w-4 h-4 fill-current" viewBox="0 0 20 20">
                    <path d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" />
                  </svg>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Payment Date <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <input
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs sm:text-sm font-medium bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                />
                <CalendarIcon className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          </div>

          {/* Notes / Remarks */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Note / Remarks
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional note or reference number..."
              className="w-full px-3.5 py-2 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-none"
            />
          </div>

          {/* Footer Actions */}
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              {confirmingDelete ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDelete}
                    disabled={deleting || submitting}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1"
                  >
                    {deleting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>Confirm Delete</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    disabled={deleting}
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                  disabled={submitting || deleting}
                  className="px-3 py-2 text-xs font-semibold text-red-600 hover:text-red-700 hover:bg-red-50 rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
                  title="Delete this transaction and reverse its discount/amount"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting || deleting}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  submitting ||
                  deleting ||
                  bothZero ||
                  hasNegative ||
                  exceedsRemaining
                }
                className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-xl shadow-xs transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Save Changes</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export function EditTransactionModal({
  isOpen,
  onClose,
  transaction,
  policyContext,
  onSuccess,
}: EditTransactionModalProps) {
  if (!isOpen || !transaction || !policyContext) return null;

  return (
    <EditTransactionDialog
      key={`${transaction.id}-${transaction.updated_at || ""}`}
      onClose={onClose}
      transaction={transaction}
      policyContext={policyContext}
      onSuccess={onSuccess}
    />
  );
}
