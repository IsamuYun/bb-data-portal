import { api, ApiError } from "../../lib/api";
import { defaultLabel, getSettings, getState, removeProfile, renameProfile, savePairing, setState, switchProfile, DEFAULT_STATE } from "../../lib/storage";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const msg = (text: string, cls: "ok" | "err" | "") => {
  const el = $("msg");
  el.hidden = false;
  el.className = `msg ${cls}`;
  el.textContent = text;
};
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

/** Switching server: the runner's status and counters belong to the old one. */
const resetRunner = async () => {
  const st = await getState();
  // A job already running finishes and reports to its own server; polling then moves to the new one.
  await setState({ serverStatus: null, lastError: null, stats: DEFAULT_STATE.stats, ...(st.currentJob ? {} : { phase: "idle" as const }) });
};
const kick = () => browser.runtime.sendMessage({ type: "bb:tick" }).catch(() => {});

async function refresh() {
  const s = await getSettings();
  const active = s.profiles.find((p) => p.id === s.activeId);
  $("status").textContent = active ? `当前环境：${active.label} · ${active.deviceName}（${active.serverUrl}）` : "尚未配对";
  if (!$<HTMLInputElement>("deviceName").value) $<HTMLInputElement>("deviceName").value = active?.deviceName || `Chrome · ${navigator.platform}`;

  const list = $("profiles");
  list.replaceChildren();
  if (s.profiles.length === 0) list.append(el("li", {}, "还没有配对，请在下方添加。"));
  for (const p of s.profiles) {
    const isActive = p.id === s.activeId;
    const use = el("button", { textContent: "设为当前", disabled: isActive });
    use.addEventListener("click", async () => {
      await switchProfile(p.id);
      await resetRunner();
      await kick();
      msg(`已切换到 ${p.label}`, "ok");
      await refresh();
    });
    const rename = el("button", { textContent: "改名", className: "secondary" });
    rename.addEventListener("click", async () => {
      const label = prompt("环境名称", p.label);
      if (label != null) await renameProfile(p.id, label), await refresh();
    });
    const del = el("button", { textContent: "删除", className: "secondary" });
    del.addEventListener("click", async () => {
      await removeProfile(p.id);
      if (isActive) await resetRunner(), await kick();
      msg(`已删除配对 ${p.label}。后台可在“设备”页吊销该设备。`, "");
      await refresh();
    });
    const info = el("div", { className: "info" }, el("strong", {}, p.label), ...(isActive ? [el("span", { className: "tag", textContent: "当前" })] : []), el("small", {}, `${p.serverUrl} · ${p.deviceName}`));
    list.append(el("li", { className: isActive ? "active" : "" }, info, use, rename, del));
  }
}

$("pair").addEventListener("click", async () => {
  const serverUrl = $<HTMLInputElement>("serverUrl").value.trim().replace(/\/+$/, "");
  const deviceName = $<HTMLInputElement>("deviceName").value.trim();
  const code = $<HTMLInputElement>("code").value.trim().toUpperCase();
  if (!/^https?:\/\//.test(serverUrl)) return msg("服务器地址需以 http:// 或 https:// 开头", "err");
  if (!deviceName || code.length < 4) return msg("请填写设备名称和配对码", "err");
  try {
    const r = await api.register(serverUrl, {
      pairingCode: code,
      name: deviceName,
      chromeVersion: navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1],
      extVersion: browser.runtime.getManifest().version,
    });
    const label = $<HTMLInputElement>("label").value.trim() || defaultLabel(serverUrl);
    await savePairing({ label, serverUrl, token: r.token, deviceId: r.deviceId, deviceName: r.name });
    await resetRunner();
    $<HTMLInputElement>("code").value = "";
    $<HTMLInputElement>("label").value = "";
    msg(`配对成功（${label}），已设为当前环境并开始领取任务。`, "ok");
    await kick();
    await refresh();
  } catch (e) {
    msg(`配对失败：${e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e)}`, "err");
  }
});

browser.storage.onChanged.addListener(() => void refresh());
void refresh();
