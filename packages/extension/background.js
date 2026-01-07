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
    case "tabs.get":
      return getTab(params);
    case "tabs.query":
      return queryTabs(params);
    case "tabs.create":
      return createTab(params);
    case "tabs.remove":
      return removeTabs(params);
    case "tabs.move":
      return moveTabs(params);
    case "tabs.update":
      return updateTab(params);
    case "tabs.ungroup":
      return ungroupTabs(params);
    case "tabs.group":
      return groupTabs(params);
    default:
      throw {
        code: ERROR_CODES.INVALID_PARAMS,
        message: `Unknown method: ${method}`
      };
  }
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

async function createTab(params) {
  if (!params?.createProperties) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "createProperties required" };
  }
  const tab = await chrome.tabs.create(params.createProperties);
  return tab;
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
  if (!params?.tabIds) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "tabIds required" };
  }
  if (!params?.moveProperties) {
    throw { code: ERROR_CODES.INVALID_PARAMS, message: "moveProperties required" };
  }
  const moved = await chrome.tabs.move(params.tabIds, params.moveProperties);
  return moved;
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
