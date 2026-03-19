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
  getDocs,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  writeBatch
} from "https://www.gstatic.com/firebasejs/12.10.0/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const els = {
  displayNameInput: document.getElementById("displayNameInput"),
  roomIdInput: document.getElementById("roomIdInput"),
  createRoomBtn: document.getElementById("createRoomBtn"),
  copyRoomBtn: document.getElementById("copyRoomBtn"),
  authStatus: document.getElementById("authStatus"),
  roomStatus: document.getElementById("roomStatus"),
  saveStatus: document.getElementById("saveStatus"),

  sceneList: document.getElementById("sceneList"),
  addSceneBtn: document.getElementById("addSceneBtn"),

  projectTitleInput: document.getElementById("projectTitleInput"),
  loglineInput: document.getElementById("loglineInput"),

  sceneTitleInput: document.getElementById("sceneTitleInput"),
  sceneLocationInput: document.getElementById("sceneLocationInput"),
  sceneMoodInput: document.getElementById("sceneMoodInput"),
  sceneContentInput: document.getElementById("sceneContentInput"),
  editorInfo: document.getElementById("editorInfo"),
  preview: document.getElementById("preview"),

  commentInput: document.getElementById("commentInput"),
  addCommentBtn: document.getElementById("addCommentBtn"),
  commentList: document.getElementById("commentList"),

  snapshotList: document.getElementById("snapshotList"),
  saveSnapshotBtn: document.getElementById("saveSnapshotBtn"),

  presenceList: document.getElementById("presenceList")
};

const state = {
  user: null,
  roomId: "",
  roomDoc: null,
  scenes: [],
  presence: [],
  comments: [],
  selectedSceneId: null,
  unsubscribers: [],
  heartbeatIntervalId: null,
  saveTimers: new Map()
};

const LOCAL_KEYS = {
  name: "scenesync-display-name",
  roomId: "scenesync-room-id"
};

bootstrap();

function bootstrap() {
  restoreLocalPrefs();
  bindUI();
  startAuth();
}

function restoreLocalPrefs() {
  const savedName = localStorage.getItem(LOCAL_KEYS.name);
  const savedRoomId = localStorage.getItem(LOCAL_KEYS.roomId);

  if (savedName) els.displayNameInput.value = savedName;
  if (savedRoomId) els.roomIdInput.value = savedRoomId;
}

function bindUI() {
  els.displayNameInput.addEventListener("input", () => {
    localStorage.setItem(LOCAL_KEYS.name, els.displayNameInput.value.trim());
  });

  els.roomIdInput.addEventListener("input", () => {
    localStorage.setItem(LOCAL_KEYS.roomId, sanitizeRoomId(els.roomIdInput.value));
  });

  els.createRoomBtn.addEventListener("click", joinOrCreateRoom);
  els.copyRoomBtn.addEventListener("click", copyRoomId);
  els.addSceneBtn.addEventListener("click", addScene);
  els.addCommentBtn.addEventListener("click", addComment);
  els.saveSnapshotBtn.addEventListener("click", saveSnapshot);

  els.projectTitleInput.addEventListener("input", debounceRoomPatch);
  els.loglineInput.addEventListener("input", debounceRoomPatch);

  els.sceneTitleInput.addEventListener("input", debounceScenePatch);
  els.sceneLocationInput.addEventListener("input", debounceScenePatch);
  els.sceneMoodInput.addEventListener("input", debounceScenePatch);
  els.sceneContentInput.addEventListener("input", () => {
    renderPreview(els.sceneContentInput.value);
    debounceScenePatch();
  });

  document.querySelectorAll("[data-insert]").forEach((btn) => {
    btn.addEventListener("click", () => insertAtCursor(btn.dataset.insert));
  });

  document.querySelectorAll("[data-format]").forEach((btn) => {
    btn.addEventListener("click", () => applyFormat(btn.dataset.format));
  });

  window.addEventListener("beforeunload", () => {
    markOffline();
  });
}

function startAuth() {
  els.authStatus.textContent = "Signing in...";

  onAuthStateChanged(auth, async (user) => {
    if (user) {
      state.user = user;
      els.authStatus.textContent = `Signed in as ${user.uid.slice(0, 8)}`;
      const autoRoom = sanitizeRoomId(els.roomIdInput.value);
      if (autoRoom) {
        await joinRoom(autoRoom);
      }
      return;
    }

    try {
      await signInAnonymously(auth);
    } catch (error) {
      console.error(error);
      els.authStatus.textContent = `Auth error: ${error.message}`;
    }
  });
}

async function joinOrCreateRoom() {
  const roomId = sanitizeRoomId(els.roomIdInput.value);
  if (!roomId) {
    alert("Enter a room ID first.");
    return;
  }
  await joinRoom(roomId);
}

async function joinRoom(roomId) {
  if (!state.user) {
    alert("Still connecting to Firebase. Try again.");
    return;
  }

  cleanupListeners();
  state.roomId = roomId;
  localStorage.setItem(LOCAL_KEYS.roomId, roomId);
  els.roomStatus.textContent = `Joining room: ${roomId}`;

  const roomRef = doc(db, "rooms", roomId);
  const roomSnap = await getDoc(roomRef);

  if (!roomSnap.exists()) {
    await setDoc(roomRef, {
      title: "Untitled Screenplay",
      logline: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: state.user.uid
    });
  }

  await upsertPresence(true);
  startHeartbeat();
  subscribeToRoom(roomId);
}

function subscribeToRoom(roomId) {
  const roomRef = doc(db, "rooms", roomId);
  const scenesRef = collection(db, "rooms", roomId, "scenes");
  const presenceRef = collection(db, "rooms", roomId, "presence");

  const unsubRoom = onSnapshot(roomRef, (snap) => {
    const data = snap.data();
    if (!data) return;

    state.roomDoc = { id: snap.id, ...data };
    els.projectTitleInput.value = data.title || "";
    els.loglineInput.value = data.logline || "";
    els.roomStatus.textContent = `In room: ${roomId}`;
  });

  const unsubScenes = onSnapshot(query(scenesRef, orderBy("order", "asc")), (snap) => {
    state.scenes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    if (!state.selectedSceneId && state.scenes.length) {
      state.selectedSceneId = state.scenes[0].id;
    }

    if (state.selectedSceneId && !state.scenes.some((s) => s.id === state.selectedSceneId)) {
      state.selectedSceneId = state.scenes[0]?.id ?? null;
    }

    renderSceneList();
    renderSelectedSceneEditor();
    subscribeToCommentsForSelectedScene();
    subscribeToSnapshotsForSelectedScene();
  });

  const unsubPresence = onSnapshot(presenceRef, (snap) => {
    const now = Date.now();
    state.presence = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((p) => {
        const ts = p.updatedAt?.toMillis ? p.updatedAt.toMillis() : 0;
        return now - ts < 45000;
      });

    renderPresence();
  });

  state.unsubscribers.push(unsubRoom, unsubScenes, unsubPresence);
}

function subscribeToCommentsForSelectedScene() {
  unsubscribeByPrefix("comments:");
  const sceneId = state.selectedSceneId;
  if (!state.roomId || !sceneId) {
    state.comments = [];
    renderComments();
    return;
  }

  const commentsRef = collection(db, "rooms", state.roomId, "scenes", sceneId, "comments");
  const unsub = onSnapshot(query(commentsRef, orderBy("createdAt", "desc")), (snap) => {
    state.comments = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderComments();
  });

  state.unsubscribers.push(wrapNamedUnsub(`comments:${sceneId}`, unsub));
}

function subscribeToSnapshotsForSelectedScene() {
  unsubscribeByPrefix("snapshots:");
  const sceneId = state.selectedSceneId;
  if (!state.roomId || !sceneId) {
    renderSnapshots([]);
    return;
  }

  const snapsRef = collection(db, "rooms", state.roomId, "scenes", sceneId, "snapshots");
  const unsub = onSnapshot(query(snapsRef, orderBy("createdAt", "desc")), (snap) => {
    const snapshots = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderSnapshots(snapshots);
  });

  state.unsubscribers.push(wrapNamedUnsub(`snapshots:${sceneId}`, unsub));
}

function wrapNamedUnsub(name, unsub) {
  const fn = () => unsub();
  fn.__name = name;
  return fn;
}

function unsubscribeByPrefix(prefix) {
  const next = [];
  for (const unsub of state.unsubscribers) {
    if (unsub.__name && unsub.__name.startsWith(prefix)) {
      try {
        unsub();
      } catch {}
    } else {
      next.push(unsub);
    }
  }
  state.unsubscribers = next;
}

function cleanupListeners() {
  for (const unsub of state.unsubscribers) {
    try {
      unsub();
    } catch {}
  }
  state.unsubscribers = [];
  stopHeartbeat();
}

async function upsertPresence(isOnline) {
  if (!state.roomId || !state.user) return;

  const presenceRef = doc(db, "rooms", state.roomId, "presence", state.user.uid);

  await setDoc(
    presenceRef,
    {
      uid: state.user.uid,
      name: getDisplayName(),
      online: isOnline,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
}

function startHeartbeat() {
  stopHeartbeat();
  state.heartbeatIntervalId = window.setInterval(() => {
    upsertPresence(true).catch(console.error);
  }, 20000);
}

function stopHeartbeat() {
  if (state.heartbeatIntervalId) {
    clearInterval(state.heartbeatIntervalId);
    state.heartbeatIntervalId = null;
  }
}

async function markOffline() {
  if (!state.roomId || !state.user) return;
  try {
    await upsertPresence(false);
  } catch {}
}

function getDisplayName() {
  const raw = els.displayNameInput.value.trim();
  if (raw) return raw.slice(0, 40);
  return `Writer-${state.user?.uid?.slice(0, 5) ?? "guest"}`;
}

async function patchRoomMeta() {
  if (!state.roomId) return;

  const roomRef = doc(db, "rooms", state.roomId);
  setSaving("Saving room...");

  await updateDoc(roomRef, {
    title: els.projectTitleInput.value.trim() || "Untitled Screenplay",
    logline: els.loglineInput.value.trim(),
    updatedAt: serverTimestamp()
  });

  setSaving("Room saved");
}

function debounceRoomPatch() {
  debounce("room-meta", patchRoomMeta, 400);
}

async function addScene() {
  if (!state.roomId) {
    alert("Join a room first.");
    return;
  }

  const nextOrder = state.scenes.length
    ? Math.max(...state.scenes.map((s) => Number(s.order || 0))) + 1
    : 1;

  const sceneRef = await addDoc(collection(db, "rooms", state.roomId, "scenes"), {
    title: `Scene ${nextOrder}`,
    location: "",
    mood: "",
    content: "",
    ownerName: getDisplayName(),
    ownerUid: state.user.uid,
    order: nextOrder,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedByName: getDisplayName(),
    updatedByUid: state.user.uid
  });

  state.selectedSceneId = sceneRef.id;
}

function getSelectedScene() {
  return state.scenes.find((s) => s.id === state.selectedSceneId) || null;
}

function renderSceneList() {
  els.sceneList.innerHTML = "";

  if (!state.scenes.length) {
    els.sceneList.innerHTML = `<div class="empty">No scenes yet.</div>`;
    return;
  }

  state.scenes.forEach((scene, index) => {
    const node = document.createElement("div");
    node.className = `scene-item ${scene.id === state.selectedSceneId ? "active" : ""}`;
    node.innerHTML = `
      <div class="scene-head">
        <div>
          <div class="scene-title">${escapeHtml(scene.title || `Scene ${index + 1}`)}</div>
          <div class="meta">${escapeHtml(scene.location || "No location")} · ${escapeHtml(scene.mood || "No mood")}</div>
        </div>
        <div class="meta">#${index + 1}</div>
      </div>
      <div class="pills">
        <span class="pill">${countWords(scene.content || "")} words</span>
        <span class="pill">${escapeHtml(scene.ownerName || "Unknown")}</span>
      </div>
      <div class="pills">
        <button class="btn small" data-action="up" data-id="${scene.id}">↑</button>
        <button class="btn small" data-action="down" data-id="${scene.id}">↓</button>
        <button class="btn small danger" data-action="delete" data-id="${scene.id}">Delete</button>
      </div>
    `;

    node.addEventListener("click", (event) => {
      const btn = event.target.closest("button");
      if (btn) return;

      state.selectedSceneId = scene.id;
      renderSceneList();
      renderSelectedSceneEditor();
      subscribeToCommentsForSelectedScene();
      subscribeToSnapshotsForSelectedScene();
    });

    els.sceneList.appendChild(node);
  });

  els.sceneList.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", async (event) => {
      event.stopPropagation();
      const action = btn.dataset.action;
      const id = btn.dataset.id;

      if (action === "up") await moveScene(id, -1);
      if (action === "down") await moveScene(id, 1);
      if (action === "delete") await deleteScene(id);
    });
  });
}

function renderSelectedSceneEditor() {
  const scene = getSelectedScene();

  if (!scene) {
    els.sceneTitleInput.value = "";
    els.sceneLocationInput.value = "";
    els.sceneMoodInput.value = "";
    els.sceneContentInput.value = "";
    els.editorInfo.textContent = "No scene selected";
    els.preview.innerHTML = "";
    renderComments();
    renderSnapshots([]);
    return;
  }

  els.sceneTitleInput.value = scene.title || "";
  els.sceneLocationInput.value = scene.location || "";
  els.sceneMoodInput.value = scene.mood || "";
  els.sceneContentInput.value = scene.content || "";

  const updatedLabel = scene.updatedAt?.toDate
    ? scene.updatedAt.toDate().toLocaleString()
    : "recently";

  els.editorInfo.textContent = `Last edited by ${scene.updatedByName || "Unknown"} · ${updatedLabel}`;
  renderPreview(scene.content || "");
}

function renderPreview(text) {
  const lines = String(text || "").split("\n");
  els.preview.innerHTML = lines.map((line, index) => {
    const cls = classifyLine(lines, index);
    return `<div class="preview-line ${cls}">${escapeHtml(line || " ")}</div>`;
  }).join("");
}

async function patchSelectedScene() {
  const scene = getSelectedScene();
  if (!scene || !state.roomId) return;

  const sceneRef = doc(db, "rooms", state.roomId, "scenes", scene.id);
  setSaving("Saving scene...");

  await updateDoc(sceneRef, {
    title: els.sceneTitleInput.value.trim() || "Untitled Scene",
    location: els.sceneLocationInput.value.trim(),
    mood: els.sceneMoodInput.value.trim(),
    content: els.sceneContentInput.value,
    updatedAt: serverTimestamp(),
    updatedByName: getDisplayName(),
    updatedByUid: state.user.uid
  });

  setSaving("Scene saved");
}

function debounceScenePatch() {
  debounce("scene-patch", patchSelectedScene, 350);
}

async function moveScene(sceneId, delta) {
  const currentIndex = state.scenes.findIndex((s) => s.id === sceneId);
  if (currentIndex < 0) return;

  const targetIndex = currentIndex + delta;
  if (targetIndex < 0 || targetIndex >= state.scenes.length) return;

  const reordered = [...state.scenes];
  const [moved] = reordered.splice(currentIndex, 1);
  reordered.splice(targetIndex, 0, moved);

  const batch = writeBatch(db);
  reordered.forEach((scene, idx) => {
    const ref = doc(db, "rooms", state.roomId, "scenes", scene.id);
    batch.update(ref, {
      order: idx + 1,
      updatedAt: serverTimestamp(),
      updatedByName: getDisplayName(),
      updatedByUid: state.user.uid
    });
  });

  setSaving("Reordering scenes...");
  await batch.commit();
  setSaving("Order updated");
}

async function deleteScene(sceneId) {
  const ok = confirm("Delete this scene?");
  if (!ok) return;

  await deleteDoc(doc(db, "rooms", state.roomId, "scenes", sceneId));
  if (state.selectedSceneId === sceneId) {
    state.selectedSceneId = null;
  }
}

async function addComment() {
  const scene = getSelectedScene();
  const text = els.commentInput.value.trim();

  if (!scene) {
    alert("Pick a scene first.");
    return;
  }
  if (!text) return;

  await addDoc(collection(db, "rooms", state.roomId, "scenes", scene.id, "comments"), {
    text,
    authorUid: state.user.uid,
    authorName: getDisplayName(),
    createdAt: serverTimestamp()
  });

  els.commentInput.value = "";
}

function renderComments() {
  els.commentList.innerHTML = "";

  if (!state.selectedSceneId) {
    els.commentList.innerHTML = `<div class="empty">Select a scene.</div>`;
    return;
  }

  if (!state.comments.length) {
    els.commentList.innerHTML = `<div class="empty">No comments yet.</div>`;
    return;
  }

  for (const comment of state.comments) {
    const node = document.createElement("div");
    node.className = "comment-item";

    const when = comment.createdAt?.toDate
      ? comment.createdAt.toDate().toLocaleString()
      : "just now";

    node.innerHTML = `
      <div class="row-between">
        <strong>${escapeHtml(comment.authorName || "Unknown")}</strong>
        <span class="meta">${escapeHtml(when)}</span>
      </div>
      <p>${escapeHtml(comment.text || "")}</p>
    `;

    els.commentList.appendChild(node);
  }
}

async function saveSnapshot() {
  const scene = getSelectedScene();
  if (!scene) {
    alert("Select a scene first.");
    return;
  }

  const name = prompt("Snapshot name:", `Draft ${new Date().toLocaleString()}`);
  if (!name || !name.trim()) return;

  await addDoc(collection(db, "rooms", state.roomId, "scenes", scene.id, "snapshots"), {
    name: name.trim(),
    content: els.sceneContentInput.value,
    authorUid: state.user.uid,
    authorName: getDisplayName(),
    createdAt: serverTimestamp()
  });
}

function renderSnapshots(snapshots) {
  els.snapshotList.innerHTML = "";

  if (!state.selectedSceneId) {
    els.snapshotList.innerHTML = `<div class="empty">Select a scene.</div>`;
    return;
  }

  if (!snapshots.length) {
    els.snapshotList.innerHTML = `<div class="empty">No snapshots yet.</div>`;
    return;
  }

  for (const snapshot of snapshots) {
    const node = document.createElement("div");
    node.className = "snapshot-item";

    const when = snapshot.createdAt?.toDate
      ? snapshot.createdAt.toDate().toLocaleString()
      : "just now";

    node.innerHTML = `
      <div class="row-between">
        <strong>${escapeHtml(snapshot.name || "Snapshot")}</strong>
        <span class="meta">${escapeHtml(when)}</span>
      </div>
      <p class="meta">${escapeHtml(snapshot.authorName || "Unknown")}</p>
      <div class="pills">
        <button class="btn small" data-restore="${snapshot.id}">Restore</button>
      </div>
    `;

    els.snapshotList.appendChild(node);
  }

  els.snapshotList.querySelectorAll("[data-restore]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const scene = getSelectedScene();
      if (!scene) return;

      const snapsRef = collection(db, "rooms", state.roomId, "scenes", scene.id, "snapshots");
      const snapDocs = await getDocs(snapsRef);
      const hit = snapDocs.docs.find((d) => d.id === btn.dataset.restore);
      if (!hit) return;

      const data = hit.data();
      els.sceneContentInput.value = data.content || "";
      renderPreview(data.content || "");
      await patchSelectedScene();
    });
  });
}

function renderPresence() {
  els.presenceList.innerHTML = "";

  if (!state.presence.length) {
    els.presenceList.innerHTML = `<div class="empty">Nobody online yet.</div>`;
    return;
  }

  for (const member of state.presence) {
    const node = document.createElement("div");
    node.className = "presence-item";

    const ts = member.updatedAt?.toDate
      ? member.updatedAt.toDate().toLocaleTimeString()
      : "";

    node.innerHTML = `
      <div class="row-between">
        <strong>${escapeHtml(member.name || "Unknown")}</strong>
        <span class="meta">${member.online ? "online" : "away"}</span>
      </div>
      <p class="meta">Seen ${escapeHtml(ts)}</p>
    `;
    els.presenceList.appendChild(node);
  }
}

function setSaving(text) {
  els.saveStatus.textContent = text;
}

function debounce(key, fn, wait) {
  const old = state.saveTimers.get(key);
  if (old) clearTimeout(old);

  const id = setTimeout(async () => {
    try {
      await fn();
    } catch (error) {
      console.error(error);
      setSaving(`Error: ${error.message}`);
    }
  }, wait);

  state.saveTimers.set(key, id);
}

function insertAtCursor(text) {
  const ta = els.sceneContentInput;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const value = ta.value;

  ta.value = value.slice(0, start) + text + value.slice(end);
  ta.selectionStart = ta.selectionEnd = start + text.length;
  ta.focus();
  renderPreview(ta.value);
  debounceScenePatch();
}

function applyFormat(type) {
  const ta = els.sceneContentInput;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const value = ta.value;

  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const lineEndIndex = value.indexOf("\n", end);
  const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
  const line = value.slice(lineStart, lineEnd);

  let replacement = line;

  switch (type) {
    case "character":
      replacement = (line.trim() || "CHARACTER").toUpperCase();
      break;
    case "parenthetical":
      replacement = line.trim().startsWith("(") ? line.trim() : `(${line.trim() || "beat"})`;
      break;
    case "transition":
      replacement = (line.trim() || "CUT TO:").toUpperCase();
      if (!replacement.endsWith(":")) replacement += ":";
      break;
    default:
      return;
  }

  ta.value = value.slice(0, lineStart) + replacement + value.slice(lineEnd);
  ta.selectionStart = lineStart;
  ta.selectionEnd = lineStart + replacement.length;
  ta.focus();

  renderPreview(ta.value);
  debounceScenePatch();
}

function classifyLine(lines, index) {
  const line = (lines[index] || "").trim();
  const prev = (lines[index - 1] || "").trim();

  if (!line) return "";
  if (/^(INT\.|EXT\.|INT\/EXT\.|EST\.)/i.test(line)) return "heading";
  if (/^\(.*\)$/.test(line)) return "parenthetical";
  if (/^(CUT TO:|FADE IN:|FADE OUT:|MATCH CUT TO:|SMASH CUT TO:|DISSOLVE TO:)$/i.test(line)) return "transition";
  if (line === line.toUpperCase() && /[A-Z]/.test(line) && line.length < 32 && !line.includes(".") && !line.endsWith(":")) {
    return "character";
  }
  if (
    (prev === prev.toUpperCase() && /[A-Z]/.test(prev) && prev.length < 32 && !prev.includes(".")) ||
    /^\(.*\)$/.test(prev)
  ) {
    return "dialogue";
  }
  return "";
}

function countWords(text) {
  const t = String(text || "").trim();
  return t ? t.split(/\s+/).length : 0;
}

function sanitizeRoomId(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

async function copyRoomId() {
  if (!state.roomId) {
    alert("No room joined yet.");
    return;
  }

  try {
    await navigator.clipboard.writeText(state.roomId);
    setSaving("Room ID copied");
  } catch {
    alert(`Copy this room ID: ${state.roomId}`);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}