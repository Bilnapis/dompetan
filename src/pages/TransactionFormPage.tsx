import { useState, useEffect, useMemo, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { useNoteSuggestions } from "../hooks/useNoteSuggestions";
import { CategoryPickerSheet } from "../components/ui/CategoryPickerSheet";
import { AccountPickerSheet } from "../components/ui/AccountPickerSheet";
import { NumpadSheet } from "../components/ui/NumpadSheet";
import { useCategories } from "../hooks/useCategories";
import { useAccounts } from "../hooks/useAccounts";
import { useTransactions } from "../hooks/useTransactions";
import { useSettings } from "../contexts/SettingsContext";
import { toDateInputValue, getCurrentCycleRange } from "../lib/helpers";
import type { CategoryType, TransactionWithDetails } from "../types/database";

export function TransactionFormPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const editData = (location.state as any)
    ?.editData as TransactionWithDetails | null;
  const prefilledDate = (location.state as any)?.prefilledDate as
    | string
    | undefined;
  const { settings, loading: settingsLoading } = useSettings();

  const monthRange = useMemo(() => {
    if (settingsLoading) return null;
    return getCurrentCycleRange(
      settings?.month_start_date || 1,
      settings?.weekend_behavior || "none",
    );
  }, [settings, settingsLoading]);

  const { addTransaction, addTransfer, updateTransaction, deleteTransaction } =
    useTransactions(
      monthRange
        ? {
            startDate: monthRange.start,
            endDate: monthRange.end,
          }
        : undefined,
    );

  const [type, setType] = useState<CategoryType | "transfer">("expense");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [toAccountId, setToAccountId] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(prefilledDate ?? toDateInputValue());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [showAccountPicker, setShowAccountPicker] = useState(false);
  const [showToAccountPicker, setShowToAccountPicker] = useState(false);
  const [showNumpad, setShowNumpad] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const noteWrapperRef = useRef<HTMLDivElement>(null);

  const allNoteSuggestions = useNoteSuggestions();

  // Fetch categories based on selected type
  const { categories } = useCategories(type);
  const { accounts } = useAccounts();

  // Find selected category / account for display
  const selectedCategory = categories.find((c) => c.id === categoryId);
  const selectedAccount = accounts.find((a) => a.id === accountId);
  const selectedToAccount = accounts.find((a) => a.id === toAccountId);

  // Read result back from CalculatorPage
  useEffect(() => {
    const state = location.state as any;
    if (state?.calculatorResult !== undefined) {
      setAmount(state.calculatorResult);
      // Clear the state so it doesn't re-apply on re-render
      window.history.replaceState(
        {
          ...window.history.state,
          usr: { ...state, calculatorResult: undefined },
        },
        "",
      );
    }
  }, [location.state]);

  // Pre-fill form when editing
  useEffect(() => {
    if (editData) {
      setType(editData.type);
      setAmount(String(editData.amount));
      setCategoryId(editData.category_id || "");
      setAccountId(editData.account_id || "");
      setNote(editData.note || "");
      setDate(toDateInputValue(editData.transaction_date));
    }
  }, [editData]);

  // Close suggestions on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        noteWrapperRef.current &&
        !noteWrapperRef.current.contains(e.target as Node)
      ) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filteredSuggestions = useMemo(() => {
    if (!note.trim()) return [];
    const q = note.trim().toLowerCase();
    return allNoteSuggestions
      .filter((s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q)
      .slice(0, 5);
  }, [note, allNoteSuggestions]);

  // Reset highlight whenever suggestions list changes
  useEffect(() => {
    setHighlightedIndex(-1);
  }, [filteredSuggestions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const numAmount = parseFloat(amount);
    if (!numAmount || numAmount <= 0) {
      setError("Masukkan jumlah yang valid");
      return;
    }

    if (type === "transfer") {
      if (accountId === toAccountId) {
        setError("Pos keuangan asal dan tujuan tidak boleh sama");
        return;
      }
      if (!accountId || !toAccountId) {
        setError("Pilih pos keuangan asal dan tujuan");
        return;
      }
    }

    setLoading(true);

    let result;
    if (type === "transfer") {
      const data = {
        type: "transfer" as const,
        amount: numAmount,
        from_account_id: accountId,
        to_account_id: toAccountId,
        note: note.trim() || null,
        transaction_date: date,
      };
      result = await addTransfer(
        data.from_account_id,
        data.to_account_id,
        data.amount,
        data.transaction_date,
        data.note || undefined,
      );
    } else {
      const data = {
        amount: numAmount,
        type: type as CategoryType,
        category_id: categoryId || null,
        account_id: accountId || null,
        note: note.trim() || null,
        transaction_date: date,
      };

      if (editData) {
        result = await updateTransaction(editData.id, data);
      } else {
        result = await addTransaction(data);
      }
    }

    if (result && "error" in result && result.error) {
      setError(result.error);
      setLoading(false);
    } else {
      setLoading(false);
      navigate(-1); // Go back after success
    }
  };

  const handleDelete = async () => {
    if (!editData) return;
    if (confirm("Hapus transaksi ini?")) {
      await deleteTransaction(editData.id);
      navigate(-1);
    }
  };

  return (
    <div className="max-w-lg mx-auto bg-dark-900 min-h-screen text-dark-100 flex flex-col lg:min-h-0 lg:mt-8 lg:mb-8 lg:rounded-2xl lg:border lg:border-dark-700/50 lg:shadow-2xl lg:overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-4 border-b border-dark-800 sticky top-0 bg-dark-900/95 backdrop-blur-sm z-10">
        <button
          onClick={() => navigate(-1)}
          className="p-1 -ml-1 text-dark-200 hover:text-white transition-colors"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
        <h1 className="font-medium text-[15px]">
          {editData ? "Edit Transaksi" : "Tambah Transaksi"}
        </h1>
        <div className="w-8"></div> {/* Spacer to center title */}
      </div>

      {/* Form Content */}
      <div className="flex-1 overflow-y-auto p-4 pb-20">
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-expense/10 border border-expense/20 text-expense text-sm text-center">
              {error}
            </div>
          )}

          {/* Type Toggle */}
          <div>
            <label className="block text-sm font-medium text-dark-300 mb-1.5">
              Tipe
            </label>
            <div className="flex rounded-xl overflow-hidden border border-dark-700">
              <button
                type="button"
                onClick={() => {
                  setType("income");
                  setCategoryId("");
                }}
                className={`
                  flex-1 py-2.5 text-sm font-medium transition-all duration-200
                  ${type === "income" ? "bg-income text-white" : "bg-dark-800 text-dark-400 hover:text-dark-200"}
                `}
              >
                Pemasukan
              </button>
              <button
                type="button"
                onClick={() => {
                  setType("expense");
                  setCategoryId("");
                }}
                className={`
                  flex-1 py-2.5 text-sm font-medium transition-all duration-200
                  ${type === "expense" ? "bg-expense text-white" : "bg-dark-800 text-dark-400 hover:text-dark-200"}
                `}
              >
                Pengeluaran
              </button>
              <button
                type="button"
                onClick={() => {
                  setType("transfer");
                  setCategoryId("");
                }}
                className={`
                  flex-1 py-2.5 text-sm font-medium transition-all duration-200 border-l border-dark-700
                  ${type === "transfer" ? "bg-primary-500 text-white" : "bg-dark-800 text-dark-400 hover:text-dark-200"}
                `}
              >
                Transfer
              </button>
            </div>
          </div>

          {/* Note with autocomplete */}
          <div className="relative" ref={noteWrapperRef}>
            <Input
              type="text"
              label="Catatan"
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              onKeyDown={(e) => {
                if (!showSuggestions || filteredSuggestions.length === 0) {
                  if (e.key === "Escape") setShowSuggestions(false);
                  return;
                }
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHighlightedIndex((i) =>
                    i < filteredSuggestions.length - 1 ? i + 1 : 0,
                  );
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHighlightedIndex((i) =>
                    i > 0 ? i - 1 : filteredSuggestions.length - 1,
                  );
                } else if (e.key === "Enter" && highlightedIndex >= 0) {
                  e.preventDefault();
                  setNote(filteredSuggestions[highlightedIndex]);
                  setShowSuggestions(false);
                } else if (e.key === "Escape") {
                  setShowSuggestions(false);
                }
              }}
              placeholder="Misal: Makan siang..."
              autoFocus={!editData}
              autoComplete="off"
            />
            {showSuggestions && filteredSuggestions.length > 0 && (
              <ul
                className="absolute left-0 right-0 z-50 mt-1 rounded-xl border border-dark-700 bg-dark-800 shadow-xl overflow-hidden"
                style={{ top: "100%" }}
              >
                {filteredSuggestions.map((s, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className={`w-full px-4 py-2.5 text-left text-sm transition-colors flex items-center gap-2 ${
                        i === highlightedIndex
                          ? "bg-dark-600 text-white"
                          : "text-dark-100 hover:bg-dark-700"
                      }`}
                      onMouseEnter={() => setHighlightedIndex(i)}
                      onMouseDown={(e) => {
                        e.preventDefault(); // prevent input blur
                        setNote(s);
                        setShowSuggestions(false);
                      }}
                    >
                      <span>{s}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Amount — tappable field that opens NumpadSheet */}
          <div className="w-full">
            <label className="block text-sm font-medium text-dark-300 mb-1.5">
              Jumlah <span className="text-expense">*</span>
            </label>
            <button
              type="button"
              onClick={() => setShowNumpad(true)}
              className={`
                w-full px-4 py-2.5 rounded-xl text-left
                bg-dark-800 border transition-all duration-200
                hover:border-dark-600 focus:outline-none focus:ring-2 focus:ring-primary-500/50
                ${showNumpad ? "border-primary-500 ring-2 ring-primary-500/30" : "border-dark-700"}
              `}
            >
              {amount ? (
                <span className="text-dark-100 text-sm font-medium">
                  Rp {Number(amount).toLocaleString("id-ID")}
                </span>
              ) : (
                <span className="text-dark-500 text-sm">Rp 0</span>
              )}
            </button>
          </div>

          {/* Category - Tappable field that opens bottom sheet */}
          {type !== "transfer" && (
            <div className="w-full">
              <label className="block text-sm font-medium text-dark-300 mb-1.5">
                Kategori
              </label>
              <button
                type="button"
                onClick={() => setShowCategoryPicker(true)}
                className={`
                  w-full px-4 py-2.5 rounded-xl text-left
                  bg-dark-800 border border-dark-700
                  transition-all duration-200
                  hover:border-dark-600
                  focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500
                  flex items-center gap-3
                `}
              >
                {selectedCategory ? (
                  <>
                    <span className="text-lg leading-none">
                      {selectedCategory.icon || "📁"}
                    </span>
                    <span className="text-dark-100 text-sm">
                      {selectedCategory.name}
                    </span>
                  </>
                ) : (
                  <span className="text-dark-500 text-sm">Pilih kategori</span>
                )}
              </button>
            </div>
          )}

          {/* Account / Dompet */}
          <div className="w-full">
            <label className="block text-sm font-medium text-dark-300 mb-1.5">
              {type === "transfer"
                ? "Dari Pos Keuangan"
                : "Pos Keuangan / Dompet"}
            </label>
            <button
              type="button"
              onClick={() => setShowAccountPicker(true)}
              className="w-full px-4 py-2.5 rounded-xl text-left bg-dark-800 border border-dark-700 transition-all duration-200 hover:border-dark-600 focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500 flex items-center gap-3"
            >
              {selectedAccount ? (
                <span className="text-dark-100 text-sm">
                  {selectedAccount.name}
                </span>
              ) : (
                <span className="text-dark-500 text-sm">
                  Pilih pos keuangan
                </span>
              )}
            </button>
          </div>

          {/* To Account (Only for Transfer) */}
          {type === "transfer" && (
            <div className="w-full">
              <label className="block text-sm font-medium text-dark-300 mb-1.5">
                Ke Pos Keuangan
              </label>
              <button
                type="button"
                onClick={() => setShowToAccountPicker(true)}
                className="w-full px-4 py-2.5 rounded-xl text-left bg-dark-800 border border-dark-700 transition-all duration-200 hover:border-dark-600 focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500 flex items-center gap-3"
              >
                {selectedToAccount ? (
                  <span className="text-dark-100 text-sm">
                    {selectedToAccount.name}
                  </span>
                ) : (
                  <span className="text-dark-500 text-sm">
                    Pilih pos keuangan tujuan
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Date */}
          <Input
            type="date"
            label="Tanggal"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />

          {/* Submit */}
          <div className="flex gap-3 pt-4">
            {editData && (
              <Button
                type="button"
                variant="secondary"
                onClick={handleDelete}
                className="!px-4 text-expense hover:bg-expense/10 hover:text-expense hover:border-expense/30"
              >
                Hapus
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              fullWidth
              onClick={() => navigate(-1)}
            >
              Batal
            </Button>
            <Button type="submit" fullWidth loading={loading}>
              {editData ? "Simpan" : "Tambah"}
            </Button>
          </div>
        </form>
      </div>

      {/* Category Picker Bottom Sheet */}
      {type !== "transfer" && (
        <CategoryPickerSheet
          isOpen={showCategoryPicker}
          onClose={() => setShowCategoryPicker(false)}
          categories={categories}
          selectedId={categoryId}
          onSelect={(id) => setCategoryId(id)}
        />
      )}

      {/* Account Picker Bottom Sheets */}
      <AccountPickerSheet
        isOpen={showAccountPicker}
        onClose={() => setShowAccountPicker(false)}
        accounts={accounts}
        selectedId={accountId}
        onSelect={(id) => setAccountId(id)}
        title={
          type === "transfer" ? "Dari Pos Keuangan" : "Pos Keuangan / Dompet"
        }
      />
      {type === "transfer" && (
        <AccountPickerSheet
          isOpen={showToAccountPicker}
          onClose={() => setShowToAccountPicker(false)}
          accounts={accounts}
          selectedId={toAccountId}
          onSelect={(id) => setToAccountId(id)}
          title="Ke Pos Keuangan"
        />
      )}

      {/* Numpad Bottom Sheet */}
      <NumpadSheet
        isOpen={showNumpad}
        value={amount}
        onChange={setAmount}
        onDone={() => setShowNumpad(false)}
        onOpenCalculator={() => {
          setShowNumpad(false);
          navigate("/calculator", {
            state: { returnPath: "/transaction/form" },
          });
        }}
      />
    </div>
  );
}
