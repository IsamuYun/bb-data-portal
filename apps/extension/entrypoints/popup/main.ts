import { DEFAULT_STATE, getSettings, getState, setPaused, setState, switchProfile, type RunnerState } from "../../lib/storage";

const $ = (id: string) => document.getElementById(id)!;
const LABEL: Record<RunnerState["phase"], string> = { unpaired: "未配对", idle: "空闲", polling: "轮询中", running: "执行中", paused: "已暂停", error: "出错" };
const kick = () => browser.runtime.sendMessage({ type: "bb:tick" }).catch(() => {});

async function render() {
  const [s, st] = await Promise.all([getSettings(), getState()]);
  const phase = !s.token ? "unpaired" : s.paused ? "paused" : st.phase;
  $("phase").textContent = LABEL[phase] + (st.serverStatus === "paused" ? "（服务端暂停）" : st.serverStatus === "revoked" ? "（已吊销）" : "");
  $("phase").className = `pill ${phase}`;

  // Environment switcher: shown once there is more than one saved pairing.
  const env = $("env") as HTMLSelectElement;
  env.hidden = s.profiles.length < 2;
  env.replaceChildren(...s.profiles.map((p) => new Option(`${p.label} · ${new URL(p.serverUrl).host}`, p.id, false, p.id === s.activeId)));

  $("server").textContent = s.serverUrl || "—";
  $("device").textContent = s.deviceName || "—";
  $("job").textContent = st.currentJob?.url ?? "—";
  $("job").title = st.currentJob?.url ?? "";
  $("stats").textContent = `完成 ${st.stats.done} · 失败 ${st.stats.failed} · 需登录 ${st.stats.authRequired}`;
  $("poll").textContent = st.lastPollAt ? new Date(st.lastPollAt).toLocaleTimeString() : "—";
  $("err").hidden = !st.lastError;
  $("err").textContent = st.lastError ?? "";
  $("toggle").textContent = s.paused ? "继续" : "暂停";
  ($("toggle") as HTMLButtonElement).disabled = !s.token;
}

$("env").addEventListener("change", async (e) => {
  const id = (e.target as HTMLSelectElement).value;
  if (!(await switchProfile(id))) return;
  // A job already running finishes and reports to its own server; polling then moves to the new one.
  const st = await getState();
  await setState({ serverStatus: null, lastError: null, stats: DEFAULT_STATE.stats, ...(st.currentJob ? {} : { phase: "idle" as const }) });
  await kick();
});
$("toggle").addEventListener("click", async () => {
  const s = await getSettings();
  await setPaused(!s.paused);
  if (s.paused) await kick();
  await render();
});
$("tick").addEventListener("click", async () => {
  await kick();
  setTimeout(render, 500);
});
$("options").addEventListener("click", () => browser.runtime.openOptionsPage());
browser.storage.onChanged.addListener(() => void render());
void render();
