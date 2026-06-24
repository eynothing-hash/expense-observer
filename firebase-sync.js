import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  browserLocalPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  doc,
  getDoc,
  getFirestore,
  setDoc
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDEofm-bXNc8tWkBlUrJ46cGHov_279DII",
  authDomain: "expense-observer-backup.firebaseapp.com",
  projectId: "expense-observer-backup",
  storageBucket: "expense-observer-backup.firebasestorage.app",
  messagingSenderId: "471465770803",
  appId: "1:471465770803:web:463e7deb7a55732909c846"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });
const SYNC_USER_KEY = "expense-observer-cloud-user-v1";

const authButton = document.getElementById("authButton");
const cloudStatus = document.getElementById("cloudStatus");
let currentUser = null;
let saveTimer = null;
let syncing = false;

function setStatus(text) {
  cloudStatus.textContent = text;
}

function backupRef(user) {
  return doc(db, "users", user.uid, "backups", "main");
}

function mergeTransactions(localRows = [], cloudRows = []) {
  const merged = new Map();
  [...cloudRows, ...localRows].forEach(row => {
    if (row?.id) merged.set(row.id, row);
  });
  return [...merged.values()];
}

async function initialSync(user) {
  setStatus("正在檢查雲端備份…");
  const localData = window.expenseObserver.getData();
  const snapshot = await getDoc(backupRef(user));

  if (!snapshot.exists()) {
    await saveToCloud(localData);
    localStorage.setItem(SYNC_USER_KEY, user.uid);
    window.expenseObserver.toast("已建立私人雲端備份");
    return;
  }

  const cloudData = snapshot.data();
  if (localStorage.getItem(SYNC_USER_KEY) === user.uid) {
    window.expenseObserver.applyCloudData(cloudData);
    setStatus("已從 Google 雲端恢復");
    return;
  }

  const mergedData = {
    transactions: mergeTransactions(localData.transactions, cloudData.transactions),
    settings: cloudData.settings || localData.settings
  };
  window.expenseObserver.applyCloudData(mergedData);
  await saveToCloud(mergedData);
  localStorage.setItem(SYNC_USER_KEY, user.uid);
  window.expenseObserver.toast("雲端備份已同步");
}

async function saveToCloud(data = window.expenseObserver.getData()) {
  if (!currentUser || syncing) return;
  syncing = true;
  setStatus("正在備份…");
  try {
    await setDoc(backupRef(currentUser), {
      transactions: data.transactions,
      settings: data.settings,
      updatedAt: Date.now(),
      schemaVersion: 1
    });
    localStorage.setItem(SYNC_USER_KEY, currentUser.uid);
    setStatus("已自動備份至 Google 雲端");
  } catch (error) {
    console.error("Cloud backup failed", error);
    setStatus("雲端備份失敗 · 資料仍保存在此裝置");
  } finally {
    syncing = false;
  }
}

function scheduleSave() {
  if (!currentUser) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveToCloud(), 700);
}

window.addEventListener("expense-data-changed", scheduleSave);

authButton.addEventListener("click", async () => {
  try {
    if (currentUser) {
      await signOut(auth);
    } else {
      await signInWithPopup(auth, provider);
    }
  } catch (error) {
    if (error.code !== "auth/popup-closed-by-user") {
      console.error("Authentication failed", error);
      window.expenseObserver.toast("Google登入未完成，請再試一次");
    }
  }
});

await setPersistence(auth, browserLocalPersistence);

onAuthStateChanged(auth, async user => {
  currentUser = user;
  if (!user) {
    authButton.textContent = "Google登入";
    authButton.classList.remove("signed-in");
    setStatus("尚未登入 · 僅儲存在此裝置");
    return;
  }

  authButton.textContent = user.displayName || "已登入";
  authButton.classList.add("signed-in");
  try {
    await initialSync(user);
  } catch (error) {
    console.error("Initial sync failed", error);
    setStatus("同步失敗 · 資料仍保存在此裝置");
    window.expenseObserver.toast("雲端同步暫時失敗");
  }
});
