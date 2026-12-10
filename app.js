const $ = id => document.getElementById(id);
const views = ["loginView", "consentView", "storyView", "adminView"];
function show(id) { views.forEach(v => $(v).classList.toggle("hidden", v !== id)); }
let currentUser = null;
let consent = false;
let stageIndex = 0;

const stages = [
  { label: "01 / INTRO", title: "Если ты это видишь, значит, пару дней работы были не зря.", text: "Здесь позже появится твоё личное вступление.", button: "Открыть дальше" },
  { label: "02 / MESSAGE", title: "Ну привет. Как ты? Что ты?", text: "Основной текст добавим позже.", button: "Далее" },
  { label: "03 / REPLY", title: "Если захочешь — можешь ответить.", text: "Поле для ответа появится здесь.", button: "Далее" },
  { label: "04 / REACTION", title: "Можно оставить реакцию.", text: "❤️  🔥  😔", button: "Далее" },
  { label: "05 / MEMORIES", title: "Наши моменты.", text: "Здесь будет галерея фотографий и видео.", button: "Завершить" }
];

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Произошла ошибка.");
  return data;
}
async function logEvent(type, detail = "") {
  if (!consent) return;
  try { await api("/api/event", { method: "POST", body: JSON.stringify({ type, detail }) }); }
  catch (e) { console.warn(e.message); }
}
function renderStage() {
  const s = stages[stageIndex];
  $("stage").innerHTML = `<p class="eyebrow">${s.label}</p><h1></h1><p class="muted"></p>`;
  $("stage").querySelector("h1").textContent = s.title;
  $("stage").querySelector(".muted").textContent = s.text;
  $("nextButton").textContent = s.button + (stageIndex < stages.length - 1 ? "  →" : "");
  $("progressBar").style.width = `${((stageIndex + 1) / stages.length) * 100}%`;
}
async function startStory() {
  show("storyView");
  stageIndex = 0;
  renderStage();
  await logEvent("page_view", "Открыта первая страница истории");
}
$("nextButton").addEventListener("click", async () => {
  await logEvent("button_click", `Нажата кнопка: ${stages[stageIndex].button}; раздел ${stageIndex + 1}`);
  if (stageIndex < stages.length - 1) {
    stageIndex++;
    renderStage();
    await logEvent("page_view", `Открыт раздел ${stageIndex + 1}`);
  } else {
    $("stage").querySelector("h1").textContent = "Спасибо, что дочитала.";
    $("stage").querySelector(".muted").textContent = "На этом пока всё.";
    $("nextButton").disabled = true;
  }
});
$("acceptConsent").addEventListener("click", async () => {
  try {
    await api("/api/consent", { method: "POST", body: JSON.stringify({ accepted: true }) });
    consent = true;
    if (currentUser.role === "admin") await loadAdmin();
    else await startStory();
  } catch (e) { $("consentMessage").textContent = e.message; }
});
$("declineConsent").addEventListener("click", () => {
  $("consentMessage").textContent = "Без согласия журнал действий не ведётся. Ты можешь закрыть страницу.";
});
$("logoutButton").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST", body: "{}" });
  location.reload();
});
async function loadAdmin() {
  show("adminView");
  const { events } = await api("/api/admin/events");
  $("eventCount").textContent = events.length;
  $("replyCount").textContent = events.filter(e => e.type === "reply_submitted").length;
  const labels = {
    consent_given: "Согласие на журналирование",
    page_view: "Просмотр раздела",
    button_click: "Нажатие кнопки",
    reaction: "Реакция",
    reply_submitted: "Отправлен ответ"
  };
  $("eventList").innerHTML = "";
  if (!events.length) $("eventList").innerHTML = '<p class="muted">Пока событий нет.</p>';
  events.forEach(e => {
    const item = document.createElement("div");
    item.className = "event";
    const title = document.createElement("strong");
    title.textContent = labels[e.type] || e.type;
    const detail = document.createElement("small");
    detail.textContent = `${e.actor || "—"} · ${new Date(e.at).toLocaleString("ru-RU")} · ${e.detail || ""}`;
    item.append(title, detail);
    $("eventList").append(item);
  });
}
async function boot() {
  try {
    const config = await api("/api/config");
    if (config.configured) {
      const script = document.createElement("script");
      script.async = true;
      script.src = "https://telegram.org/js/telegram-widget.js?22";
      script.setAttribute("data-telegram-login", config.botUsername);
      script.setAttribute("data-size", "large");
      script.setAttribute("data-userpic", "true");
      script.setAttribute("data-request-access", "write");
      script.setAttribute("data-onauth", "onTelegramAuth(user)");
      $("telegramLogin").appendChild(script);
    } else {
      $("telegramLogin").innerHTML = '<p class="muted small">Сначала настрой BOT_TOKEN и BOT_USERNAME в переменных окружения.</p>';
    }
    const me = await api("/api/me");
    if (me.user) {
      currentUser = me.user;
      consent = me.consent;
      if (!consent) show("consentView");
      else if (currentUser.role === "admin") await loadAdmin();
      else await startStory();
    }
  } catch (e) { $("loginMessage").textContent = e.message; }
}
window.onTelegramAuth = async user => {
  try {
    const result = await api("/api/auth/telegram", { method: "POST", body: JSON.stringify(user) });
    currentUser = result.user;
    show("consentView");
  } catch (e) { $("loginMessage").textContent = e.message; }
};
boot();