const STORAGE_KEY = "expense-observer-transactions-v1";
const SETTINGS_KEY = "expense-observer-settings-v1";
const RATE_CACHE_KEY = "expense-observer-cny-hkd-rates-v1";

const categories = [
  "飲食", "交通", "家用", "醫療", "租金／住屋", "水電煤／電話",
  "購物", "娛樂／社交", "訂閱", "旅行", "比特幣",
  "指數基金／ETF", "搬屋基金", "應急基金", "其他"
];
const categoryIcons = {
  "飲食": "🍜", "交通": "🚆", "家用": "🏠", "醫療": "🩺",
  "租金／住屋": "🔑", "水電煤／電話": "💡", "購物": "🛍️",
  "娛樂／社交": "🎉", "訂閱": "📱", "旅行": "✈️",
  "比特幣": "₿", "指數基金／ETF": "📈", "搬屋基金": "📦",
  "應急基金": "🛟", "其他": "🧾"
};

const $ = (id) => document.getElementById(id);
const today = new Date();
const localDate = (date = today) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

let transactions = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
let settings = {
  income: 19000,
  spendingTarget: 10000,
  savingTarget: 6000,
  ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")
};
let editingId = null;
let rateRequestId = 0;
let suppressDataEvent = false;

function money(value, decimals = 0) {
  return new Intl.NumberFormat("zh-HK", {
    style: "currency", currency: "HKD",
    minimumFractionDigits: decimals, maximumFractionDigits: decimals
  }).format(Number(value) || 0);
}

function saveTransactions() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
  notifyDataChanged();
}

function notifyDataChanged() {
  if (!suppressDataEvent) window.dispatchEvent(new CustomEvent("expense-data-changed"));
}

function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("toast").classList.remove("show"), 2200);
}

function setDefaultForm() {
  $("date").value = localDate();
  $("purpose").value = "必要生活";
  $("category").value = "飲食";
  $("merchant").value = "";
  $("payment").value = "電子錢包／電子支付";
  $("currency").value = "HKD";
  $("amount").value = "";
  $("exchangeRate").value = "";
  $("note").value = "";
  editingId = null;
  toggleCurrency();
}

function populateCategories() {
  $("category").innerHTML = categories.map(c => `<option>${c}</option>`).join("");
}

function monthTransactions() {
  const month = $("viewMonth").value;
  return transactions.filter(t => t.date.startsWith(month));
}

function render() {
  const rows = monthTransactions();
  const spending = rows
    .filter(t => ["必要生活", "想要／享受"].includes(t.purpose))
    .reduce((sum, t) => sum + t.hkdAmount, 0);
  const saving = rows
    .filter(t => ["投資", "儲蓄"].includes(t.purpose))
    .reduce((sum, t) => sum + t.hkdAmount, 0);
  const balance = settings.income - spending - saving;
  const savingRate = settings.income ? saving / settings.income : 0;

  $("monthSpending").textContent = money(spending);
  $("monthSaving").textContent = money(saving);
  $("monthBalance").textContent = money(balance);
  $("savingRate").textContent = `${Math.round(savingRate * 100)}%`;
  $("savingProgress").style.width = `${Math.min(100, savingRate * 100)}%`;
  $("spendingHint").textContent = `目標 ≤ ${money(settings.spendingTarget)}`;
  $("savingHint").textContent = `目標 ≥ ${money(settings.savingTarget)}`;
  $("monthBalance").style.color = balance < 0 ? "#ffb0b0" : "";

  renderBreakdown(rows);
  renderTransactions(rows);
}

function renderBreakdown(rows) {
  const grouped = {};
  rows.forEach(t => grouped[t.category] = (grouped[t.category] || 0) + t.hkdAmount);
  const sorted = Object.entries(grouped).sort((a, b) => b[1] - a[1]);
  const max = sorted[0]?.[1] || 1;
  $("breakdown").innerHTML = sorted.length
    ? sorted.map(([category, amount]) => `
        <div class="breakdown-row">
          <span>${categoryIcons[category] || "🧾"} ${category}</span>
          <div class="bar"><div style="width:${amount / max * 100}%"></div></div>
          <strong>${money(amount)}</strong>
        </div>`).join("")
    : `<div class="empty-state"><p>這個月還沒有資料。</p></div>`;
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

function renderTransactions(rows) {
  const sorted = [...rows].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  $("emptyState").classList.toggle("hidden", sorted.length > 0);
  $("transactionList").innerHTML = sorted.map(t => `
    <article class="transaction">
      <div class="transaction-icon">${categoryIcons[t.category] || "🧾"}</div>
      <div class="transaction-main">
        <strong>${escapeHtml(t.merchant || t.category)}</strong>
        <small>${t.date} · ${escapeHtml(t.payment)} · ${escapeHtml(t.purpose)}</small>
      </div>
      <div class="transaction-value">
        <strong>${money(t.hkdAmount, 2)}</strong>
        ${t.currency === "CNY" ? `<small>¥${Number(t.amount).toFixed(2)} × ${Number(t.exchangeRate).toFixed(4)}</small>` : ""}
        <button class="delete-button" data-delete="${t.id}">刪除</button>
      </div>
    </article>`).join("");
}

async function fetchRate(force = false) {
  if ($("currency").value !== "CNY") return;
  const date = $("date").value || localDate();
  const cache = JSON.parse(localStorage.getItem(RATE_CACHE_KEY) || "{}");
  if (!force && cache[date]) {
    applyRate(cache[date].rate, cache[date].date, true);
    return;
  }

  const requestId = ++rateRequestId;
  $("rateStatus").textContent = "正在取得當日參考匯率…";
  $("refreshRate").disabled = true;
  try {
    const response = await fetch(`https://api.frankfurter.dev/v2/rate/CNY/HKD?date=${date}`);
    if (!response.ok) throw new Error("rate unavailable");
    const data = await response.json();
    if (requestId !== rateRequestId) return;
    const rate = Number(data.rate);
    if (!Number.isFinite(rate)) throw new Error("invalid rate");
    cache[date] = { rate, date: data.date || date };
    localStorage.setItem(RATE_CACHE_KEY, JSON.stringify(cache));
    applyRate(rate, data.date || date, false);
  } catch {
    $("rateStatus").textContent = "暫時無法自動取得匯率，請手動輸入銀行／支付平台顯示的匯率。";
    $("exchangeRate").focus();
  } finally {
    $("refreshRate").disabled = false;
  }
}

function applyRate(rate, rateDate, cached) {
  $("exchangeRate").value = Number(rate).toFixed(4);
  $("rateStatus").textContent = `${rateDate} 參考匯率${cached ? "（已暫存）" : ""}；實際結算可能不同。`;
  updateConversion();
}

function updateConversion() {
  const amount = Number($("amount").value);
  const rate = $("currency").value === "CNY" ? Number($("exchangeRate").value) : 1;
  $("convertedAmount").textContent = money(amount * rate, 2);
}

function toggleCurrency() {
  const isCny = $("currency").value === "CNY";
  $("rateField").classList.toggle("hidden", !isCny);
  $("conversionBox").classList.toggle("hidden", !isCny);
  $("exchangeRate").required = isCny;
  if (isCny) fetchRate();
  else updateConversion();
}

function exportCsv() {
  const headers = ["日期", "用途類型", "分類", "內容／商戶", "付款方式", "原幣", "原幣金額", "匯率", "港幣金額", "備註"];
  const csvRows = [headers, ...transactions.map(t => [
    t.date, t.purpose, t.category, t.merchant, t.payment, t.currency,
    t.amount, t.exchangeRate, t.hkdAmount, t.note
  ])];
  const csv = "\uFEFF" + csvRows.map(row => row.map(value =>
    `"${String(value ?? "").replaceAll('"', '""')}"`
  ).join(",")).join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = `消費記錄-${localDate()}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

$("expenseForm").addEventListener("submit", event => {
  event.preventDefault();
  const currency = $("currency").value;
  const amount = Number($("amount").value);
  const exchangeRate = currency === "CNY" ? Number($("exchangeRate").value) : 1;
  if (!amount || !exchangeRate) {
    toast("請輸入有效金額及匯率");
    return;
  }
  transactions.push({
    id: crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`,
    date: $("date").value,
    purpose: $("purpose").value,
    category: $("category").value,
    merchant: $("merchant").value.trim(),
    payment: $("payment").value,
    currency,
    amount,
    exchangeRate,
    hkdAmount: Number((amount * exchangeRate).toFixed(2)),
    note: $("note").value.trim(),
    createdAt: Date.now()
  });
  saveTransactions();
  $("viewMonth").value = $("date").value.slice(0, 7);
  setDefaultForm();
  render();
  toast("已儲存這筆記錄");
});

$("transactionList").addEventListener("click", event => {
  const id = event.target.dataset.delete;
  if (!id) return;
  transactions = transactions.filter(t => t.id !== id);
  saveTransactions();
  render();
  toast("記錄已刪除");
});

$("currency").addEventListener("change", toggleCurrency);
$("date").addEventListener("change", () => $("currency").value === "CNY" && fetchRate());
$("amount").addEventListener("input", updateConversion);
$("exchangeRate").addEventListener("input", () => {
  $("rateStatus").textContent = "使用你手動輸入的匯率。";
  updateConversion();
});
$("refreshRate").addEventListener("click", () => fetchRate(true));
$("viewMonth").addEventListener("change", render);
$("resetForm").addEventListener("click", setDefaultForm);
$("exportCsv").addEventListener("click", exportCsv);

$("openSettings").addEventListener("click", () => {
  $("incomeSetting").value = settings.income;
  $("spendingSetting").value = settings.spendingTarget;
  $("savingSetting").value = settings.savingTarget;
  $("settingsDialog").showModal();
});

$("settingsForm").addEventListener("submit", () => {
  settings = {
    income: Number($("incomeSetting").value),
    spendingTarget: Number($("spendingSetting").value),
    savingTarget: Number($("savingSetting").value)
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  notifyDataChanged();
  render();
  toast("設定已更新");
});

$("clearAll").addEventListener("click", () => {
  if (!confirm("確定清除所有記錄？此動作不能復原。")) return;
  transactions = [];
  saveTransactions();
  $("settingsDialog").close();
  render();
  toast("所有記錄已清除");
});

populateCategories();
$("viewMonth").value = localDate().slice(0, 7);
setDefaultForm();
render();

window.expenseObserver = {
  getData() {
    return {
      transactions: JSON.parse(JSON.stringify(transactions)),
      settings: { ...settings }
    };
  },
  applyCloudData(data) {
    suppressDataEvent = true;
    transactions = Array.isArray(data?.transactions) ? data.transactions : [];
    settings = {
      income: 19000,
      spendingTarget: 10000,
      savingTarget: 6000,
      ...(data?.settings || {})
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    suppressDataEvent = false;
    render();
  },
  toast
};

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("service-worker.js").catch(() => {});
}
