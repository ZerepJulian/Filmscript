import { firebaseConfig } from "./firebase-config.js";

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.10.0/firebase-app.js";
import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.10.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.10.0/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const els = {
  displayNameInput: document.getElementById("displayNameInput"),
  roomIdInput: document.getElementById("roomIdInput"),
  createRoomBtn: document.getElementById("createRoomBtn"),
  authStatus: document.getElementById("authStatus"),
  roomStatus: document.getElementById("roomStatus"),
  sceneList: document.getElementById("sceneList"),
  addSceneBtn: document.getElementById("addSceneBtn"),
  screenplayEditor: document.getElementById("screenplayEditor")
};

const state = {
  user: null,
  roomId: "",
  scenes: [],
  selectedSceneId: null
};

init();

function init() {
  bindUI();
  startAuth();
}

function bindUI() {
  els.createRoomBtn.addEventListener("click", joinRoom);
  els.addSceneBtn.addEventListener("click", addScene);

  els.screenplayEditor.addEventListener("input", () => {
    saveScene();
  });
}

/* =========================
   🔥 AUTH (DEBUG VERSION)
========================= */
function startAuth() {
  els.authStatus.textContent = "Signing in...";

  onAuthStateChanged(auth, async (user) => {
    if (user) {
      state.user = user;
      console.log("✅ AUTH SUCCESS:", user);

      els.authStatus.textContent =
        "Signed in: " + user.uid.substring(0, 8);

      return;
    }

    try {
      console.log("⏳ Trying anonymous login...");
      await signInAnonymously(auth);
    } catch (error) {
      console.error("🔥 FIREBASE AUTH ERROR:", error);

      els.authStatus.textContent =
        "Auth error: " + error.code;

      alert(
        "FIREBASE ERROR:\n\n" +
        "Code: " + error.code + "\n\n" +
        "Message: " + error.message
      );
    }
  });
}

/* =========================
   🏠 ROOM
========================= */
async function joinRoom() {
  if (!state.user) {
    alert("Firebase not ready:\n\n" + els.authStatus.textContent);
    return;
  }

  const roomId = els.roomIdInput.value.trim();

  if (!roomId) {
    alert("Enter a room ID");
    return;
  }

  state.roomId = roomId;
  els.roomStatus.textContent = "Room: " + roomId;

  const roomRef = doc(db, "rooms", roomId);
  const roomSnap = await getDoc(roomRef);

  if (!roomSnap.exists()) {
    await setDoc(roomRef, {
      createdAt: serverTimestamp()
    });
  }

  listenScenes();
}

/* =========================
   🎬 SCENES
========================= */
function listenScenes() {
  const scenesRef = collection(db, "rooms", state.roomId, "scenes");

  onSnapshot(query(scenesRef, orderBy("createdAt")), (snap) => {
    state.scenes = snap.docs.map((d) => ({
      id: d.id,
      ...d.data()
    }));

    renderScenes();
  });
}

function renderScenes() {
  els.sceneList.innerHTML = "";

  state.scenes.forEach((scene) => {
    const div = document.createElement("div");
    div.textContent = scene.title || "Untitled";

    div.onclick = () => {
      state.selectedSceneId = scene.id;
      els.screenplayEditor.innerText = scene.content || "";
    };

    els.sceneList.appendChild(div);
  });
}

async function addScene() {
  if (!state.roomId) return alert("Join room first");

  await addDoc(
    collection(db, "rooms", state.roomId, "scenes"),
    {
      title: "New Scene",
      content: "",
      createdAt: serverTimestamp()
    }
  );
}

/* =========================
   ✍️ SAVE
========================= */
async function saveScene() {
  if (!state.selectedSceneId) return;

  const sceneRef = doc(
    db,
    "rooms",
    state.roomId,
    "scenes",
    state.selectedSceneId
  );

  await updateDoc(sceneRef, {
    content: els.screenplayEditor.innerText,
    updatedAt: serverTimestamp()
  });
}
