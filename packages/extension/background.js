const ERROR_CODES = {
  INVALID_PARAMS: "INVALID_PARAMS",
  NOT_FOUND: "NOT_FOUND",
  CHROME_ERROR: "CHROME_ERROR",
  RATE_LIMITED: "RATE_LIMITED",
  INTERNAL: "INTERNAL",
  DAEMON_UNAVAILABLE: "DAEMON_UNAVAILABLE"
};

let port = null;
let isConnecting = false;
let reconnectDelayMs = 1000;
const MAX_RECONNECT_DELAY_MS = 8000;
const HEARTBEAT_MS = 3000;
const HEARTBEAT_TIMEOUT_MS = 8000;
const pending = new Map();
const LOG_PREFIX = "[TabMan]";
let reconnectTimer = null;
let lastActivityMs = Date.now();
let pingFailures = 0;

connect();
setInterval(() => {
  if (!port && !isConnecting) {
    console.log(`${LOG_PREFIX} heartbeat: no port, reconnecting`);
    connect();
    return;
  }
  if (port && pending.size === 0 && Date.now() - lastActivityMs > HEARTBEAT_MS) {
    console.log(`${LOG_PREFIX} heartbeat: sending ping`);
    sendPing();
  }
}, HEARTBEAT_MS);

function connect() {
  if (port || isConnecting) {
    console.log(`${LOG_PREFIX} connect() skipped (already connected/connecting)`);
    return;
  }
  console.log(`${LOG_PREFIX} connect()`);
  isConnecting = true;
  try {
    port = chrome.runtime.connectNative("com.tabman.host");
    console.log(`${LOG_PREFIX} connectNative established`);
  } catch (error) {
    console.error(`${LOG_PREFIX} connectNative failed`, error);
    isConnecting = false;
    scheduleReconnect();
    return;
  }

  reconnectDelayMs = 1000;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  port.onMessage.addListener(handleMessage);
  port.onDisconnect.addListener(() => {
    const error = chrome.runtime.lastError;
    if (error) {
      console.warn("[TabMan] native host disconnected", error.message);
    } else {
      console.warn("[TabMan] native host disconnected");
    }
    port = null;
    isConnecting = false;
    scheduleReconnect();
  });
  isConnecting = false;
}


const requestQueue = [];
let processingQueue = false;

async function handleMessage(message) {
  if (!message || typeof message !== "object") {
    return;
  }
  lastActivityMs = Date.now();
  console.log(`${LOG_PREFIX} message`, message);
  if (typeof message.ok === "boolean" && message.id) {
    handleResponse(message);
    return;
  }
  const { id, method, params } = message;
  if (!id || !method) {
    return;
  }

  requestQueue.push({ id, method, params: params || {} });
  if (!processingQueue) {
    void drainQueue();
  }
}

async function drainQueue() {
  processingQueue = true;
  while (requestQueue.length > 0) {
    const { id, method, params } = requestQueue.shift();
    try {
      const result = await dispatch(method, params);
      port.postMessage({ id, ok: true, result });
    } catch (error) {
      const responseError = normalizeError(error);
      console.error(`${LOG_PREFIX} dispatch error`, responseError);
      port.postMessage({ id, ok: false, error: responseError });
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  processingQueue = false;
}

function handleResponse(message) {
  const entry = pending.get(message.id);
  if (!entry) {
    console.warn(`${LOG_PREFIX} response without pending`, message);
    return;
  }
  clearTimeout(entry.timeout);
  pending.delete(message.id);
  pingFailures = 0;
  console.log(`${LOG_PREFIX} response ok`, message.id);
}

function sendPing() {
  if (!port) {
    return;
  }
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const timeout = setTimeout(() => {
    pending.delete(id);
    console.warn(`${LOG_PREFIX} ping timeout`, id);
    pingFailures += 1;
    if (pingFailures >= 3) {
      forceReconnect();
    }
  }, HEARTBEAT_TIMEOUT_MS);
  pending.set(id, { timeout });
  try {
    console.log(`${LOG_PREFIX} ping send`, id);
    port.postMessage({ id, method: "host.ping", params: {} });
  } catch {
    clearTimeout(timeout);
    pending.delete(id);
    console.warn(`${LOG_PREFIX} ping send failed`);
    pingFailures += 1;
    if (pingFailures >= 3) {
      forceReconnect();
    }
  }
}

function forceReconnect() {
  console.warn(`${LOG_PREFIX} forcing reconnect`);
  if (port) {
    try {
      port.disconnect();
    } catch {
      // ignore
    }
  }
  port = null;
  if (!isConnecting) {
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (reconnectTimer) {
    return;
  }
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, reconnectDelayMs);
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, MAX_RECONNECT_DELAY_MS);
}

function normalizeError(error) {
  if (error && typeof error === "object" && "code" in error) {
    return {
      code: error.code,
      message: error.message || "Error",
      details: error.details
    };
  }
  const message = error?.message || String(error);
  if (message.includes("No tab with id") || message.includes("No group")) {
    return {
      code: ERROR_CODES.NOT_FOUND,
      message
    };
  }
  return {
    code: ERROR_CODES.INTERNAL,
    message
  };
}

async function dispatch(method, params) {
  switch (method) {
    case "tabs.list":
      return listTabs(params);
    case "tabs.get":
      return getTab(params);
    case "tabs.query":
      return queryTabs(params);
    case "windows.list":
      return listWindows();
    case "groups.list":
      return listGroups(params);
    case "tabs.activate":
      return activateTab(params);
    case "tabs.open":
      return openTab(params);
    case "tabs.create":
      return createTab(params);
    case "tabs.close":
      return closeTabs(params);
    case "tabs.remove":
      return removeTabs(params);
    case "tabs.move":
      return moveTabs(params);
    case "tabs.update":
      return updateTab(params);
    case "tabs.pin":
      return pinTabs(params);
    case "tabs.group":
      return groupTabs(params);
    case "tabs.ungroup":
      return ungroupTabs(params);
    case "tabs.group.ensure":
      return ensureGroup(params);
    case "tabs.group.move":
      return moveGroup(params);
    case "groups.update":
      return updateGroup(params);
    case "groups.delete":
      return deleteGroup(params);
    default:
      throw {
        code: ERROR_CODES.INVALID_PARAMS,
        message: `Unknown method: ${method}`
      };
  }
}

async function listTabs(params) {
  const query = {};
  if (params?.windowId !== undefined) {
    query.windowId = params.windowId;
  }
  const tabs = await chrome.tabs.query(query);
  return tabs.map(snapshotTab);
}

async function queryTabs(params) {
  const tabs = await chrome.tabs.query(params || {});
  return tabs;
}

async function getTab(params) {
  if (!params?.tabId) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabId required" };
  }
  const tab = await chrome.tabs.get(params.tabId);
  return tab;
}

async function listWindows() {
  const windows = await chrome.windows.getAll();
  return windows.map((win) => ({
    windowId: win.id,
    focused: Boolean(win.focused),
    state: win.state,
    type: win.type
  }));
}

async function listGroups(params) {
  const query = {};
  if (params?.windowId !== undefined) {
    query.windowId = params.windowId;
  }
  const groups = await chrome.tabGroups.query(query);
  return groups.map((group) => ({
    groupId: group.id,
    windowId: group.windowId,
    title: group.title,
    color: group.color,
    collapsed: group.collapsed
  }));
}

async function activateTab(params) {
  if (!params?.tabId) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabId required" };
  }
  const tab = await chrome.tabs.get(params.tabId);
  await chrome.tabs.update(params.tabId, { active: true });
  if (tab.windowId !== undefined) {
    await chrome.windows.update(tab.windowId, { focused: true });
  }
  return { ok: true };
}

async function openTab(params) {
  if (!params?.url) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "url required" };
  }
  const tab = await chrome.tabs.create({
    url: params.url,
    windowId: params.windowId,
    active: params.active !== false
  });
  return snapshotTab(tab);
}

async function createTab(params) {
  if (!params?.createProperties) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "createProperties required" };
  }
  const tab = await chrome.tabs.create(params.createProperties);
  return tab;
}

async function closeTabs(params) {
  if (!params?.tabIds || params.tabIds.length === 0) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  await chrome.tabs.remove(params.tabIds);
  return { ok: true };
}

async function removeTabs(params) {
  if (!params?.tabIds) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  const tabIds = Array.isArray(params.tabIds) ? params.tabIds : [params.tabIds];
  await chrome.tabs.remove(tabIds);
  return { ok: true };
}

async function moveTabs(params) {
  if (!params?.tabIds || params.tabIds.length === 0) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  const moveParams =
    params.moveProperties ?? {
      index: params.index ?? -1
    };
  if (params.windowId !== undefined) {
    moveParams.windowId = params.windowId;
  }
  const moved = await chrome.tabs.move(params.tabIds, moveParams);
  return Array.isArray(moved) ? moved.map(snapshotTab) : snapshotTab(moved);
}

async function updateTab(params) {
  if (!params?.tabId) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabId required" };
  }
  if (!params?.updateProperties) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "updateProperties required" };
  }
  const tab = await chrome.tabs.update(params.tabId, params.updateProperties);
  return tab;
}

async function pinTabs(params) {
  if (!params?.tabIds || params.tabIds.length === 0) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  const results = [];
  for (const tabId of params.tabIds) {
    const tab = await chrome.tabs.update(tabId, { pinned: Boolean(params.pinned) });
    results.push(snapshotTab(tab));
  }
  return results;
}

async function ungroupTabs(params) {
  if (!params?.tabIds || params.tabIds.length === 0) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  await chrome.tabs.ungroup(params.tabIds);
  return { ok: true };
}

async function groupTabs(params) {
  if (!params?.tabIds) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  const tabIds = Array.isArray(params.tabIds) ? params.tabIds : [params.tabIds];
  const groupId = await chrome.tabs.group({
    tabIds,
    groupId: params.groupId,
    createProperties: params.createProperties
  });
  return { groupId };
}

async function ensureGroup(params) {
  if (!params?.tabIds || params.tabIds.length === 0) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  if (!params?.title) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "title required" };
  }

  let windowId = params.windowId;
  if (windowId === undefined) {
    const tab = await chrome.tabs.get(params.tabIds[0]);
    windowId = tab.windowId;
  }

  const groups = await chrome.tabGroups.query({ windowId });
  const existing = groups.find((group) => group.title === params.title);
  let groupId;

  if (existing) {
    groupId = existing.id;
    await chrome.tabs.group({ tabIds: params.tabIds, groupId });
  } else {
    groupId = await chrome.tabs.group({
      tabIds: params.tabIds,
      createProperties: windowId !== undefined ? { windowId } : undefined
    });
  }

  await chrome.tabGroups.update(groupId, {
    title: params.title,
    color: params.color
  });

  return { groupId };
}

async function moveGroup(params) {
  if (!params?.tabIds || params.tabIds.length === 0) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  if (typeof params.groupId !== "number") {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "groupId required" };
  }

  if (params.groupId === -1) {
    await chrome.tabs.ungroup(params.tabIds);
    return { ok: true };
  }

  const groupId = await chrome.tabs.group({
    tabIds: params.tabIds,
    groupId: params.groupId
  });

  return { groupId };
}

async function updateGroup(params) {
  if (typeof params?.groupId !== "number") {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "groupId required" };
  }
  const updated = await chrome.tabGroups.update(params.groupId, {
    title: params.title,
    color: params.color,
    collapsed: params.collapsed
  });
  return {
    groupId: updated.id,
    windowId: updated.windowId,
    title: updated.title,
    color: updated.color,
    collapsed: updated.collapsed
  };
}

async function deleteGroup(params) {
  if (typeof params?.groupId !== "number") {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "groupId required" };
  }
  const tabs = await chrome.tabs.query({ groupId: params.groupId });
  if (tabs.length > 0) {
    const tabIds = tabs.map((tab) => tab.id).filter((id) => id !== undefined);
    if (tabIds.length > 0) {
      await chrome.tabs.ungroup(tabIds);
    }
  }
  return { ok: true };
}

function snapshotTab(tab) {
  return {
    tabId: tab.id,
    windowId: tab.windowId,
    groupId: tab.groupId === -1 ? undefined : tab.groupId,
    url: tab.url,
    title: tab.title,
    favIconUrl: tab.favIconUrl,
    active: Boolean(tab.active),
    pinned: Boolean(tab.pinned),
    audible: tab.audible,
    discarded: tab.discarded,
    index: tab.index
  };
}
