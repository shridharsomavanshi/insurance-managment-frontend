"use client";

import React, { useState, useEffect, useMemo, useCallback, Suspense } from "react";
import { createPortal } from "react-dom";
import {
  Search,
  Plus,
  FileSpreadsheet,
  FileText,
  Printer,
  Pencil,
  Trash2,
  ArrowUpDown,
  Loader2,
  ShieldCheck,
  RefreshCw,
  SlidersHorizontal,
  ChevronDown,
  X,
  Check,
  Clock,
  MoreVertical,
  CreditCard,
  MessageCircle,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { Toast, ToastType } from "@/components/ui/toast";
import {
  companyService,
  insuranceRecordService,
  paymentService,
  settingsService,
  whatsAppService,
  InsuranceCompany,
  InsuranceRecordItem,
} from "@/lib/api";
import { RecordPaymentModal } from "@/components/insurance/record-payment-modal";
import { RenewPolicyModal } from "@/components/insurance/renew-policy-modal";
import {
  getPolicyLifecycleStatus,
  PolicyLifecycleBadge,
} from "@/components/insurance/policy-lifecycle-badge";
import { InsuranceRecordDetail } from "@/components/insurance/insurance-record-detail";
import {
  MobileFiltersModal,
  FilterCategory,
} from "@/components/insurance/mobile-filters-modal";
import { MonthYearFilter } from "@/components/insurance/month-year-filter";
import { getInsuranceFilterLabel } from "@/lib/insurance-date-filter";
import { formatLocalDateISO } from "@/lib/date-utils";
import {
  printHtmlDocument,
  sanitizeFileName,
} from "@/lib/print-transaction-receipt";
import { ExportPinModal } from "@/components/modals/export-pin-modal";

// Attach payments and calculate real paid/balance for a record
function augmentRecordWithPayments(rec: InsuranceRecordItem): InsuranceRecordItem {
  const total =
    typeof rec.total_premium === "number"
      ? rec.total_premium
      : parseFloat(String(rec.total_premium || 0));

  const discount =
    typeof rec.discount === "number"
      ? rec.discount
      : parseFloat(String(rec.discount || 0)) || 0;

  const netPremium = Math.max(0, total - discount);

  const allTxs = rec.payments || rec.transactions || [];

  const backendPaid =
    typeof rec.total_paid !== "undefined" && rec.total_paid !== null
      ? parseFloat(String(rec.total_paid))
      : typeof rec.paid_amount === "number"
      ? rec.paid_amount
      : typeof rec.paid_amount === "string"
      ? parseFloat(rec.paid_amount)
      : null;

  const paidAmount =
    backendPaid !== null && !isNaN(backendPaid)
      ? backendPaid
      : allTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  const balance =
    typeof rec.outstanding !== "undefined" && rec.outstanding !== null
      ? parseFloat(String(rec.outstanding))
      : Math.max(0, netPremium - paidAmount);

  return {
    ...rec,
    discount: discount,
    net_premium: netPremium,
    paid_amount: paidAmount,
    balance: balance,
    payments: allTxs,
    transactions: allTxs,
  };
}

function InsuranceRecordsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const viewId = searchParams.get("view");

  // Data state
  const [records, setRecords] = useState<InsuranceRecordItem[]>([]);
  const [companies, setCompanies] = useState<InsuranceCompany[]>([]);
  const [loading, setLoading] = useState(true);

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(10);
  const [totalCount, setTotalCount] = useState(0);

  // Summary Metrics State (across entire database)
  const [activePoliciesCount, setActivePoliciesCount] = useState(0);
  const [expiringSoonCount, setExpiringSoonCount] = useState(0);

  // Filters state (defaults are empty so backend data isn't restricted)
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selectedCompany, setSelectedCompany] = useState("All Companies");
  const [selectedStatus, setSelectedStatus] = useState<string>(() => {
    const statusParam = searchParams.get("status");
    if (statusParam) {
      const lower = statusParam.toLowerCase();
      if (lower === "expiring_soon" || lower === "expiring") return "Expiring Soon";
      if (lower === "active") return "Active";
      if (lower === "expired" || lower === "needs_renewal") return "Needs Renewal";
      if (lower === "scheduled") return "Scheduled";
      if (lower === "renewed" || lower === "history") return "Renewed";
    }
    return "All Statuses";
  });
  const [searchQuery, setSearchQuery] = useState(() => {
    return searchParams.get("search") || searchParams.get("q") || "";
  });

  // Sorting state
  const [sortField, setSortField] = useState<string>("entry_date");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");

  // Navigation / Detail view
  const [selectedRecordForDetail, setSelectedRecordForDetail] =
    useState<InsuranceRecordItem | null>(null);

  // Modals state
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [recordForPayment, setRecordForPayment] = useState<InsuranceRecordItem | null>(null);

  const [isRenewModalOpen, setIsRenewModalOpen] = useState(false);
  const [recordToRenew, setRecordToRenew] = useState<InsuranceRecordItem | null>(null);

  const [actionMenu, setActionMenu] = useState<{
    record: InsuranceRecordItem;
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    if (!actionMenu) return;

    const closeMenu = () => setActionMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };

    window.addEventListener("resize", closeMenu);
    window.addEventListener("scroll", closeMenu, true);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("scroll", closeMenu, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [actionMenu]);

  const handleOpenRenewModal = (record: InsuranceRecordItem) => {
    setRecordToRenew(record);
    setIsRenewModalOpen(true);
  };

  const handleRenewSuccess = (newRecord: InsuranceRecordItem) => {
    setIsRenewModalOpen(false);
    setRecordToRenew(null);
    const isScheduled = newRecord.lifecycle_status === "scheduled";
    showToast(
      "success",
      isScheduled ? "Renewal Scheduled" : "Policy Renewed",
      isScheduled
        ? `Policy ${newRecord.policy_number} will become current on ${formatDisplayDate(newRecord.policy_start_date)}.`
        : `Policy ${newRecord.policy_number} is now the current policy.`
    );
    fetchRecords(currentPage);
    fetchSummaryCounts();
    if (selectedRecordForDetail) {
      handleViewRecord(newRecord);
    }
  };

  // Mobile Filters Modal State
  const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState(false);
  const [mobileFilterCategory, setMobileFilterCategory] = useState<FilterCategory>("company");

  const openMobileFilters = (category: FilterCategory = "company") => {
    setMobileFilterCategory(category);
    setIsMobileFiltersOpen(true);
  };

  const handleApplyMobileFilters = (filters: {
    fromDate: string;
    toDate: string;
    selectedCompany: string;
    selectedStatus: string;
    searchQuery: string;
    sortField: string;
    sortDirection: "asc" | "desc";
  }) => {
    setFromDate(filters.fromDate);
    setToDate(filters.toDate);
    setSelectedCompany(filters.selectedCompany);
    setSelectedStatus(filters.selectedStatus);
    setSearchQuery(filters.searchQuery);
    setSortField(filters.sortField);
    setSortDirection(filters.sortDirection);
    setCurrentPage(1);
  };

  const handleClearAllFilters = () => {
    setFromDate("");
    setToDate("");
    setSelectedCompany("All Companies");
    setSelectedStatus("All Statuses");
    setSearchQuery("");
    setSortField("entry_date");
    setSortDirection("desc");
    setCurrentPage(1);
  };

  // Active filter count for mobile badge
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedCompany && selectedCompany !== "All Companies") count++;
    if (selectedStatus && selectedStatus !== "All Statuses") count++;
    if (fromDate || toDate) count++;
    if (searchQuery.trim()) count++;
    return count;
  }, [selectedCompany, selectedStatus, fromDate, toDate, searchQuery]);

  // Toast
  const [toast, setToast] = useState<{
    open: boolean;
    type: ToastType;
    title: string;
    message?: string;
  }>({
    open: false,
    type: "success",
    title: "",
    message: "",
  });

  const showToast = (type: ToastType, title: string, message?: string) => {
    setToast({ open: true, type, title, message });
  };

  const [queueingRenewalId, setQueueingRenewalId] = useState<number | null>(null);

  const handleSendRenewal = async (record: InsuranceRecordItem) => {
    if (queueingRenewalId !== null || record.payment_status === "PAID") return;
    setActionMenu(null);
    setQueueingRenewalId(record.id);
    try {
      const result = await whatsAppService.sendRenewal(record.id);
      showToast("success", "WhatsApp renewal reminder", result.message);
    } catch (error: unknown) {
      const detail = error as { response?: { data?: { error?: string } } };
      showToast("error", "Could not queue reminder", detail.response?.data?.error || "Could not queue reminder.");
    } finally {
      setQueueingRenewalId(null);
    }
  };

  // Convert Date DD-MM-YYYY to YYYY-MM-DD for backend
  const normalizeDateToBackend = (val: string) => {
    if (!val) return "";
    const parts = val.split("-");
    if (parts.length === 3) {
      if (parts[0].length === 4) return val; // YYYY-MM-DD
      return `${parts[2]}-${parts[1]}-${parts[0]}`; // DD-MM-YYYY -> YYYY-MM-DD
    }
    return val;
  };

  // Fetch summary counts across all database records
  const fetchSummaryCounts = useCallback(async () => {
    try {
      const summary = await insuranceRecordService.getSummary();
      setActivePoliciesCount(summary?.active_count ?? 0);
      setExpiringSoonCount(summary?.expiring_soon_count ?? 0);
    } catch {
      setActivePoliciesCount(0);
      setExpiringSoonCount(0);
    }
  }, []);

  // Keep the table and CSV export on exactly the same search, filter, and sort query.
  const getRecordQueryParams = useCallback((): Record<string, string | number> => {
    const params: Record<string, string | number> = {};
    if (searchQuery.trim()) params.search = searchQuery.trim();
    if (selectedCompany !== "All Companies") {
      const matched = companies.find((company) => company.name === selectedCompany);
      if (matched) params.insurance_company_id = matched.id;
    }
    if (selectedStatus !== "All Statuses") {
      params.status = selectedStatus.toLowerCase().replace(/\s+/g, "_");
    }
    if (fromDate.trim()) {
      const normalizedFrom = normalizeDateToBackend(fromDate.trim());
      if (normalizedFrom) params.policy_start_date_from = normalizedFrom;
    }
    if (toDate.trim()) {
      const normalizedTo = normalizeDateToBackend(toDate.trim());
      if (normalizedTo) params.policy_start_date_to = normalizedTo;
    }
    if (sortField) {
      params.ordering = sortDirection === "desc" ? `-${sortField}` : sortField;
    }
    return params;
  }, [searchQuery, selectedCompany, selectedStatus, fromDate, toDate, sortField, sortDirection, companies]);

  // Fetch paginated records from backend API
  const fetchRecords = useCallback(
    async (pageToFetch = 1) => {
      setLoading(true);
      try {
        const res = await insuranceRecordService.getAll({
          ...getRecordQueryParams(),
          page: pageToFetch,
          page_size: pageSize,
        });

        if (Array.isArray(res)) {
          const augmented = res.map(augmentRecordWithPayments);
          setRecords(augmented);
          setTotalCount(res.length);
        } else if (res && typeof res === "object") {
          const count = res.count ?? 0;
          const items = (res.results ?? []).map(augmentRecordWithPayments);
          setTotalCount(count);
          setRecords(items);
        } else {
          setRecords([]);
          setTotalCount(0);
        }
      } catch {
        setRecords([]);
        setTotalCount(0);
      } finally {
        setLoading(false);
      }
    },
    [pageSize, getRecordQueryParams]
  );

  // Initial load: Fetch companies & initial records
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const comps = await companyService.getAll();
        if (active && comps && comps.length > 0) {
          setCompanies(comps);
        }
      } catch {
        // Companies error handled gracefully
      }
    };
    init();
    return () => {
      active = false;
    };
  }, []);

  // Synchronize status query param from URL (e.g. from Dashboard "Expiring Soon")
  useEffect(() => {
    const statusParam = searchParams.get("status");
    if (statusParam) {
      const lower = statusParam.toLowerCase();
      if (lower === "expiring_soon" || lower === "expiring") {
        setSelectedStatus("Expiring Soon");
        setCurrentPage(1);
      } else if (lower === "active") {
        setSelectedStatus("Active");
        setCurrentPage(1);
      } else if (lower === "expired" || lower === "needs_renewal") {
        setSelectedStatus("Needs Renewal");
        setCurrentPage(1);
      } else if (lower === "scheduled") {
        setSelectedStatus("Scheduled");
        setCurrentPage(1);
      } else if (lower === "renewed" || lower === "history") {
        setSelectedStatus("Renewed");
        setCurrentPage(1);
      }
    }
    const searchParam = searchParams.get("search") || searchParams.get("q");
    if (searchParam !== null) {
      setSearchQuery(searchParam);
      setCurrentPage(1);
    }
  }, [searchParams]);

  // Fetch summary counts once on initial load (mutations explicitly refresh it)
  useEffect(() => {
    fetchSummaryCounts();
  }, [fetchSummaryCounts]);

  // Whenever filters, sort, or page change, query backend
  useEffect(() => {
    let isMounted = true;
    const timer = setTimeout(() => {
      if (isMounted) {
        fetchRecords(currentPage);
      }
    }, 0);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [fetchRecords, currentPage]);

  // When ?view=<id> query param is present, load that record into detail view
  useEffect(() => {
    if (!viewId) {
      setSelectedRecordForDetail(null);
      return;
    }
    let active = true;
    const loadRecordForView = async () => {
      try {
        const rec = await insuranceRecordService.getById(Number(viewId));
        if (active && rec) {
          const augmented = augmentRecordWithPayments(rec);
          setSelectedRecordForDetail(augmented);
        }
      } catch {
        // Handled gracefully
      }
    };
    loadRecordForView();
    return () => {
      active = false;
    };
  }, [viewId]);

  // Handle header or input search
  const handleSearch = (q: string) => {
    setSearchQuery(q);
    setCurrentPage(1);
  };

  // Sorting
  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
    setCurrentPage(1);
  };

  // Total pages calculation
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  // Generate dynamic pagination buttons list
  const paginationPages = useMemo(() => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    if (currentPage <= 3) {
      return [1, 2, 3, "...", totalPages];
    }
    if (currentPage >= totalPages - 2) {
      return [1, "...", totalPages - 2, totalPages - 1, totalPages];
    }
    return [1, "...", currentPage, "...", totalPages];
  }, [totalPages, currentPage]);

  // Date Formatter: "2026-09-15" -> "15 Sep 2026"
  const formatDisplayDate = (dateStr?: string) => {
    if (!dateStr) return "—";
    try {
      const parts = dateStr.split("-");
      if (parts.length === 3) {
        const d =
          parts[0].length === 4
            ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
            : new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
        return d.toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
      }
      return new Date(dateStr).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    } catch {
      return dateStr;
    }
  };

  // Compact table date: "2026-02-04" -> "04 Feb 26"
  const formatPolicyPeriodDate = (dateStr?: string) => {
    if (!dateStr) return "—";
    try {
      const parts = dateStr.split("-");
      const date =
        parts.length === 3
          ? parts[0].length === 4
            ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
            : new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]))
          : new Date(dateStr);

      if (isNaN(date.getTime())) return dateStr;
      return date.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "2-digit",
      });
    } catch {
      return dateStr;
    }
  };

  // Format Currency: 78 -> "₹78"
  const formatCurrency = (val?: number | string) => {
    if (val === undefined || val === null) return "₹0";
    const num = typeof val === "number" ? val : parseFloat(String(val)) || 0;
    return `₹${Math.round(num).toLocaleString("en-IN")}`;
  };

  // Helper to determine if an insurance record is expired
  const isRecordExpired = (record: InsuranceRecordItem): boolean => {
    if (record.lifecycle_status) return record.lifecycle_status === "expired";
    if (record.is_expired === true) return true;
    const s = (record.status || "").toLowerCase();
    if (s === "expired") return true;
    if (typeof record.days_left === "number" && record.days_left < 0) return true;
    if (record.policy_expiry_date) {
      try {
        const parts = record.policy_expiry_date.split("-");
        let expiryDate: Date;
        if (parts.length === 3) {
          expiryDate =
            parts[0].length === 4
              ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
              : new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
        } else {
          expiryDate = new Date(record.policy_expiry_date);
        }
        if (!isNaN(expiryDate.getTime())) {
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          expiryDate.setHours(0, 0, 0, 0);
          return expiryDate < today;
        }
      } catch {
        return false;
      }
    }
    return false;
  };

  // Payment Recording
  const handleOpenPaymentModal = (record: InsuranceRecordItem) => {
    const total =
      typeof record.total_premium === "number"
        ? record.total_premium
        : parseFloat(String(record.total_premium || 0));
    const paid = record.paid_amount ?? 0;
    const outstanding =
      record.balance !== undefined ? record.balance : Math.max(0, total - paid);

    if (outstanding <= 0) {
      showToast(
        "info",
        "Fully Paid",
        `Policy ${record.policy_number} is already fully paid. Outstanding balance is ₹0.`
      );
      return;
    }

    setRecordForPayment(record);
    setIsPaymentModalOpen(true);
  };

  const handleSavePayment = async (paymentData: {
    recordId: number;
    paymentType: "full" | "partial";
    amount: number;
    discount?: number;
    paymentMode: string;
    paymentDate: string;
    remark: string;
  }) => {
    const currentRec =
      records.find((r) => r.id === paymentData.recordId) || selectedRecordForDetail;
    const currentBalance = currentRec ? (currentRec.balance ?? 0) : 0;

    if (currentBalance <= 0) {
      showToast(
        "error",
        "Payment Disallowed",
        "This policy is already fully paid. No further payments can be added."
      );
      return;
    }

    const payDiscount = paymentData.discount || 0;
    const maxPayable = Math.max(0, currentBalance - payDiscount);
    const payAmount = Math.min(paymentData.amount, maxPayable);
    if (payAmount < 0 || (payAmount === 0 && payDiscount <= 0)) {
      showToast("error", "Invalid Amount", "Payment amount must be greater than zero.");
      return;
    }

    try {
      await paymentService.create({
        recordId: paymentData.recordId,
        amount: payAmount,
        discount: payDiscount,
        payment_mode: paymentData.paymentMode,
        payment_date: paymentData.paymentDate,
        notes: paymentData.remark || "Payment recorded",
      });

      // Clear legacy localStorage cache for this record if any exists
      if (typeof window !== "undefined") {
        try {
          localStorage.removeItem(`insure_payments_${paymentData.recordId}`);
        } catch {
          // ignore
        }
      }

      // Refresh records from backend
      await fetchRecords(currentPage);
      if (selectedRecordForDetail && selectedRecordForDetail.id === paymentData.recordId) {
        try {
          const freshDetail = await insuranceRecordService.getById(paymentData.recordId);
          setSelectedRecordForDetail(augmentRecordWithPayments(freshDetail));
        } catch {
          // ignore
        }
      }

      fetchSummaryCounts();

      showToast(
        "success",
        "Payment Recorded",
        payAmount > 0
          ? payDiscount > 0
            ? `Payment of ₹${payAmount.toLocaleString("en-IN")} (Discount: ₹${payDiscount.toLocaleString("en-IN")}) recorded successfully.`
            : `Payment of ₹${payAmount.toLocaleString("en-IN")} recorded successfully.`
          : `Outstanding balance of ₹${payDiscount.toLocaleString("en-IN")} cleared as discount successfully.`
      );
    } catch {
      showToast("error", "Payment Failed", "Could not record payment. Please try again.");
    }
  };

  // View Record Details Handler
  const handleViewRecord = async (record: InsuranceRecordItem) => {
    setSelectedRecordForDetail(augmentRecordWithPayments(record));
    router.push(`/insurance-records?view=${record.id}`);
    try {
      const fullDetail = await insuranceRecordService.getById(record.id);
      if (fullDetail) {
        setSelectedRecordForDetail(augmentRecordWithPayments(fullDetail));
      }
    } catch {
      // Keep initial record if request fails
    }
  };

  // Add / Edit Record Navigation Handlers
  const handleOpenAddModal = () => {
    router.push("/insurance-records/new");
  };

  const handleOpenEditModal = (record: InsuranceRecordItem) => {
    router.push(`/insurance-records/new?id=${record.id}`);
  };

  const handleToggleActionMenu = (
    event: React.MouseEvent<HTMLButtonElement>,
    record: InsuranceRecordItem
  ) => {
    event.stopPropagation();

    if (actionMenu?.record.id === record.id) {
      setActionMenu(null);
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 192;
    const menuHeight = ["expiring_soon", "expiring_today"].includes(getPolicyLifecycleStatus(record)) ? 222 : 174;
    const spaceBelow = window.innerHeight - rect.bottom;

    setActionMenu({
      record,
      top:
        spaceBelow >= menuHeight + 8
          ? rect.bottom + 6
          : Math.max(8, rect.top - menuHeight - 6),
      left: Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)),
    });
  };

  // Delete Record
  const handleDeleteRecord = async (record: InsuranceRecordItem) => {
    if (
      !confirm(
        `Are you sure you want to delete policy ${record.policy_number} for ${record.customer?.name || "this customer"}?`
      )
    ) {
      return;
    }

    try {
      await insuranceRecordService.delete(record.id);
      showToast("success", "Record Deleted", `Policy ${record.policy_number} has been removed.`);
      fetchRecords(currentPage);
      fetchSummaryCounts();
      if (selectedRecordForDetail?.id === record.id) {
        setSelectedRecordForDetail(null);
      }
    } catch {
      showToast("error", "Delete Failed", "Could not delete this insurance record.");
    }
  };

  // Export PIN Security state
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    "export_csv" | "save_pdf" | "print_all" | null
  >(null);

  const requestProtectedAction = async (action: "export_csv" | "save_pdf" | "print_all") => {
    if (records.length === 0) {
      showToast("info", "No records", "There are no records to export or print.");
      return;
    }

    try {
      const settings = await settingsService.get();
      if (!settings.is_export_pin_set) {
        // PIN is not configured yet - directly execute without asking for PIN
        if (action === "export_csv") {
          executeExportCSV();
        } else if (action === "save_pdf") {
          executePrint("save_pdf");
        } else if (action === "print_all") {
          executePrint("print_all");
        }
        return;
      }
    } catch (err) {
      console.warn("Could not check PIN configuration:", err);
    }

    setPendingAction(action);
    setIsPinModalOpen(true);
  };

  const handlePinSuccess = () => {
    const action = pendingAction;
    setIsPinModalOpen(false);
    setPendingAction(null);
    if (action === "export_csv") {
      executeExportCSV();
    } else if (action === "save_pdf") {
      executePrint("save_pdf");
    } else if (action === "print_all") {
      executePrint("print_all");
    }
  };

  // Export CSV
  const executeExportCSV = async () => {
    if (records.length === 0) {
      showToast("info", "No records", "There are no records to export.");
      return;
    }

    // Fetch every page of the same filtered query used by the table.
    let recordsToExport: InsuranceRecordItem[];
    try {
      showToast("info", "Preparing Export", "Loading all filtered records for CSV export...");
      const filterParams = getRecordQueryParams();
      const allRecords: InsuranceRecordItem[] = [];
      const exportPageSize = 100;
      let page = 1;
      while (true) {
        const response = await insuranceRecordService.getAll({
          ...filterParams,
          page,
          page_size: exportPageSize,
        });
        if (Array.isArray(response)) {
          allRecords.push(...response);
          break;
        }
        allRecords.push(...(response.results ?? []));
        if (!response.next || !response.results?.length) break;
        page += 1;
      }
      recordsToExport = allRecords.map(augmentRecordWithPayments);
    } catch (error) {
      console.error("Failed to load all records for CSV export", error);
      showToast("error", "Export Failed", "Could not load all filtered records. No file was created.");
      return;
    }

    if (recordsToExport.length === 0) {
      showToast("info", "No records", "There are no matching records to export.");
      return;
    }

    const headers = [
      "Insurance Start Date",
      "Insurance End Date",
      "Customer Name",
      "Phone",
      "Alternative Phone",
      "Vehicle Number",
      "Insurance Company",
      "Total Premium",
      "Paid Amount",
      "Balance",
    ];

    const escapeCsv = (val: string | number | undefined | null) => {
      if (val === undefined || val === null) return '""';
      return `"${String(val).replace(/"/g, '""')}"`;
    };

    const rows = recordsToExport.map((r) => {
      const rawStartDate = r.policy_start_date || "";
      const formattedStartDate = rawStartDate ? formatDisplayDate(rawStartDate) : "";
      const startDateCell = formattedStartDate ? `="${formattedStartDate}"` : '""';

      const rawEndDate = r.policy_expiry_date || "";
      const formattedEndDate = rawEndDate ? formatDisplayDate(rawEndDate) : "";
      const endDateCell = formattedEndDate ? `="${formattedEndDate}"` : '""';

      const phoneCell = r.customer?.phone ? `="${r.customer.phone}"` : '""';
      const altPhone = r.alternative_mobile_number || r.customer?.alternative_mobile_number;
      const altPhoneCell = altPhone ? `="${altPhone}"` : '""';

      return [
        startDateCell,
        endDateCell,
        escapeCsv(r.customer?.name),
        phoneCell,
        altPhoneCell,
        escapeCsv(r.vehicle?.vehicle_number),
        escapeCsv(r.insurance_company?.name),
        typeof r.total_premium === "number"
          ? r.total_premium
          : parseFloat(String(r.total_premium || 0)) || 0,
        typeof r.paid_amount === "number"
          ? r.paid_amount
          : parseFloat(String(r.paid_amount || 0)) || 0,
        typeof r.balance === "number"
          ? r.balance
          : parseFloat(String(r.balance || 0)) || 0,
      ];
    });

    const csvContent =
      "\uFEFF" +
      [headers.join(","), ...rows.map((e) => e.join(","))].join("\r\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `Insurance_Records_${formatLocalDateISO(new Date())}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast("success", "Export Ready", `Exported ${recordsToExport.length} insurance records as CSV.`);

    // Notify Business Email of the data download
    settingsService.notifyExport({
      action_type: "export_csv",
      source_module: "insurance_records",
      record_count: recordsToExport.length,
      filters: {
        search: searchQuery.trim() || undefined,
        company: selectedCompany !== "All Companies" ? selectedCompany : undefined,
        status: selectedStatus !== "All Statuses" ? selectedStatus : undefined,
        from_date: fromDate.trim() || undefined,
        to_date: toDate.trim() || undefined,
      },
    });
  };

  // Print / Save as PDF Helper
  const printRecordsReport = (
    recordsToPrint: InsuranceRecordItem[],
    filters: {
      company: string;
      status: string;
      fromDate: string;
      toDate: string;
      search: string;
    }
  ) => {
    const totalPremium = recordsToPrint.reduce((sum, r) => {
      const val =
        typeof r.total_premium === "number"
          ? r.total_premium
          : parseFloat(String(r.total_premium || 0)) || 0;
      return sum + val;
    }, 0);

    const totalDiscount = recordsToPrint.reduce((sum, r) => {
      const val =
        typeof r.discount === "number"
          ? r.discount
          : parseFloat(String(r.discount || 0)) || 0;
      return sum + val;
    }, 0);

    const formatCurrency = (val: number) =>
      `₹${val.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

    const generatedDate = new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    const filterBadges: string[] = [];
    if (filters.company && filters.company !== "All Companies") {
      filterBadges.push(`Company: ${filters.company}`);
    }
    if (filters.status && filters.status !== "All Statuses") {
      filterBadges.push(`Status: ${filters.status}`);
    }
    if (filters.fromDate || filters.toDate) {
      filterBadges.push(`Period: ${getInsuranceFilterLabel(filters.fromDate, filters.toDate)}`);
    }
    if (filters.search) {
      filterBadges.push(`Search: "${filters.search}"`);
    }

    const rowsHtml = recordsToPrint
      .map((r, idx) => {
        const rawDate = r.policy_start_date || "";
        const displayDate = rawDate ? formatDisplayDate(rawDate) : "—";
        const rawEndDate = r.policy_expiry_date || "";
        const displayEndDate = rawEndDate ? formatDisplayDate(rawEndDate) : "—";
        const customerName = r.customer?.name?.trim() || "—";
        const address = r.customer?.address?.trim() || "—";
        const phone = r.customer?.phone?.trim() || "—";
        const altPhone = (r.alternative_mobile_number || r.customer?.alternative_mobile_number)?.trim() || "";
        const vehicleNum = r.vehicle?.vehicle_number?.trim() || "—";
        const companyName = r.insurance_company?.name?.trim() || "—";
        const prem =
          typeof r.total_premium === "number"
            ? r.total_premium
            : parseFloat(String(r.total_premium || 0)) || 0;
        const disc =
          typeof r.discount === "number"
            ? r.discount
            : parseFloat(String(r.discount || 0)) || 0;

        return `
          <tr>
            <td class="col-idx">${idx + 1}</td>
            <td class="col-date">${displayDate}</td>
            <td class="col-date">${displayEndDate}</td>
            <td class="col-name">${customerName}</td>
            <td class="col-addr">${address}</td>
            <td class="col-phone">
              <div>${phone}</div>
              ${altPhone ? `<div style="font-size: 9.5px; color: #64748b;">Alt: ${altPhone}</div>` : ""}
            </td>
            <td class="col-veh">${vehicleNum}</td>
            <td class="col-comp">${companyName}</td>
            <td class="col-prem">${formatCurrency(prem)}</td>
            <td class="col-disc" style="text-align: right; color: #b45309; font-weight: 600;">${disc > 0 ? formatCurrency(disc) : "—"}</td>
          </tr>
        `;
      })
      .join("");

    const htmlContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>Insurance Records Report</title>
          <style>
            @page {
              size: A4 landscape;
              margin: 10mm 12mm;
            }
            * {
              box-sizing: border-box;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
              font-size: 11px;
              color: #0f172a;
              margin: 0;
              padding: 0;
              background: #fff;
              line-height: 1.4;
            }
            .report-header {
              display: flex;
              justify-content: space-between;
              align-items: flex-end;
              border-bottom: 2.5px solid #2563eb;
              padding-bottom: 10px;
              margin-bottom: 12px;
            }
            .report-title {
              font-size: 19px;
              font-weight: 800;
              color: #0f172a;
              margin: 0 0 3px 0;
              letter-spacing: -0.5px;
            }
            .report-subtitle {
              font-size: 11px;
              color: #64748b;
              margin: 0;
            }
            .report-meta {
              text-align: right;
              font-size: 10px;
              color: #64748b;
              line-height: 1.5;
            }
            .report-meta strong {
              color: #0f172a;
            }
            .filter-chips {
              margin-bottom: 12px;
              display: flex;
              flex-wrap: wrap;
              gap: 6px;
            }
            .chip {
              display: inline-block;
              background: #f1f5f9;
              color: #475569;
              font-size: 10px;
              font-weight: 600;
              padding: 2px 8px;
              border-radius: 4px;
              border: 1px solid #e2e8f0;
            }
            .table-container {
              width: 100%;
              border: 1px solid #cbd5e1;
              border-radius: 6px;
              overflow: hidden;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              table-layout: fixed;
            }
            thead {
              display: table-header-group;
            }
            thead th {
              background-color: #f1f5f9;
              color: #334155;
              font-weight: 700;
              font-size: 10px;
              text-transform: uppercase;
              letter-spacing: 0.5px;
              padding: 9px 8px;
              text-align: left;
              border-bottom: 2px solid #94a3b8;
              border-right: 1px solid #cbd5e1;
            }
            thead th:last-child {
              border-right: none;
            }
            tbody tr {
              break-inside: avoid;
              page-break-inside: avoid;
            }
            tbody tr:nth-child(even) {
              background-color: #f8fafc;
            }
            tbody td {
              padding: 8px 8px;
              vertical-align: middle;
              border-bottom: 1px solid #e2e8f0;
              border-right: 1px solid #e2e8f0;
              word-wrap: break-word;
              font-size: 11px;
            }
            tbody td:last-child {
              border-right: none;
            }
            tbody tr:last-child td {
              border-bottom: none;
            }
            .col-idx {
              width: 32px;
              text-align: center;
              color: #64748b;
              font-weight: 600;
              font-size: 10px;
            }
            .col-date {
              width: 88px;
              white-space: nowrap;
              font-weight: 600;
              color: #334155;
            }
            .col-name {
              width: 135px;
              font-weight: 700;
              color: #0f172a;
              font-size: 11.5px;
            }
            .col-addr {
              color: #475569;
              font-size: 10.5px;
              line-height: 1.35;
            }
            .col-phone {
              width: 105px;
              white-space: nowrap;
              font-family: monospace;
              font-size: 11px;
              color: #334155;
            }
            .col-veh {
              width: 100px;
              white-space: nowrap;
              font-family: monospace;
              font-weight: 700;
              color: #0f172a;
            }
            .col-comp {
              width: 115px;
              font-weight: 600;
              color: #334155;
            }
            .col-prem {
              width: 105px;
              text-align: right;
              font-weight: 700;
              font-size: 11.5px;
              color: #0f172a;
              white-space: nowrap;
              padding-right: 10px;
            }
            .col-disc {
              width: 90px;
              text-align: right;
              font-weight: 600;
              font-size: 11px;
              white-space: nowrap;
              padding-right: 8px;
            }
            .summary-bar {
              margin-top: 14px;
              display: flex;
              justify-content: flex-end;
              gap: 24px;
              padding: 10px 16px;
              background: #f8fafc;
              border: 1px solid #cbd5e1;
              border-radius: 6px;
              font-size: 11px;
              break-inside: avoid;
              page-break-inside: avoid;
            }
            .summary-item strong {
              color: #0f172a;
              font-weight: 700;
            }
            .summary-total {
              color: #2563eb;
              font-size: 12.5px;
              font-weight: 800;
            }
          </style>
        </head>
        <body>
          <div class="report-header">
            <div>
              <h1 class="report-title">INSURANCE RECORDS REPORT</h1>
              <p class="report-subtitle">Policy Register &amp; Customer Ledger Summary</p>
            </div>
            <div class="report-meta">
              <div>Printed On: <strong>${generatedDate}</strong></div>
              <div>Total Records: <strong>${recordsToPrint.length}</strong></div>
            </div>
          </div>

          ${
            filterBadges.length > 0
              ? `<div class="filter-chips">${filterBadges
                  .map((b) => `<span class="chip">${b}</span>`)
                  .join("")}</div>`
              : ""
          }

          <div class="table-container">
            <table>
              <thead>
                <tr>
                  <th class="col-idx">#</th>
                  <th class="col-date">Insurance Start Date</th>
                  <th class="col-date">Insurance End Date</th>
                  <th class="col-name">Customer Name</th>
                  <th class="col-addr">Address</th>
                  <th class="col-phone">Mobile Number</th>
                  <th class="col-veh">Vehicle Number</th>
                  <th class="col-comp">Insurance Company</th>
                  <th class="col-prem" style="text-align: right;">Total Premium</th>
                  <th class="col-disc" style="text-align: right;">Discount</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </div>

          <div class="summary-bar">
            <div class="summary-item">Total Records: <strong>${recordsToPrint.length}</strong></div>
            <div class="summary-item">Total Premium: <span class="summary-total">${formatCurrency(totalPremium)}</span></div>
            ${totalDiscount > 0 ? `<div class="summary-item">Total Discount: <span style="color: #b45309; font-weight: 800; font-size: 12.5px;">${formatCurrency(totalDiscount)}</span></div>` : ""}
          </div>
        </body>
      </html>
    `;

    const dateStr = formatLocalDateISO(new Date());
    const parts = ["Insurance_Records_Report"];
    if (filters.company && filters.company !== "All Companies") {
      parts.push(sanitizeFileName(filters.company));
    }
    if (filters.status && filters.status !== "All Statuses") {
      parts.push(sanitizeFileName(filters.status));
    }
    if (filters.search) {
      parts.push(sanitizeFileName(filters.search));
    }
    parts.push(dateStr);
    const pdfFileName = parts.join("_");

    printHtmlDocument(htmlContent, pdfFileName);
  };

  // Save as PDF / Print All Handler
  const executePrint = async (actionType: "save_pdf" | "print_all" = "save_pdf") => {
    if (records.length === 0) {
      showToast("info", "No records", "There are no records to print.");
      return;
    }

    let recordsToPrint = records;

    // If total records exceed current page, fetch all matching records for the complete PDF
    if (totalCount > records.length) {
      try {
        showToast("info", "Preparing Report", "Loading all filtered records for PDF...");
        const params: Record<string, string | number> = {
          ...getRecordQueryParams(),
          paginate: "false",
        };

        const res = await insuranceRecordService.getAll(params);
        const all = Array.isArray(res)
          ? res
          : (res as { results?: InsuranceRecordItem[] })?.results || [];
        if (all.length > 0) {
          recordsToPrint = all.map(augmentRecordWithPayments);
        }
      } catch {
        recordsToPrint = records;
      }
    }

    printRecordsReport(recordsToPrint, {
      company: selectedCompany,
      status: selectedStatus,
      fromDate,
      toDate,
      search: searchQuery,
    });

    // Notify Business Email of the PDF save / print action
    settingsService.notifyExport({
      action_type: actionType,
      source_module: "insurance_records",
      record_count: recordsToPrint.length,
      filters: {
        search: searchQuery.trim() || undefined,
        company: selectedCompany !== "All Companies" ? selectedCompany : undefined,
        status: selectedStatus !== "All Statuses" ? selectedStatus : undefined,
        from_date: fromDate.trim() || undefined,
        to_date: toDate.trim() || undefined,
      },
    });
  };

  // Pagination display values
  const startRecord = totalCount === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endRecord = Math.min(currentPage * pageSize, totalCount);

  return (
    <DashboardLayout title="Insurance Records" onSearch={handleSearch}>
      <Toast
        open={toast.open}
        type={toast.type}
        title={toast.title}
        message={toast.message}
        onClose={() => setToast((prev) => ({ ...prev, open: false }))}
      />

      {/* Record Payment Modal */}
      <RecordPaymentModal
        isOpen={isPaymentModalOpen}
        onClose={() => {
          setIsPaymentModalOpen(false);
          setRecordForPayment(null);
        }}
        record={recordForPayment}
        onSavePayment={handleSavePayment}
      />

      {/* Renew Policy Modal */}
      <RenewPolicyModal
        isOpen={isRenewModalOpen}
        onClose={() => {
          setIsRenewModalOpen(false);
          setRecordToRenew(null);
        }}
        record={recordToRenew}
        companies={companies}
        onRenewSuccess={handleRenewSuccess}
      />

      {/* Mobile Filters Popup Modal (Flipkart / Amazon Style) */}
      <MobileFiltersModal
        isOpen={isMobileFiltersOpen}
        onClose={() => setIsMobileFiltersOpen(false)}
        companies={companies}
        fromDate={fromDate}
        toDate={toDate}
        selectedCompany={selectedCompany}
        selectedStatus={selectedStatus}
        searchQuery={searchQuery}
        sortField={sortField}
        sortDirection={sortDirection}
        initialCategory={mobileFilterCategory}
        onApplyFilters={handleApplyMobileFilters}
        onResetFilters={handleClearAllFilters}
        totalRecordsCount={totalCount}
      />

      {/* View Switch: Record Details vs Records Table */}
      {selectedRecordForDetail ? (
        <InsuranceRecordDetail
          record={selectedRecordForDetail}
          onBack={() => {
            setSelectedRecordForDetail(null);
            router.push("/insurance-records");
          }}
          onEdit={handleOpenEditModal}
          onMakePayment={handleOpenPaymentModal}
          onRenew={handleOpenRenewModal}
          onSelectRecord={handleViewRecord}
          onTransactionUpdated={async (recordId, result) => {
            await fetchRecords(currentPage);
            try {
              const freshDetail = await insuranceRecordService.getById(recordId);
              setSelectedRecordForDetail(augmentRecordWithPayments(freshDetail));
            } catch {
              // ignore
            }
            fetchSummaryCounts();
            showToast(
              "success",
              result.action === "deleted"
                ? "Transaction Deleted"
                : "Transaction Updated",
              result.message
            );
          }}
        />
      ) : (
        <div className="space-y-4">
          {/* Top Row: Subtitle + Dynamic Backend Counters */}


          {/* Mobile Filter & Search Section (Flipkart / Amazon Style) */}
          <div className="lg:hidden space-y-2.5">
            {/* Row 1: Search Input + Add Record Button */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => handleSearch(e.target.value)}
                  placeholder="Search customer, vehicle, phone..."
                  className="w-full pl-8 pr-8 py-2 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 shadow-2xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => handleSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleOpenAddModal}
                className="inline-flex items-center justify-center gap-1 bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-xl text-xs font-semibold shadow-2xs transition-colors shrink-0 whitespace-nowrap min-h-[35px] cursor-pointer"
                title="Add New Record"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Add</span>
              </button>
            </div>

            {/* Row 2: Flipkart / Amazon 5-Button Filter Bar (Horizontal Scrollable) */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none select-none">
              {/* Button 1: Master Filter Button */}
              <button
                type="button"
                onClick={() => openMobileFilters("company")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-all cursor-pointer shadow-2xs ${
                  activeFilterCount > 0
                    ? "bg-blue-600 text-white shadow-blue-500/20 hover:bg-blue-700"
                    : "bg-white border border-slate-200 text-slate-800 hover:bg-slate-50"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 stroke-[2.2]" />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <span className="w-4 h-4 rounded-full bg-white text-blue-600 text-[10px] font-bold flex items-center justify-center shadow-xs">
                    {activeFilterCount}
                  </span>
                )}
              </button>

              {/* Button 2: Company Filter Button */}
              <button
                type="button"
                onClick={() => openMobileFilters("company")}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium shrink-0 transition-all cursor-pointer shadow-2xs max-w-[130px] ${
                  selectedCompany !== "All Companies"
                    ? "bg-blue-50 border border-blue-400 text-blue-700 font-semibold"
                    : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span className="truncate">
                  {selectedCompany !== "All Companies" ? selectedCompany : "Company"}
                </span>
                <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
              </button>

              {/* Button 3: Status Filter Button */}


              {/* Button 4: Date Filter Button */}
              <button
                type="button"
                onClick={() => openMobileFilters("date")}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium shrink-0 transition-all cursor-pointer shadow-2xs ${
                  fromDate || toDate
                    ? "bg-blue-50 border border-blue-400 text-blue-700 font-semibold"
                    : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span className="truncate">
                  {fromDate || toDate ? getInsuranceFilterLabel(fromDate, toDate) : "Month & Year"}
                </span>
                <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
              </button>

              {/* Button 5: Sort By Button */}
              <button
                type="button"
                onClick={() => openMobileFilters("sort")}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium shrink-0 transition-all cursor-pointer shadow-2xs ${
                  sortField !== "entry_date" || sortDirection !== "desc"
                    ? "bg-blue-50 border border-blue-400 text-blue-700 font-semibold"
                    : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                <ArrowUpDown className="w-3 h-3 opacity-60 shrink-0" />
                <span className="truncate">Sort</span>
              </button>

              {/* Quick Clear All Pill if any filter is active */}
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={handleClearAllFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-rose-600 bg-rose-50 hover:bg-rose-100/70 border border-rose-200/80 shrink-0 transition-colors cursor-pointer"
                  title="Clear all filters"
                >
                  <X className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {/* Row 3: Active Filter Chips Bar (Flipkart/Amazon style) */}
            {activeFilterCount > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none text-[11px]">
                <span className="text-slate-400 font-semibold shrink-0 text-[10px] uppercase tracking-wider">
                  Active:
                </span>

                {selectedCompany !== "All Companies" && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 shrink-0 font-medium">
                    <span className="truncate max-w-[100px]">{selectedCompany}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCompany("All Companies");
                        setCurrentPage(1);
                      }}
                      className="hover:text-rose-600 cursor-pointer p-0.5"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}

                {selectedStatus !== "All Statuses" && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 shrink-0 font-medium">
                    <span>{selectedStatus}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStatus("All Statuses");
                        setCurrentPage(1);
                      }}
                      className="hover:text-rose-600 cursor-pointer p-0.5"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}

                {(fromDate || toDate) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 shrink-0 font-medium">
                    <span>{getInsuranceFilterLabel(fromDate, toDate)}</span>
                    <button
                      type="button"
                      aria-label="Clear month and year filter"
                      onClick={() => {
                        setFromDate("");
                        setToDate("");
                        setCurrentPage(1);
                      }}
                      className="hover:text-rose-600 cursor-pointer p-0.5"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Quick Policy Status Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none select-none">
            {[
              { label: "All Policies", value: "All Statuses" },
              { label: "Active", value: "Active", count: activePoliciesCount },
              {
                label: "Expiring Soon (10 Days)",
                value: "Expiring Soon",
                count: expiringSoonCount,
                isExpiring: true,
              },
              { label: "Needs Renewal", value: "Needs Renewal" },
              { label: "Scheduled", value: "Scheduled" },
              { label: "Renewed History", value: "Renewed" },
            ].map((tab) => {
              const isSelected = selectedStatus === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => {
                    setSelectedStatus(tab.value);
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? tab.isExpiring
                        ? "bg-amber-500 text-white shadow-xs"
                        : "bg-blue-600 text-white shadow-xs"
                      : tab.isExpiring && (tab.count ?? 0) > 0
                      ? "bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100"
                      : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {tab.isExpiring && (
                    <Clock
                      className={`w-3.5 h-3.5 ${
                        isSelected ? "text-white" : "text-amber-600"
                      }`}
                    />
                  )}
                  <span>{tab.label}</span>
                  {typeof tab.count === "number" && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        isSelected
                          ? "bg-white/25 text-white"
                          : tab.isExpiring
                          ? "bg-amber-200 text-amber-900"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Desktop Filter Bar (Direct Inputs - Visible only on Desktop lg+) */}
          <div className="hidden lg:block bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4 shadow-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
              <div className="lg:col-span-4">
                <MonthYearFilter
                  fromDate={fromDate}
                  toDate={toDate}
                  onChange={(range) => {
                    setFromDate(range.fromDate);
                    setToDate(range.toDate);
                    setCurrentPage(1);
                  }}
                />
              </div>

              {/* INSURANCE COMPANY */}
              <div className="lg:col-span-2">
                <label className="block text-[10px] sm:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
                  INSURANCE COMPANY
                </label>
                <div className="relative">
                  <select
                    value={selectedCompany}
                    onChange={(e) => {
                      setSelectedCompany(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full pl-3 pr-7 py-2 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer appearance-none truncate"
                  >
                    <option value="All Companies">All Companies</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-slate-400">
                    <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 20 20">
                      <path d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" />
                    </svg>
                  </div>
                </div>
              </div>

              {/* POLICY STATUS */}
              <div className="lg:col-span-2">
                <label className="block text-[10px] sm:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
                  POLICY STATUS
                </label>
                <div className="relative">
                  <select
                    value={selectedStatus}
                    onChange={(e) => {
                      setSelectedStatus(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full pl-3 pr-7 py-2 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer appearance-none truncate"
                  >
                    <option value="All Statuses">All Statuses</option>
                    <option value="Active">Active</option>
                    <option value="Expiring Soon">Expiring Soon (10 Days)</option>
                    <option value="Needs Renewal">Needs Renewal</option>
                    <option value="Scheduled">Scheduled Renewals</option>
                    <option value="Renewed">Renewed History</option>
                  </select>
                  <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-slate-400">
                    <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 20 20">
                      <path d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" />
                    </svg>
                  </div>
                </div>
              </div>

              {/* SEARCH RECORDS */}
              <div className="lg:col-span-3">
                <label className="block text-[10px] sm:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
                  SEARCH RECORDS
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => handleSearch(e.target.value)}
                    placeholder="Search by Customer Name, Vehicle or Phone..."
                    className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              {/* + Add New Record Button */}
              <div className="lg:col-span-1">
                <button
                  type="button"
                  onClick={handleOpenAddModal}
                  className="w-full inline-flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-xl text-xs font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap min-h-[35px]"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Add</span>
                </button>
              </div>
            </div>
          </div>

          {/* Export Options Bar */}
          <div className="flex items-center justify-between py-1">
            <span className="text-xs font-semibold text-slate-500">
              Export Options:
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => requestProtectedAction("export_csv")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-blue-600 hover:bg-slate-50 transition-colors cursor-pointer shadow-2xs"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
                <span>Export CSV</span>
              </button>

              <button
                type="button"
                onClick={() => requestProtectedAction("save_pdf")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-blue-600 hover:bg-slate-50 transition-colors cursor-pointer shadow-2xs"
              >
                <FileText className="w-3.5 h-3.5 text-blue-600" />
                <span>Save as PDF</span>
              </button>

              <button
                type="button"
                onClick={() => requestProtectedAction("print_all")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-blue-600 hover:bg-slate-50 transition-colors cursor-pointer shadow-2xs"
              >
                <Printer className="w-3.5 h-3.5 text-blue-600" />
                <span>Print All</span>
              </button>
            </div>
          </div>

          {/* Data Table Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            {loading ? (
              <div className="py-20 flex flex-col items-center justify-center text-slate-400">
                <Loader2 className="w-8 h-8 animate-spin text-blue-600 mb-2" />
                <p className="text-xs">Loading records from backend...</p>
              </div>
            ) : records.length === 0 ? (
              <div className="py-16 text-center px-4">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <h3 className="text-sm font-bold text-slate-800">
                  No insurance records found
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  {searchQuery || selectedCompany !== "All Companies" || selectedStatus !== "All Statuses"
                    ? "No records match your active search or filter criteria."
                    : "No insurance records registered in the backend database yet."}
                </p>
                <button
                  type="button"
                  onClick={handleOpenAddModal}
                  className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 text-white text-xs font-semibold rounded-xl hover:bg-blue-700 transition-colors shadow-xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add First Policy Record</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] table-fixed text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/70 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <th
                        className="w-[150px] py-3 pl-4 pr-3 cursor-pointer select-none hover:text-slate-800"
                        onClick={() => handleSort("policy_start_date")}
                      >
                        <div className="flex items-center gap-1">
                          <span>POLICY PERIOD</span>
                          <ArrowUpDown className="w-3 h-3 text-slate-400" />
                        </div>
                      </th>
                      <th className="w-[116px] py-3 px-3">STATUS</th>
                      <th
                        className="w-[148px] py-3 px-3 cursor-pointer select-none hover:text-slate-800"
                        onClick={() => handleSort("customer__name")}
                      >
                        <div className="flex items-center gap-1">
                          <span>CUSTOMER</span>
                          <ArrowUpDown className="w-3 h-3 text-slate-400" />
                        </div>
                      </th>
                      <th
                        className="w-[112px] py-3 px-3 cursor-pointer select-none hover:text-slate-800"
                        onClick={() => handleSort("customer__phone")}
                      >
                        <div className="flex items-center gap-1">
                          <span>PHONE</span>
                          <ArrowUpDown className="w-3 h-3 text-slate-400" />
                        </div>
                      </th>
                      <th className="w-[124px] py-3 px-3">VEHICLE</th>
                      <th
                        className="w-[150px] py-3 px-3 cursor-pointer select-none hover:text-slate-800"
                        onClick={() => handleSort("insurance_company__name")}
                      >
                        <div className="flex items-center gap-1">
                          <span>COMPANY</span>
                          <ArrowUpDown className="w-3 h-3 text-slate-400" />
                        </div>
                      </th>
                      <th
                        className="w-[96px] py-3 px-3 cursor-pointer select-none hover:text-slate-800"
                        onClick={() => handleSort("total_premium")}
                      >
                        <div className="flex items-center gap-1">
                          <span>TOTAL</span>
                          <ArrowUpDown className="w-3 h-3 text-slate-400" />
                        </div>
                      </th>
                      <th className="sticky right-0 z-10 w-[64px] py-3 px-3 text-center bg-slate-50 shadow-[-6px_0_10px_-10px_rgba(15,23,42,0.5)]">
                        ACTIONS
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {records.map((record) => {
                      const totalPrem = Number(record.total_premium) || 0;
                      const isExpired = isRecordExpired(record);

                      return (
                        <tr
                          key={record.id}
                          onClick={() => handleViewRecord(record)}
                          className={`hover:bg-blue-50/40 cursor-pointer transition-colors group ${
                            isExpired ? "text-red-600" : ""
                          }`}
                        >
                          {/* Compact policy start and end dates */}
                          <td
                            className={`py-3 pl-4 pr-3 font-medium whitespace-nowrap ${
                              isExpired ? "text-red-600" : "text-slate-600"
                            }`}
                            title={`${formatDisplayDate(record.policy_start_date)} to ${formatDisplayDate(
                              record.policy_expiry_date
                            )}`}
                          >
                            {formatPolicyPeriodDate(record.policy_start_date)}
                            <span className="mx-1.5 text-slate-400" aria-hidden="true">
                              →
                            </span>
                            {formatPolicyPeriodDate(record.policy_expiry_date)}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <PolicyLifecycleBadge record={record} compact />
                          </td>

                          {/* Customer Name */}
                          <td
                            className={`py-3 px-3 font-bold whitespace-nowrap ${
                              isExpired ? "text-red-600" : "text-slate-900"
                            }`}
                            title={record.customer?.name || undefined}
                          >
                            <div className="truncate">{record.customer?.name || "—"}</div>
                          </td>

                          {/* Phone */}
                          <td
                            className={`py-3 px-3 whitespace-nowrap font-medium ${
                              isExpired ? "text-red-600" : "text-slate-500"
                            }`}
                          >
                            {record.customer?.phone || "—"}
                          </td>

                          {/* Vehicle Number (Pill badge) */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-block px-2.5 py-1 rounded-md font-mono text-[11px] font-semibold ${
                                isExpired
                                  ? "bg-red-50 border border-red-200 text-red-600"
                                  : "bg-slate-100 border border-slate-200/80 text-slate-800"
                              }`}
                            >
                              {record.vehicle?.vehicle_number || "—"}
                            </span>
                          </td>

                          {/* Insurance Company */}
                          <td
                            className={`py-3 px-3 font-medium whitespace-nowrap ${
                              isExpired ? "text-red-600" : "text-slate-700"
                            }`}
                            title={record.insurance_company?.name || undefined}
                          >
                            <div className="truncate">
                              {record.insurance_company?.name || "—"}
                            </div>
                          </td>

                          {/* Total Premium */}
                          <td
                            className={`py-3 px-3 font-bold whitespace-nowrap ${
                              isExpired ? "text-red-600" : "text-slate-900"
                            }`}
                          >
                            <div>{formatCurrency(totalPrem)}</div>
                            {Number(record.discount || 0) > 0 && (
                              <div
                                className={`text-[10px] font-semibold rounded px-1.5 py-0.5 inline-block mt-0.5 ${
                                  isExpired
                                    ? "text-red-700 bg-red-50 border border-red-200/60"
                                    : "text-amber-700 bg-amber-50 border border-amber-200/60"
                                }`}
                              >
                                Disc: ₹{Number(record.discount).toLocaleString("en-IN")}
                              </div>
                            )}
                          </td>

                          {/* Compact action menu */}
                          <td
                            className="sticky right-0 z-[1] bg-white py-3 px-3 whitespace-nowrap text-center shadow-[-6px_0_10px_-10px_rgba(15,23,42,0.5)] transition-colors group-hover:bg-blue-50"
                          >
                            <button
                              type="button"
                              onClick={(event) => handleToggleActionMenu(event, record)}
                              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                                actionMenu?.record.id === record.id
                                  ? "border-blue-200 bg-blue-50 text-blue-600"
                                  : "border-transparent text-slate-500 hover:border-slate-200 hover:bg-slate-100 hover:text-slate-800"
                              }`}
                              title="Record actions"
                              aria-label={`Actions for ${record.customer?.name || "insurance record"}`}
                              aria-haspopup="menu"
                              aria-expanded={actionMenu?.record.id === record.id}
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer: 100% Dynamic based on Backend Data */}
            <div className="px-5 py-3.5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500">
              <p>
                {totalCount === 0 ? (
                  <span>Showing 0 of 0 records</span>
                ) : (
                  <span>
                    Showing{" "}
                    <span className="font-semibold text-slate-800">
                      {startRecord}-{endRecord}
                    </span>{" "}
                    of{" "}
                    <span className="font-semibold text-slate-800">
                      {totalCount.toLocaleString("en-IN")}
                    </span>{" "}
                    records
                  </span>
                )}
              </p>

              {totalPages > 0 && totalCount > 0 && (
                <div className="flex items-center gap-1.5 self-end sm:self-auto">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent rounded-lg font-medium cursor-pointer"
                  >
                    &lt; Previous
                  </button>

                  {paginationPages.map((pageItem, idx) => {
                    if (typeof pageItem === "number") {
                      const isActive = pageItem === currentPage;
                      return (
                        <button
                          key={`page-${pageItem}`}
                          type="button"
                          onClick={() => setCurrentPage(pageItem)}
                          className={`w-7 h-7 rounded-lg font-semibold flex items-center justify-center cursor-pointer transition-colors ${
                            isActive
                              ? "bg-blue-600 text-white shadow-xs"
                              : "text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          {pageItem}
                        </button>
                      );
                    }
                    return (
                      <span key={`dots-${idx}`} className="px-1 text-slate-400 select-none">
                        ...
                      </span>
                    );
                  })}

                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent rounded-lg font-medium cursor-pointer"
                  >
                    Next &gt;
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {actionMenu &&
        createPortal(
          <>
            <button
              type="button"
              className="fixed inset-0 z-40 cursor-default"
              onClick={(event) => {
                event.stopPropagation();
                setActionMenu(null);
              }}
              aria-label="Close actions menu"
            />
            <div
              role="menu"
              aria-label="Insurance record actions"
              className="fixed z-50 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
              style={{ top: actionMenu.top, left: actionMenu.left }}
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const record = actionMenu.record;
                  setActionMenu(null);
                  handleOpenEditModal(record);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-blue-600 cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit Record
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={Boolean(
                  actionMenu.record.renewed_policy_id ||
                    ["scheduled", "renewed"].includes(
                      getPolicyLifecycleStatus(actionMenu.record)
                    )
                )}
                onClick={() => {
                  const record = actionMenu.record;
                  setActionMenu(null);
                  handleOpenRenewModal(record);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-emerald-600 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                title={
                  actionMenu.record.renewed_policy_id
                    ? "Policy already renewed"
                    : "Renew Policy"
                }
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Renew Policy
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={(actionMenu.record.balance ?? 0) <= 0}
                onClick={() => {
                  const record = actionMenu.record;
                  setActionMenu(null);
                  handleOpenPaymentModal(record);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-blue-50 hover:text-blue-600 disabled:cursor-default disabled:text-emerald-600 disabled:opacity-70 cursor-pointer"
                title={
                  (actionMenu.record.balance ?? 0) <= 0
                    ? "Policy is fully paid (₹0 outstanding)"
                    : "Add Payment"
                }
              >
                {(actionMenu.record.balance ?? 0) <= 0 ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <CreditCard className="h-3.5 w-3.5" />
                )}
                {(actionMenu.record.balance ?? 0) <= 0 ? "Paid" : "Add Payment"}
              </button>
              {["expiring_soon", "expiring_today"].includes(getPolicyLifecycleStatus(actionMenu.record)) && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={queueingRenewalId !== null || actionMenu.record.payment_status === "PAID"}
                  onClick={() => void handleSendRenewal(actionMenu.record)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-emerald-50 hover:text-emerald-600 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  {queueingRenewalId === actionMenu.record.id ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : (
                    <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  {queueingRenewalId === actionMenu.record.id ? "Queueing..." : "Send WhatsApp Renewal"}
                </button>
              )}
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const record = actionMenu.record;
                  setActionMenu(null);
                  handleDeleteRecord(record);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-600 transition-colors hover:bg-red-50 hover:text-red-700 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Record
              </button>
            </div>
          </>,
          document.body
        )}

      {isPinModalOpen && (
        <ExportPinModal
          isOpen
          onClose={() => {
            setIsPinModalOpen(false);
            setPendingAction(null);
          }}
          onSuccess={handlePinSuccess}
          requireConfirmation={pendingAction === "save_pdf" || pendingAction === "print_all"}
          confirmationLabel={pendingAction === "save_pdf" ? "Open Save as PDF" : "Open Print All"}
          title="Export Authorization"
          description={
            pendingAction === "export_csv"
              ? "Enter your Export Security PIN to download Insurance Records as CSV."
              : pendingAction === "save_pdf"
              ? "Enter your Export Security PIN to save Insurance Records as PDF."
              : "Enter your Export Security PIN to print all Insurance Records."
          }
        />
      )}
    </DashboardLayout>
  );
}

export default function InsuranceRecordsPage() {
  return (
    <Suspense
      fallback={
        <DashboardLayout title="Insurance Records">
          <div className="py-24 flex flex-col items-center justify-center text-slate-400">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600 mb-2" />
            <p className="text-xs">Loading records...</p>
          </div>
        </DashboardLayout>
      }
    >
      <InsuranceRecordsContent />
    </Suspense>
  );
}
