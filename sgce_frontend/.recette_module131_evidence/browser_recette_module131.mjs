import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const evidenceDir = dirname(fileURLToPath(import.meta.url));
const profileDir = join(evidenceDir, `.chrome-profile-${Date.now()}`);
const downloadDir = join(evidenceDir, "downloads");
mkdirSync(profileDir, { recursive: true });
mkdirSync(downloadDir, { recursive: true });

const chromePath = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const debuggingPort = 9400 + Math.floor(Math.random() * 500);
const baseUrl = "http://127.0.0.1:3001";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const report = {
  startedAt: new Date().toISOString(),
  checks: {},
  consoleEvents: [],
  networkErrors: [],
  downloads: [],
  screenshots: [],
};

function record(name, status, detail) {
  report.checks[name] = { status, detail };
  console.log(`${name}: ${status} ${JSON.stringify(detail)}`);
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timeout);
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
        else pending.resolve(message.result || {});
        return;
      }
      const callbacks = this.listeners.get(message.method) || [];
      callbacks.forEach((callback) => callback(message.params || {}));
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 30000);
      this.pending.set(id, { resolve, reject, timeout });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, callback) {
    const callbacks = this.listeners.get(method) || [];
    callbacks.push(callback);
    this.listeners.set(method, callbacks);
  }
}

const chrome = spawn(chromePath, [
  "--headless=new",
  `--remote-debugging-port=${debuggingPort}`,
  "--remote-debugging-address=127.0.0.1",
  "--remote-allow-origins=*",
  `--user-data-dir=${profileDir}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-gpu",
  "--disable-dev-shm-usage",
  "--disable-extensions",
  "--disable-background-networking",
  "--no-proxy-server",
  "--window-size=1366,768",
  "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
chrome.stderr.on("data", (chunk) => {
  const text = chunk.toString().trim();
  if (text) console.error(`[chrome] ${text}`);
});

process.on("exit", () => {
  try { chrome.kill(); } catch { /* Process already exited. */ }
});

async function getDebugTarget() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${debuggingPort}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === "page");
      if (page?.webSocketDebuggerUrl) return page;
    } catch { /* Chrome is still starting. */ }
    await sleep(250);
  }
  throw new Error("Chrome DevTools endpoint did not become ready");
}

const target = await getDebugTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
const cdp = new CdpClient(ws);
let currentUrl = "about:blank";

await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Log.enable");
await cdp.send("Network.enable");
await cdp.send("Browser.setDownloadBehavior", {
  behavior: "allow",
  downloadPath: downloadDir,
  eventsEnabled: true,
});

cdp.on("Runtime.consoleAPICalled", (event) => {
  if (!["warning", "error"].includes(event.type)) return;
  const text = (event.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" ");
  report.consoleEvents.push({ type: event.type, text, url: currentUrl });
});
cdp.on("Runtime.exceptionThrown", (event) => {
  report.consoleEvents.push({
    type: "exception",
    text: event.exceptionDetails?.text || event.exceptionDetails?.exception?.description || "Runtime exception",
    url: currentUrl,
  });
});
cdp.on("Log.entryAdded", (event) => {
  if (!["warning", "error"].includes(event.entry?.level)) return;
  report.consoleEvents.push({ type: event.entry.level, text: event.entry.text, url: currentUrl });
});
cdp.on("Network.responseReceived", (event) => {
  report.networkResponses ??= [];
  report.networkResponses.push({
    status: event.response?.status,
    url: event.response?.url,
    mimeType: event.response?.mimeType,
    page: currentUrl,
  });
  if (event.response?.status >= 400) {
    report.networkErrors.push({
      status: event.response.status,
      url: event.response.url,
      page: currentUrl,
    });
  }
});
cdp.on("Page.downloadWillBegin", (event) => {
  report.downloads.push({ event: "begin", url: event.url, suggestedFilename: event.suggestedFilename });
});
cdp.on("Page.downloadCompleted", (event) => {
  report.downloads.push({ event: "complete", guid: event.guid, state: event.state });
});

async function evaluate(expression) {
  const response = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  }
  if (response.result?.subtype === "node") return true;
  return response.result?.value;
}

async function evaluateFn(fn, ...args) {
  return evaluate(`(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(",")})`);
}

async function waitFor(expression, timeout = 20000, ...args) {
  const source = typeof expression === "function"
    ? `(${expression.toString()})(${args.map((arg) => JSON.stringify(arg)).join(",")})`
    : /^(?:[.#]|\[)/.test(expression.trim())
      ? `Boolean(document.querySelector(${JSON.stringify(expression)}))`
      : expression;
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await evaluate(source)) return true;
    } catch { /* Navigation can invalidate the execution context. */ }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for: ${source}`);
}

async function navigate(path, reload = false) {
  const url = path.startsWith("http") ? path : `${baseUrl}${path}`;
  currentUrl = url;
  const targetPath = new URL(url).pathname;
  const canUseSpa = await evaluateFn(() => Boolean(document.getElementById("root")?.childElementCount));
  const currentPath = canUseSpa ? await evaluate("location.pathname") : "";
  if (!reload && canUseSpa && currentPath !== targetPath) {
    await evaluateFn((nextPath) => {
      window.history.pushState({}, "", nextPath);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, targetPath);
    report.navigations ??= [];
    report.navigations.push({ requestedUrl: url, mode: "spa" });
    await waitFor(`location.pathname === ${JSON.stringify(targetPath)}`);
    await sleep(900);
    return;
  }
  const navigation = await cdp.send("Page.navigate", { url });
  report.navigations ??= [];
  report.navigations.push({ requestedUrl: url, ...navigation });
  if (navigation.errorText) throw new Error(`Navigation failed for ${url}: ${navigation.errorText}`);
  try {
    await waitFor("document.readyState === 'complete' || document.readyState === 'interactive'", 30000);
  } catch (error) {
    report.navigationTimeoutState = await evaluateFn(() => ({
      href: location.href,
      readyState: document.readyState,
      title: document.title,
      bodyExcerpt: document.body?.innerText?.slice(0, 500) || "",
    })).catch((diagnosticError) => ({ diagnosticError: diagnosticError.message }));
    throw error;
  }
  await sleep(700);
}

async function setInputByLabel(labelText, value) {
  await evaluateFn((label, nextValue) => {
    const labels = [...document.querySelectorAll("label")];
    const target = labels.find((item) => item.textContent.trim().includes(label));
    const input = target?.control || (target?.htmlFor ? document.getElementById(target.htmlFor) : null);
    if (!input) throw new Error(`Input not found for label: ${label}`);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, nextValue);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, labelText, value);
}

async function clickButton(text) {
  const clicked = await evaluateFn((wanted) => {
    const button = [...document.querySelectorAll("button")].find((item) => item.textContent.trim().includes(wanted));
    if (!button) return false;
    button.click();
    return true;
  }, text);
  if (!clicked) throw new Error(`Button not found: ${text}`);
}

const keyCodes = {
  Tab: 9,
  Enter: 13,
  Escape: 27,
  ArrowDown: 40,
  Space: 32,
};

async function pressKey(key) {
  const code = key === "Space" ? "Space" : key;
  const virtualKeyCode = keyCodes[key];
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: key === "Space" ? " " : key,
    text: key === "Space" ? " " : "",
    code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
  });
  await sleep(80);
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: key === "Space" ? " " : key,
    code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
  });
  await sleep(250);
}

async function activeElement() {
  return evaluateFn(() => {
    const element = document.activeElement;
    return {
      tag: element?.tagName,
      role: element?.getAttribute("role"),
      ariaLabel: element?.getAttribute("aria-label"),
      id: element?.id,
      type: element?.getAttribute("type"),
      label: element?.closest(".MuiFormControl-root")
        ?.querySelector("label")?.textContent?.trim() || "",
      passwordField: element?.getAttribute("data-recette-password-field"),
      passwordToggle: element?.getAttribute("data-recette-password-toggle"),
      inDialog: Boolean(element?.closest('[role="dialog"]')),
    };
  });
}

async function switchLanguage(code) {
  const languages = {
    fr: "Français",
    en: "English",
    mg: "Malagasy",
  };
  const opened = await evaluateFn(() => {
    const names = ["Changer la langue", "Change language", "Hanova ny fiteny"];
    const button = [...document.querySelectorAll("button[aria-label]")].find((element) => names.includes(element.getAttribute("aria-label")));
    if (!button) return false;
    button.click();
    return true;
  });
  if (!opened) throw new Error("Language selector not found");
  await waitFor('[role="menu"]');
  await evaluateFn((label) => {
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((element) => element.textContent.includes(label));
    if (!item) throw new Error(`Language menu item not found: ${label}`);
    item.click();
  }, languages[code]);
  await waitFor(`document.documentElement.lang === '${code}'`);
  await sleep(350);
}

async function autocompleteInfo() {
  return evaluateFn(() => [...document.querySelectorAll("label")]
    .map((label) => ({ label: label.textContent.trim(), input: label.control }))
    .filter(({ label, input }) => input && /Organisme client|Client \(organisme/.test(label))
    .map(({ label, input }) => ({
      label,
      value: input.value || "",
      role: input.getAttribute("role"),
      ariaExpanded: input.getAttribute("aria-expanded"),
      ariaAutocomplete: input.getAttribute("aria-autocomplete"),
      ariaControls: input.getAttribute("aria-controls"),
      className: input.className,
    })));
}

async function openAutocomplete(index) {
  const target = await evaluateFn((position) => {
    const input = [...document.querySelectorAll("label")]
      .map((label) => label.control)
      .filter((control) => control && /Organisme client|Client \(organisme/.test(control.closest(".MuiFormControl-root")?.querySelector("label")?.textContent || ""))[position];
    if (!input) throw new Error(`Autocomplete ${position} not found`);
    input.scrollIntoView({ block: "center" });
    input.focus();
    const rect = input.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, inputId: input.id };
  }, index);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: target.x, y: target.y, button: "left", buttons: 1, clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x, y: target.y, button: "left", buttons: 0, clickCount: 1 });
  try {
    await waitFor("document.querySelectorAll('[data-option-index]').length > 0", 5000);
  } catch {
    await evaluateFn((inputId) => document.getElementById(inputId)?.focus(), target.inputId);
    await pressKey("ArrowDown");
    await waitFor("document.querySelectorAll('[data-option-index]').length > 0", 10000);
  }
  return target.inputId;
}

async function chooseAutocomplete(index) {
  await waitFor((position) => {
    const input = [...document.querySelectorAll("label")]
      .map((label) => label.control)
      .filter((control) => control && /Organisme client|Client \(organisme/.test(control.closest(".MuiFormControl-root")?.querySelector("label")?.textContent || ""))[position];
    return Boolean(input && !input.disabled);
  }, 15000, index);
  await openAutocomplete(index);
  const options = await evaluateFn(() => [...document.querySelectorAll('[data-option-index]')].map((option) => option.textContent.trim()));
  await pressKey("ArrowDown");
  await waitFor((position) => {
    const input = [...document.querySelectorAll("label")]
      .map((label) => label.control)
      .filter((control) => control && /Organisme client|Client \(organisme/.test(control.closest(".MuiFormControl-root")?.querySelector("label")?.textContent || ""))[position];
    const activeId = input?.getAttribute("aria-activedescendant");
    return Boolean(activeId && document.getElementById(activeId)?.matches('[data-option-index]'));
  }, 5000, index);
  const semantics = await evaluateFn((position) => {
    const input = [...document.querySelectorAll("label")]
      .map((label) => label.control)
      .filter((control) => control && /Organisme client|Client \(organisme/.test(control.closest(".MuiFormControl-root")?.querySelector("label")?.textContent || ""))[position];
    const activeId = input?.getAttribute("aria-activedescendant");
    return {
      role: input?.getAttribute("role"),
      ariaExpanded: input?.getAttribute("aria-expanded"),
      ariaAutocomplete: input?.getAttribute("aria-autocomplete"),
      ariaControls: input?.getAttribute("aria-controls"),
      ariaActiveDescendant: activeId,
      highlightedOption: activeId ? document.getElementById(activeId)?.textContent.trim() || "" : "",
      activeIsInput: document.activeElement === input,
      listboxCount: document.querySelectorAll('[role="listbox"]').length,
      optionRoleCount: document.querySelectorAll('[data-option-index][role="option"]').length,
      optionCount: document.querySelectorAll('[data-option-index]').length,
    };
  }, index);
  await pressKey("Enter");
  await waitFor((position) => {
    const input = [...document.querySelectorAll("label")]
      .map((label) => label.control)
      .filter((control) => control && /Organisme client|Client \(organisme/.test(control.closest(".MuiFormControl-root")?.querySelector("label")?.textContent || ""))[position];
    return Boolean(input?.value);
  }, 5000, index);
  const selected = await evaluateFn((position) => {
    const input = [...document.querySelectorAll("label")]
      .map((label) => label.control)
      .filter((control) => control && /Organisme client|Client \(organisme/.test(control.closest(".MuiFormControl-root")?.querySelector("label")?.textContent || ""))[position];
    return input?.value || "";
  }, index);
  return { options, semantics, selected };
}

async function submitOrderAndCapture() {
  const requestsBefore = await evaluateFn(() => performance.getEntriesByType("resource").filter((entry) => /\/api\/commandes\/$/.test(new URL(entry.name).pathname)).length);
  await evaluateFn(() => {
    const button = document.querySelector("form button[type='submit']");
    if (!button) throw new Error("Order submit button not found");
    button.click();
  });
  await waitFor((count) => performance.getEntriesByType("resource").filter((entry) => /\/api\/commandes\/$/.test(new URL(entry.name).pathname)).length > count, 30000, requestsBefore);
  await waitFor(() => {
    const button = document.querySelector("form button[type='submit']");
    return Boolean(button && !button.disabled);
  }, 30000);
  await sleep(200);
  return evaluateFn(() => ({
    alerts: [...document.querySelectorAll('[role="alert"]')].map((element) => element.textContent.trim()),
    invalidFields: [...document.querySelectorAll('[aria-invalid="true"]')].map((element) => ({
      label: element.closest(".MuiFormControl-root")?.querySelector("label")?.textContent?.trim() || "",
      describedBy: element.getAttribute("aria-describedby"),
    })),
    bodyExcerpt: document.body.innerText.slice(-1400),
  }));
}

async function prepareBlobCapture() {
  await evaluateFn(() => {
    window.__recetteBlobDownloads ??= [];
    if (URL.__recetteInstrumented) return;
    const originalCreateObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = originalCreateObjectURL(blob);
      window.__recetteBlobDownloads.push({ url, size: blob.size, type: blob.type, filename: "" });
      return url;
    };
    URL.__recetteInstrumented = true;
    const originalAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function patchedAnchorClick(...args) {
      if (this.download) {
        const matching = window.__recetteBlobDownloads.find((item) => item.url === this.href);
        if (matching) matching.filename = this.download;
      }
      return originalAnchorClick.apply(this, args);
    };
  });
}

async function exportAndCapture(format, inDialog = false) {
  const count = await evaluateFn(() => window.__recetteBlobDownloads.length);
  if (inDialog) {
    await evaluateFn((wanted) => {
      const button = [...document.querySelectorAll('[role="dialog"] button')].find((element) => element.textContent.trim().includes(wanted));
      if (!button) throw new Error(`Dialog export button not found: ${wanted}`);
      button.click();
    }, "Exporter");
  } else {
    await clickButton("Exporter");
  }
  await waitFor('[role="menu"]');
  await evaluateFn((wanted) => {
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((element) => element.textContent.includes(wanted));
    if (!item) throw new Error(`Export menu item not found: ${wanted}`);
    if (item.getAttribute("aria-disabled") === "true") throw new Error(`Export menu item is disabled: ${wanted}`);
    item.click();
  }, format);
  await waitFor((index) => window.__recetteBlobDownloads.length > index, 30000, count);
  await sleep(300);
  const blob = await evaluateFn((index) => window.__recetteBlobDownloads[index], count);
  if (!blob.filename) {
    const download = report.downloads.filter((event) => event.event === "begin" && event.url === blob.url).at(-1);
    blob.filename = download?.suggestedFilename || "";
  }
  return blob;
}

async function setViewport(width, height, mobile = false) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
    screenWidth: width,
    screenHeight: height,
  });
  await sleep(500);
}

async function waitForDashboardLoaded() {
  await waitFor(() => {
    const main = document.querySelector("main");
    const text = main?.innerText || "";
    return text.toLowerCase().includes("marge moyenne")
      && !text.toLowerCase().includes("chargement du tableau de bord")
      && (main?.querySelectorAll(".MuiCard-root").length || 0) >= 4;
  }, 60000);
  await sleep(250);
}

async function viewportEvidence(name) {
  const evidence = await evaluateFn(() => {
    const tables = [...document.querySelectorAll(".MuiTableContainer-root")].map((table) => ({
      clientWidth: table.clientWidth,
      scrollWidth: table.scrollWidth,
      internallyScrollable: table.scrollWidth > table.clientWidth + 1,
    }));
    const main = document.querySelector("main");
    const mainText = main?.innerText || "";
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      visibilityState: document.visibilityState,
      documentClientWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      bodyClientWidth: document.body.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      mainClientWidth: main?.clientWidth || 0,
      mainTextLength: mainText.length,
      sidebarWidth: document.querySelector(".MuiDrawer-paper")?.clientWidth || 0,
      dashboardLoaded: mainText.toLowerCase().includes("marge moyenne")
        && !mainText.toLowerCase().includes("chargement du tableau de bord")
        && (main?.querySelectorAll(".MuiCard-root").length || 0) >= 4,
      tables,
    };
  });
  const screenshot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const screenshotPath = join(evidenceDir, `${name}.png`);
  writeFileSync(screenshotPath, Buffer.from(screenshot.data, "base64"));
  report.screenshots.push({ name, path: screenshotPath, ...evidence });
  return evidence;
}

try {
  await navigate("/login");
  await waitFor('document.querySelectorAll("input").length >= 2', 60000);

  const loginTabBefore = await evaluateFn(() => {
    const labels = [...document.querySelectorAll("label")];
    const label = labels.find((item) => item.textContent.trim().includes("Identifiant"));
    const input = label?.control || document.getElementById(label?.htmlFor);
    input?.focus();
    return Boolean(input);
  });
  await pressKey("Tab");
  const loginTabAfter = await activeElement();
  record("login_keyboard_tab", loginTabBefore && loginTabAfter.tag === "INPUT" ? "PASS" : "FAIL", loginTabAfter);

  await setInputByLabel("Identifiant", "recette.admin");
  await setInputByLabel("Mot de passe", "Recette131!");
  await clickButton("Se connecter");
  await waitFor("Boolean(localStorage.getItem('sgcfc_access')) || location.pathname === '/'", 25000);
  await waitFor("location.pathname === '/'");
  record("authentication", "PASS", { path: await evaluate("location.pathname"), hasAccessToken: await evaluate("Boolean(localStorage.getItem('sgcfc_access'))") });

  await navigate("/");
  await waitForDashboardLoaded();
  const welcomeDismissed = await evaluateFn(() => {
    const dialog = [...document.querySelectorAll('[role="dialog"]')]
      .find((element) => element.innerText.includes("Bienvenue"));
    const button = [...(dialog?.querySelectorAll("button") || [])]
      .find((element) => element.textContent.trim() === "OK");
    if (!button) return false;
    button.click();
    return true;
  });
  if (welcomeDismissed) await waitFor(() => ![...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.innerText.includes("Bienvenue")));
  const dashboardEvidence = await evaluateFn(() => ({
    title: document.title,
    textLength: document.querySelector("main")?.innerText.length || 0,
    cardCount: document.querySelectorAll("main .MuiCard-root").length,
    hasAverageMargin: (document.querySelector("main")?.innerText || "").toLowerCase().includes("marge moyenne"),
  }));
  record("dashboard", dashboardEvidence.hasAverageMargin && dashboardEvidence.cardCount >= 4 ? "PASS" : "FAIL", dashboardEvidence);

  await navigate("/commandes/nouvelle");
  await waitFor("document.body.innerText.includes('Organisme client')");
  await waitFor(() => performance.getEntriesByType("resource").some((entry) => new URL(entry.name).pathname === "/api/organismes/"), 30000);
  const initialAutocomplete = await autocompleteInfo();
  report.initialAutocomplete = initialAutocomplete;
  const organization = await chooseAutocomplete(0);
  await waitFor(() => performance.getEntriesByType("resource").some((entry) => new URL(entry.name).pathname === "/api/clients/"), 30000);
  const client = await chooseAutocomplete(1);
  record("autocomplete", organization.semantics.role === "combobox" && organization.semantics.ariaAutocomplete === "list" && organization.semantics.listboxCount > 0 && organization.semantics.optionRoleCount === organization.semantics.optionCount && organization.options.length > 0 && client.options.length > 0 && Boolean(organization.selected) && Boolean(client.selected) ? "PASS" : "FAIL", { initialAutocomplete, organization, client });

  const rg19 = {};
  for (const code of ["fr", "en", "mg"]) {
    await switchLanguage(code);
    const capture = await submitOrderAndCapture();
    const text = `${capture.alerts.join(" ")} ${capture.bodyExcerpt}`.toLowerCase();
    const patterns = {
      fr: ["délai contractuel", "obligatoire", "étatique"],
      en: ["contractual deadline", "required", "government order"],
      mg: ["daty farany ara-datra", "tsy maintsy", "fanjakana"],
    }[code];
    const passed = patterns.every((pattern) => text.includes(pattern));
    rg19[code] = { passed, alerts: capture.alerts, invalidFields: capture.invalidFields, matched: patterns.filter((pattern) => text.includes(pattern)) };
    record(`rg19_${code}`, passed ? "PASS" : "FAIL", rg19[code]);
  }
  await switchLanguage("fr");

  await navigate("/");
  await navigate("/commandes/nouvelle");
  await waitFor("document.body.innerText.includes('Organisme client')");
  const cacheStarted = Date.now();
  await openAutocomplete(0);
  const cacheElapsed = Date.now() - cacheStarted;
  const cacheState = await evaluateFn(() => ({
    optionCount: document.querySelectorAll('[data-option-index]').length,
    spinnerCount: [...document.querySelectorAll("label")].map((label) => label.control).find((input) => input && /Organisme client|Client \(organisme/.test(input.closest(".MuiFormControl-root")?.querySelector("label")?.textContent || ""))?.closest(".MuiFormControl-root")?.querySelectorAll(".MuiCircularProgress-root").length || 0,
  }));
  record("autocomplete_cached", cacheState.optionCount > 0 && cacheState.spinnerCount === 0 ? "PASS" : "FAIL", { elapsedMs: cacheElapsed, ...cacheState });
  await pressKey("Escape");

  await navigate("/commandes");
  await waitFor("location.pathname === '/commandes' && document.querySelectorAll('thead th').length >= 8 && document.querySelectorAll('tbody tr').length > 0", 60000);
  await waitFor("Boolean(document.querySelector('th[aria-sort]'))", 10000);
  const orderListDates = await evaluateFn(() => {
    const headers = [...document.querySelectorAll("thead th")]
      .map((header) => header.textContent.trim());
    const values = [...document.querySelectorAll("tbody tr")]
      .flatMap((row) => {
        const cells = row.querySelectorAll("td");
        return [cells[4]?.textContent.trim(), cells[5]?.textContent.trim()].filter(Boolean);
      });
    return {
      headers: headers.slice(4, 6),
      values,
      rawIsoDates: values.filter((value) => /^\d{4}-\d{2}-\d{2}/.test(value)),
      localizedDates: values.filter((value) => /^\d{2}\/\d{2}\/\d{4}$/.test(value)),
    };
  });
  const orderListDatesPassed = orderListDates.headers[0]?.includes("Délai contractuel")
    && /Livraison souhaitée/i.test(orderListDates.headers[1] || "")
    && orderListDates.rawIsoDates.length === 0
    && orderListDates.localizedDates.length > 0;
  record("order_list_dates", orderListDatesPassed ? "PASS" : "FAIL", orderListDates);

  const sortStates = [await evaluateFn(() => document.querySelector("th[aria-sort]")?.getAttribute("aria-sort"))];
  await evaluateFn(() => {
    const header = document.querySelector("th[aria-sort]");
    (header?.querySelector('[role="button"]') || header?.querySelector("button") || header)?.click();
  });
  await sleep(350);
  sortStates.push(await evaluateFn(() => document.querySelector("th[aria-sort]")?.getAttribute("aria-sort")));
  await evaluateFn(() => {
    const header = document.querySelector("th[aria-sort]");
    (header?.querySelector('[role="button"]') || header?.querySelector("button") || header)?.click();
  });
  await sleep(350);
  sortStates.push(await evaluateFn(() => document.querySelector("th[aria-sort]")?.getAttribute("aria-sort")));
  record("sortable_aria", sortStates.every((state) => ["none", "ascending", "descending"].includes(state)) && sortStates[0] !== sortStates[2] ? "PASS" : "FAIL", { sortStates });

  await navigate("/");
  await navigate("/commandes");
  await waitFor("location.pathname === '/commandes' && document.querySelectorAll('thead th').length >= 8 && document.querySelectorAll('tbody tr').length > 0", 60000);
  await prepareBlobCapture();
  const exportResults = [];
  for (const format of ["PDF", "Excel"]) {
    const blob = await exportAndCapture(format);
    exportResults.push({ format, ...blob });
  }
  record("order_exports", exportResults.length === 2 && exportResults.every((item) => item.size > 0 && item.filename) ? "PASS" : "FAIL", { exports: exportResults, wordOnList: "disabled" });

  await evaluateFn(() => {
    const row = [...document.querySelectorAll("tbody tr")].find((element) => element.innerText.includes("Validée"));
    const button = row?.querySelector('button[aria-label="Voir la commande"]');
    if (!button) throw new Error("Validated order detail button not found");
    button.click();
  });
  await waitFor("document.querySelector('[role=dialog]') && document.querySelector('[role=dialog]').innerText.includes('Délai contractuel')", 30000);
  await waitFor(() => [...document.querySelectorAll('[role="dialog"] button')].some((button) => button.textContent.includes("Exporter") && !button.disabled), 30000);
  const dateEvidence = await evaluateFn(() => {
    const text = document.querySelector('[role="dialog"]')?.innerText || document.body.innerText;
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    const contractualIndex = lines.findIndex((line) => line.includes("Délai contractuel"));
    const requestedIndex = lines.findIndex((line) => /livraison souhaitée/i.test(line));
    return {
      contractual: lines.slice(Math.max(0, contractualIndex - 1), contractualIndex + 3),
      requested: lines.slice(Math.max(0, requestedIndex - 1), requestedIndex + 3),
      hasLocalizedDate: /\d{2}\/\d{2}\/\d{4}/.test(text),
      rawContractualDatePresent: contractualIndex >= 0 && /\d{4}-\d{2}-\d{2}/.test(lines.slice(contractualIndex, contractualIndex + 3).join(" ")),
    };
  });
  record("order_dates", dateEvidence.contractual.length > 0 && dateEvidence.requested.length > 0 && dateEvidence.hasLocalizedDate && !dateEvidence.rawContractualDatePresent ? "PASS" : "FAIL", dateEvidence);

  const wordBlob = await exportAndCapture("Word", true);
  record("order_word_export", wordBlob.size > 0 && /\.docx$/i.test(wordBlob.filename) ? "PASS" : "FAIL", wordBlob);

  await navigate("/utilisateurs");
  await waitFor("document.body.innerText.includes('Nouveau compte')");
  await clickButton("Nouveau compte");
  await waitFor('[role="dialog"]');
  const passwordToggles = await evaluateFn(() => [...document.querySelectorAll('[role="dialog"] button[aria-label]')].filter((button) => /mot de passe/i.test(button.getAttribute("aria-label"))).map((button) => ({
    ariaLabel: button.getAttribute("aria-label"),
    ariaPressed: button.getAttribute("aria-pressed"),
    tabIndex: button.tabIndex,
  })));
  await evaluateFn(() => {
    const button = [...document.querySelectorAll('[role="dialog"] button[aria-label]')].find((element) => /afficher le mot de passe/i.test(element.getAttribute("aria-label")));
    button?.focus();
  });
  await pressKey("Space");
  const passwordTypesAfterSpace = await evaluateFn(() => {
    const labels = [...document.querySelectorAll('[role="dialog"] label')];
    return labels.filter((label) => /mot de passe/i.test(label.textContent)).map((label) => ({
      label: label.textContent.trim(),
      type: label.control?.type,
    }));
  });
  const toggleAfterSpace = await evaluateFn(() => [...document.querySelectorAll('[role="dialog"] button[aria-label]')].filter((button) => /mot de passe/i.test(button.getAttribute("aria-label"))).map((button) => button.getAttribute("aria-pressed")));
  record("password_toggles", passwordToggles.length === 2 && passwordToggles.every((toggle) => toggle.ariaLabel && toggle.tabIndex === 0) && toggleAfterSpace.includes("true") && passwordTypesAfterSpace.some((field) => field.type === "text") ? "PASS" : "FAIL", { passwordToggles, toggleAfterSpace, passwordTypesAfterSpace });

  await evaluateFn(() => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) throw new Error("Account dialog not found");
    const labels = [...dialog.querySelectorAll("label")]
      .filter((label) => /mot de passe/i.test(label.textContent));
    const fields = labels.map((label) => label.control).filter(Boolean);
    const toggles = [...dialog.querySelectorAll("button[aria-label]")]
      .filter((button) => /mot de passe/i.test(button.getAttribute("aria-label")));
    if (fields.length !== 2 || toggles.length !== 2) {
      throw new Error(`Expected two password fields and toggles, got ${fields.length} and ${toggles.length}`);
    }
    fields.forEach((field, index) => field.setAttribute("data-recette-password-field", String(index)));
    toggles.forEach((toggle, index) => toggle.setAttribute("data-recette-password-toggle", String(index)));
    fields[0].focus();
  });

  const passwordKeyboardTrail = [await activeElement()];
  for (let step = 0; step < 8; step += 1) {
    await pressKey("Tab");
    passwordKeyboardTrail.push(await activeElement());
    const fieldsReached = new Set(passwordKeyboardTrail.map((item) => item.passwordField).filter(Boolean));
    const togglesReached = new Set(passwordKeyboardTrail.map((item) => item.passwordToggle).filter(Boolean));
    if (fieldsReached.size === 2 && togglesReached.size === 2) break;
  }
  await evaluateFn(() => {
    document.querySelectorAll("[data-recette-password-field], [data-recette-password-toggle]")
      .forEach((element) => {
        element.removeAttribute("data-recette-password-field");
        element.removeAttribute("data-recette-password-toggle");
      });
  });

  const passwordFieldsReached = new Set(passwordKeyboardTrail.map((item) => item.passwordField).filter(Boolean));
  const passwordTogglesReached = new Set(passwordKeyboardTrail.map((item) => item.passwordToggle).filter(Boolean));
  const passwordKeyboardPassed = passwordKeyboardTrail[0].passwordField === "0"
    && passwordFieldsReached.size === 2
    && passwordTogglesReached.size === 2
    && passwordKeyboardTrail.every((item) => item.inDialog);
  record("password_keyboard", passwordKeyboardPassed ? "PASS" : "FAIL", {
    trail: passwordKeyboardTrail,
    passwordFieldsReached: [...passwordFieldsReached],
    passwordTogglesReached: [...passwordTogglesReached],
  });
  await pressKey("Escape");

  const routes = ["/", "/commandes", "/stock", "/catalogue", "/dossiers", "/factures", "/utilisateurs"];
  for (const route of routes) {
    await navigate(route);
    await sleep(900);
  }

  await navigate("/");
  for (const [width, height, mobile] of [[1366, 768, false], [768, 1024, false], [390, 844, true]]) {
    await setViewport(width, height, mobile);
    await waitForDashboardLoaded();
    const evidence = await viewportEvidence(`dashboard-${width}x${height}`);
    const sidebarFits = width >= 600 || evidence.sidebarWidth <= 60;
    const mainUsable = evidence.mainClientWidth >= width - (width < 600 ? 100 : 220);
    record(`responsive_dashboard_${width}x${height}`, evidence.innerWidth === width && evidence.innerHeight === height && !evidence.horizontalOverflow && evidence.dashboardLoaded && sidebarFits && mainUsable ? "PASS" : "FAIL", evidence);
  }

  await setViewport(390, 844, true);
  await navigate("/commandes");
  await waitFor(".MuiTableContainer-root");
  const mobileOrders = await viewportEvidence("commandes-390x844");
  record("responsive_orders_390x844", mobileOrders.innerWidth === 390 && mobileOrders.innerHeight === 844 && !mobileOrders.horizontalOverflow && mobileOrders.sidebarWidth <= 60 && mobileOrders.mainClientWidth >= 290 && mobileOrders.tables.some((table) => table.internallyScrollable) ? "PASS" : "FAIL", mobileOrders);

  await setViewport(1366, 768, false);
  const relevantConsole = report.consoleEvents.filter((event) => /react|mui|unknown prop|does not recognize|unable to find the input|inputprops|alignitems|flexwrap|justifycontent|textalign/i.test(event.text));
  const expectedValidationErrors = report.networkErrors.filter((event) => event.status === 400 && /\/api\/commandes\/$/.test(new URL(event.url).pathname));
  const unexpectedNetworkErrors = report.networkErrors.filter((event) => !expectedValidationErrors.includes(event));
  record("console_warnings", relevantConsole.length === 0 && unexpectedNetworkErrors.length === 0 ? "PASS" : "FAIL", {
    expectedValidationErrors,
    unexpectedNetworkErrors,
    relevantConsole,
  });
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(evidenceDir, "browser_recette_module131_result.json"), JSON.stringify(report, null, 2));
  console.log(`RESULT=${join(evidenceDir, "browser_recette_module131_result.json")}`);
} catch (error) {
  report.fatalError = error.stack || error.message;
  report.fatalState = await evaluateFn(() => ({
    href: location.href,
    readyState: document.readyState,
    title: document.title,
    lang: document.documentElement.lang,
    bodyText: document.body?.innerText?.slice(0, 2000) || "",
    inputs: [...document.querySelectorAll("label")].map((label) => ({
      label: label.textContent.trim(),
      input: label.control ? {
        value: label.control.value,
        disabled: label.control.disabled,
        role: label.control.getAttribute("role"),
        ariaExpanded: label.control.getAttribute("aria-expanded"),
        ariaControls: label.control.getAttribute("aria-controls"),
        outerHTML: label.control.outerHTML,
      } : null,
    })).filter(({ input }) => input),
    headers: [...document.querySelectorAll("thead th")].map((header) => ({
      text: header.textContent.trim(),
      ariaSort: header.getAttribute("aria-sort"),
      outerHTML: header.outerHTML.slice(0, 1000),
    })),
    listboxes: [...document.querySelectorAll('[role="listbox"]')].map((listbox) => ({
      outerHTML: listbox.outerHTML.slice(0, 5000),
      optionCount: listbox.querySelectorAll('[role="option"]').length,
      dataOptionCount: listbox.querySelectorAll('[data-option-index]').length,
    })),
    html: document.documentElement.outerHTML.slice(0, 5000),
    resources: performance.getEntriesByType("resource").map((entry) => ({
      name: entry.name,
      duration: Math.round(entry.duration),
      transferSize: entry.transferSize,
    })),
  })).catch((diagnosticError) => ({ diagnosticError: diagnosticError.message }));
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(evidenceDir, "browser_recette_module131_result.json"), JSON.stringify(report, null, 2));
  console.error(error.stack || error.message);
  process.exitCode = 1;
} finally {
  try { await cdp.send("Browser.close"); } catch { /* Browser already closed. */ }
  try { ws.close(); } catch { /* Already closed. */ }
  try { chrome.kill(); } catch { /* Already exited. */ }
  process.exit(process.exitCode || 0);
}
