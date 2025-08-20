const ws3 = require("ws3-fca");
const login = typeof ws3 === "function" ? ws3 : (ws3.default || ws3.login || ws3);
const fs = require("fs");
const path = require("path");

const uid = process.argv[2];
const userDir = path.join(__dirname, "users", uid);
const appStatePath = path.join(userDir, "appstate.json");
const adminPath = path.join(userDir, "admin.txt");
const logPath = path.join(userDir, "logs.txt");

function log(msg) {
  const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
  console.log(line);
  fs.appendFileSync(logPath, line + "\n");
}

let appState;
try {
  appState = JSON.parse(fs.readFileSync(appStatePath, "utf-8"));
} catch {
  log("❌ Invalid appstate.json");
  process.exit(1);
}

let BOSS_UID;
try {
  BOSS_UID = fs.readFileSync(adminPath, "utf-8").trim();
} catch {
  log("❌ Invalid admin.txt");
  process.exit(1);
}

let GROUP_THREAD_ID = null;
let LOCKED_GROUP_NAME = null;
let lockedNick = null;
let nickLockEnabled = false;
let nickRemoveEnabled = false;
let gcAutoRemoveEnabled = false;

login({ appState }, (err, api) => {
  if (err) return log("❌ Login failed: " + err);

  api.setOptions({ listenEvents: true, selfListen: true, updatePresence: true });

  log("🤖 BOT ONLINE — UID: " + uid);

  // Anti-sleep
  setInterval(() => {
    if (GROUP_THREAD_ID) {
      api.sendTypingIndicator(GROUP_THREAD_ID, true);
      setTimeout(() => api.sendTypingIndicator(GROUP_THREAD_ID, false), 1500);
      log("💤 Anti-Sleep Triggered");
    }
  }, 300000);

  // Auto-save appstate
  setInterval(() => {
    try {
      const newAppState = api.getAppState();
      fs.writeFileSync(appStatePath, JSON.stringify(newAppState, null, 2));
      log("💾 Appstate updated");
    } catch (e) {
      log("❌ Appstate save failed");
    }
  }, 600000);

  api.listenMqtt(async (err, event) => {
    if (err) return log("❌ Listen error: " + err);

    const senderID = event.senderID;
    const threadID = event.threadID;
    const body = (event.body || "").toLowerCase();

    if (event.type === "message") {
      log(`📩 ${senderID}: ${event.body}`);
    }

    // /gclock
    if (body.startsWith("/gclock") && senderID === BOSS_UID) {
      try {
        const newName = event.body.slice(7).trim();
        GROUP_THREAD_ID = threadID;
        LOCKED_GROUP_NAME = newName;
        gcAutoRemoveEnabled = false;
        await api.setTitle(newName, threadID);
        api.sendMessage(`🔒 Name locked: "${newName}"`, threadID);
      } catch {
        api.sendMessage("❌ Name lock failed", threadID);
      }
    }

    // /gcremove
    if (body === "/gcremove" && senderID === BOSS_UID) {
      try {
        await api.setTitle("", threadID);
        LOCKED_GROUP_NAME = null;
        GROUP_THREAD_ID = threadID;
        gcAutoRemoveEnabled = true;
        api.sendMessage("🧹 Name removed. Auto-remove ON", threadID);
      } catch {
        api.sendMessage("❌ Remove failed", threadID);
      }
    }

    // Revert GC name
    if (event.logMessageType === "log:thread-name") {
      const changed = event.logMessageData.name;
      if (LOCKED_GROUP_NAME && changed !== LOCKED_GROUP_NAME) {
        try {
          await api.setTitle(LOCKED_GROUP_NAME, threadID);
        } catch {}
      } else if (gcAutoRemoveEnabled) {
        try {
          await api.setTitle("", threadID);
        } catch {}
      }
    }

    // Nick lock
    if (body.startsWith("/nicklock on") && senderID === BOSS_UID) {
      lockedNick = event.body.slice(13).trim();
      nickLockEnabled = true;
      const info = await api.getThreadInfo(threadID);
      for (const u of info.userInfo) {
        await api.changeNickname(lockedNick, threadID, u.id);
      }
      api.sendMessage(`🔐 Nick locked: "${lockedNick}"`, threadID);
    }

    if (body === "/nicklock off" && senderID === BOSS_UID) {
      nickLockEnabled = false;
      lockedNick = null;
      api.sendMessage("🔓 Nick lock removed", threadID);
    }

    // Nick remove
    if (body === "/nickremoveall" && senderID === BOSS_UID) {
      nickRemoveEnabled = true;
      const info = await api.getThreadInfo(threadID);
      for (const u of info.userInfo) {
        await api.changeNickname("", threadID, u.id);
      }
      api.sendMessage("💥 Nicknames removed. Auto-remove ON", threadID);
    }

    if (body === "/nickremoveoff" && senderID === BOSS_UID) {
      nickRemoveEnabled = false;
      api.sendMessage("🛑 Nick auto remove OFF", threadID);
    }

    if (event.logMessageType === "log:user-nickname") {
      const changedUID = event.logMessageData.participant_id;
      const newNick = event.logMessageData.nickname;
      if (nickLockEnabled && newNick !== lockedNick) {
        await api.changeNickname(lockedNick, threadID, changedUID);
      }
      if (nickRemoveEnabled && newNick !== "") {
        await api.changeNickname("", threadID, changedUID);
      }
    }

    // Status
    if (body === "/status" && senderID === BOSS_UID) {
      const msg = `
BOT STATUS:
• GC Lock: ${LOCKED_GROUP_NAME || "OFF"}
• GC AutoRemove: ${gcAutoRemoveEnabled ? "ON" : "OFF"}
• Nick Lock: ${nickLockEnabled ? `ON (${lockedNick})` : "OFF"}
• Nick AutoRemove: ${nickRemoveEnabled ? "ON" : "OFF"}
`;
      api.sendMessage(msg.trim(), threadID);
    }
  });
});
