/* ==========================================================================
   Noxis IPTV — привязка телевизора и управление плейлистами.
   Используется на главной странице и на code.html.
   ========================================================================== */

(function () {
  "use strict";

  var BASE = "https://noxis-backup-default-rtdb.europe-west1.firebasedatabase.app";
  var TTL = 10 * 60 * 1000;
  var ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  var MAX = 10;
  var NAME_MAX = 60;
  var STORE = "noxis-devices";
  var LAST = "noxis-last-device";

  function normalizeCode(raw) {
    var s = String(raw || "").trim().toUpperCase();
    if (s.length !== 6) return null;
    for (var i = 0; i < s.length; i++) {
      if (ALPHABET.indexOf(s[i]) < 0) return null;
    }
    return s;
  }

  function cleanCode(raw) {
    return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  }

  function validId(raw) {
    var s = String(raw || "");
    if (s.length !== 16) return false;
    for (var i = 0; i < s.length; i++) {
      if (ALPHABET.indexOf(s[i]) < 0) return false;
    }
    return true;
  }

  // Ключ устройства: те же 16 символов, что и ID. Разрешаем вводить с дефисами и пробелами.
  function cleanKey(raw) {
    return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function groupKey(id) {
    var s = String(id || "");
    if (!validId(s)) return s;
    return s.replace(/(.{4})(?=.)/g, "$1-");
  }

  function hostOf(url) {
    var s = String(url || "");
    try { return new URL(s).host || s; } catch (e) {
      return s.replace(/^https?:\/\//i, "").split("/")[0] || s;
    }
  }

  function validUrl(raw) {
    var s = String(raw || "").trim();
    if (s.length < 8 || s.length > 2048) return false;
    if (/\s/.test(s)) return false;
    var low = s.toLowerCase();
    var rest = "";
    if (low.indexOf("https://") === 0) rest = s.substring(8);
    else if (low.indexOf("http://") === 0) rest = s.substring(7);
    else return false;
    return rest.length > 0 && rest.charAt(0) !== "/";
  }

  function cleanName(value) {
    return String(value || "")
      .replace(/[\t\n\r]+/g, " ")
      .trim()
      .slice(0, NAME_MAX);
  }

  // Формат приложения: «название\tссылка\tepg» на каждой строке.
  function encodePayload(items) {
    return items.map(function (item) {
      return cleanName(item.name) + "\t" + String(item.url || "").trim() + "\t" + cleanName(item.epg);
    }).join("\n");
  }

  function decodePayload(text) {
    return String(text || "").split("\n").map(function (line) {
      var parts = line.replace(/\r+$/, "").split("\t");
      var url = String(parts[1] || "").trim();
      if (!url) return null;
      return {
        name: cleanName(parts[0]),
        url: url,
        epg: cleanName(parts[2] || "")
      };
    }).filter(function (item) { return item !== null; }).slice(0, MAX);
  }

  function pairUrl(code) {
    return BASE + "/pair/" + encodeURIComponent(code) + ".json";
  }

  function transferUrl(code) {
    return BASE + "/transfer/" + encodeURIComponent(code) + ".json";
  }

  function deviceUrl(id) {
    return BASE + "/devices/" + encodeURIComponent(id) + ".json";
  }

  function b64utf8(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function utf8b64(str) {
    var bin = atob(str);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function loadDevices() {
    try {
      var value = JSON.parse(localStorage.getItem(STORE) || "{}");
      return value && typeof value === "object" ? value : {};
    } catch (e) {
      return {};
    }
  }

  function saveDevices(devices) {
    try { localStorage.setItem(STORE, JSON.stringify(devices)); } catch (e) { /* приватный режим */ }
  }

  function rememberDevice(id) {
    try {
      if (id) localStorage.setItem(LAST, id);
      else localStorage.removeItem(LAST);
    } catch (e) { /* приватный режим */ }
  }

  function lastDevice() {
    try { return localStorage.getItem(LAST) || ""; } catch (e) { return ""; }
  }

  function formatDate(ts) {
    var value = Number(ts);
    if (!value) return "";
    try {
      return new Date(value).toLocaleString("ru-RU", {
        day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
      });
    } catch (e) {
      return new Date(value).toLocaleString();
    }
  }

  /* ----------------------------- Компонент ------------------------------- */

  function mount(root) {
    if (!root || root.getAttribute("data-noxis-ready") === "1") return;
    root.setAttribute("data-noxis-ready", "1");
    root.classList.add("link-card");

    var state = {
      devices: loadDevices(),
      device: "",
      name: "",
      rev: 0,
      items: [],
      legacy: false,
      legacyCode: "",
      pendingCode: "",
      pendingId: "",
      busy: false
    };

    // Код из QR-ссылки (?c=XXXXXX) используем один раз.
    var urlCode = "";
    try {
      var params = new URLSearchParams(window.location.search);
      urlCode = normalizeCode(params.get("c")) || "";
      if (urlCode) {
        var cleanUrl = window.location.pathname + window.location.hash;
        if (history.replaceState) history.replaceState(null, "", cleanUrl);
      }
    } catch (e) { /* старый браузер */ }

    var els = {
      status: null,
      rows: null,
      sync: null,
      input: null
    };

    function setStatus(text, kind) {
      if (!els.status) return;
      els.status.textContent = text || "";
      els.status.className = "link-status" + (kind ? " " + kind : "");
    }

    function setBusy(busy) {
      state.busy = !!busy;
      var nodes = root.querySelectorAll("[data-busy-disable]");
      for (var i = 0; i < nodes.length; i++) nodes[i].disabled = !!busy;
    }

    function renderHead(title, subtitle, linked) {
      var head = document.createElement("div");
      head.className = "link-card__head";

      var copy = document.createElement("div");
      copy.className = "link-card__headcopy";

      var kicker = document.createElement("p");
      kicker.className = "link-card__kicker";
      kicker.textContent = "Noxis Cloud";

      var heading = document.createElement("h2");
      heading.className = "link-card__title";
      heading.textContent = title;

      copy.appendChild(kicker);
      copy.appendChild(heading);

      var pill = document.createElement("span");
      pill.className = "link-pill" + (linked ? " is-online" : "");
      var dot = document.createElement("span");
      dot.className = "link-pill__dot";
      pill.appendChild(dot);
      pill.appendChild(document.createTextNode(linked ? "Подключено" : "Не привязан"));

      head.appendChild(copy);
      head.appendChild(pill);

      if (subtitle) {
        var sub = document.createElement("p");
        sub.className = "link-card__sub";
        sub.textContent = subtitle;
        head.appendChild(sub);
      }

      return head;
    }

    /* --------------------------- Экран: код ----------------------------- */

    function renderConnect(message, kind) {
      root.innerHTML = "";

      root.appendChild(renderHead(
        "Связь с телевизором",
        "Введите код с экрана телевизора — и управляйте плейлистами прямо из браузера.",
        false
      ));

      var body = document.createElement("div");
      body.className = "link-card__body";

      var form = document.createElement("form");
      form.className = "link-form";
      form.setAttribute("novalidate", "");

      var input = document.createElement("input");
      input.className = "link-code";
      input.type = "text";
      input.inputMode = "text";
      input.autocomplete = "off";
      input.autocapitalize = "characters";
      input.spellcheck = false;
      input.maxLength = 6;
      input.placeholder = "— — — — — —";
      input.setAttribute("aria-label", "Код с телевизора");
      input.setAttribute("data-busy-disable", "");

      var submit = document.createElement("button");
      submit.className = "btn btn-accent btn-large link-submit";
      submit.type = "submit";
      submit.textContent = "Привязать";
      submit.setAttribute("data-busy-disable", "");

      form.appendChild(input);
      form.appendChild(submit);

      input.addEventListener("input", function () {
        input.value = cleanCode(input.value);
      });

      form.addEventListener("submit", function (event) {
        event.preventDefault();
        check(input.value);
      });

      body.appendChild(form);

      // Вход по постоянному ключу — для второго браузера, без нового кода с телевизора.
      var keyForm = document.createElement("form");
      keyForm.className = "link-form link-form--key";
      keyForm.setAttribute("novalidate", "");

      var keyLabel = document.createElement("p");
      keyLabel.className = "link-saved__title";
      keyLabel.textContent = "Уже привязан? Войти по ключу";

      var keyInput = document.createElement("input");
      keyInput.className = "link-code link-code--key";
      keyInput.type = "text";
      keyInput.inputMode = "text";
      keyInput.autocomplete = "off";
      keyInput.autocapitalize = "characters";
      keyInput.spellcheck = false;
      keyInput.maxLength = 19;
      keyInput.placeholder = "ABCD-EFGH-JKMN-PQRS";
      keyInput.setAttribute("aria-label", "Ключ устройства");
      keyInput.setAttribute("data-busy-disable", "");

      var keySubmit = document.createElement("button");
      keySubmit.className = "btn btn-ghost btn-large link-submit";
      keySubmit.type = "submit";
      keySubmit.textContent = "Войти";
      keySubmit.setAttribute("data-busy-disable", "");

      keyForm.appendChild(keyLabel);
      keyForm.appendChild(keyInput);
      keyForm.appendChild(keySubmit);

      keyInput.addEventListener("input", function () {
        keyInput.value = cleanKey(keyInput.value).slice(0, 16);
      });
      keyForm.addEventListener("submit", function (event) {
        event.preventDefault();
        enterKey(keyInput.value);
      });

      body.appendChild(keyForm);

      var status = document.createElement("p");
      status.className = "link-status";
      status.setAttribute("role", "status");
      if (message) {
        status.textContent = message;
        status.className = "link-status " + (kind || "");
      }
      body.appendChild(status);
      els.status = status;

      body.appendChild(helpLine());

      var ids = Object.keys(state.devices);
      if (ids.length) {
        var saved = document.createElement("div");
        saved.className = "link-saved";

        var title = document.createElement("p");
        title.className = "link-saved__title";
        title.textContent = "Сохранённые телевизоры";
        saved.appendChild(title);

        var list = document.createElement("div");
        list.className = "link-saved__list";

        ids.forEach(function (id) {
          var info = state.devices[id] || {};
          var row = document.createElement("div");
          row.className = "link-saved__row";

          var deviceIcon = document.createElement("span");
          deviceIcon.className = "link-saved__icon";
          deviceIcon.innerHTML = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"13\" rx=\"3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"/><path d=\"M9 21h6M12 17v4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\"/></svg>";

          var name = document.createElement("span");
          name.className = "link-saved__name";
          name.textContent = info.name || "Телевизор";

          var open = document.createElement("button");
          open.type = "button";
          open.className = "btn btn-small btn-ghost";
          open.textContent = "Открыть";
          open.addEventListener("click", function () { openDevice(id); });

          var forget = document.createElement("button");
          forget.type = "button";
          forget.className = "link-saved__forget";
          forget.setAttribute("aria-label", "Отвязать " + (info.name || "телевизор"));
          forget.innerHTML = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M6 6l12 12M18 6 6 18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"/></svg>";
          forget.addEventListener("click", function () { unlink(id); });

          row.appendChild(deviceIcon);
          row.appendChild(name);
          row.appendChild(open);
          row.appendChild(forget);
          list.appendChild(row);
        });

        saved.appendChild(list);
        body.appendChild(saved);
      }

      var foot = document.createElement("p");
      foot.className = "link-card__foot";
      foot.innerHTML = "Код показывается в приложении: <b>Настройки → Источник → Добавить по коду</b>. Он действует 10 минут.";
      body.appendChild(foot);

      root.appendChild(body);

      els.rows = null;

      var fromUrl = urlCode;
      urlCode = "";
      if (fromUrl) {
        input.value = fromUrl;
        check(fromUrl);
        return;
      }

      setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 60);
    }

    function helpLine() {
      var wrap = document.createElement("p");
      wrap.className = "link-card__hint";
      wrap.innerHTML = "Код — 6 символов без <b>0, O, 1, I, L</b>. После привязки код не нужен: браузер запомнит телевизор.";
      return wrap;
    }

    /* -------------------------- Экран: пульт ---------------------------- */

    function deviceTitle() {
      return state.name || "Ваш телевизор";
    }

    function copyKey(id, btn) {
      var text = groupKey(id);
      var done = function () {
        if (!btn) return;
        var old = btn.textContent;
        btn.textContent = "Скопировано";
        setTimeout(function () { if (btn) btn.textContent = old; }, 1600);
      };
      var fallback = function () {
        var area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        try { document.execCommand("copy"); done(); } catch (e) { /* без буфера */ }
        document.body.removeChild(area);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(fallback);
      } else {
        fallback();
      }
    }

    function renderEditor(title, subtitle) {
      root.innerHTML = "";

      root.appendChild(renderHead(title, subtitle, !state.legacy));

      var body = document.createElement("div");
      body.className = "link-card__body";

      var bar = document.createElement("div");
      bar.className = "link-device";

      var avatar = document.createElement("span");
      avatar.className = "link-device__icon";
      avatar.innerHTML = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"13\" rx=\"3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"/><path d=\"M9 21h6M12 17v4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\"/></svg>";

      var meta = document.createElement("div");
      meta.className = "link-device__meta";

      var name = document.createElement("strong");
      name.textContent = state.name || "Телевизор";

      var id = document.createElement("span");
      id.className = "link-device__id";
      id.textContent = state.legacy ? "Одноразовый код" : "ID " + state.device;

      meta.appendChild(name);
      meta.appendChild(id);

      var switchBtn = document.createElement("button");
      switchBtn.type = "button";
      switchBtn.className = "btn btn-small btn-ghost";
      switchBtn.textContent = "Сменить";
      switchBtn.addEventListener("click", function () { renderConnect("Выберите сохранённый телевизор или введите новый код.", ""); });

      bar.appendChild(avatar);
      bar.appendChild(meta);
      bar.appendChild(switchBtn);
      body.appendChild(bar);

      if (!state.legacy && state.device) {
        var keyBox = document.createElement("div");
        keyBox.className = "link-key";

        var keyText = document.createElement("div");
        keyText.className = "link-key__text";

        var keyLabel = document.createElement("span");
        keyLabel.className = "link-key__label";
        keyLabel.textContent = "Ключ устройства";

        var keyValue = document.createElement("code");
        keyValue.className = "link-key__value";
        keyValue.textContent = groupKey(state.device);

        keyText.appendChild(keyLabel);
        keyText.appendChild(keyValue);

        var copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "btn btn-small btn-ghost";
        copyBtn.textContent = "Копировать";
        copyBtn.addEventListener("click", function () { copyKey(state.device, copyBtn); });

        keyBox.appendChild(keyText);
        keyBox.appendChild(copyBtn);
        body.appendChild(keyBox);

        var keyWarn = document.createElement("p");
        keyWarn.className = "link-card__hint";
        keyWarn.textContent = "По этому ключу можно войти с любого браузера. Никому его не показывайте: он даёт доступ к плейлистам.";
        body.appendChild(keyWarn);
      }

      if (state.legacy) {
        var legacyNote = document.createElement("p");
        legacyNote.className = "link-alert";
        legacyNote.textContent = "Телевизор работает на старой версии приложения. Ссылки уйдут один раз — обновите приложение, чтобы привязать телевизор навсегда.";
        body.appendChild(legacyNote);
      }

      var rows = document.createElement("div");
      rows.className = "link-rows";
      body.appendChild(rows);
      els.rows = rows;

      if (state.items.length) {
        state.items.slice(0, MAX).forEach(function (item) {
          addRow(item.name || "", item.url || "", item.epg || "");
        });
      }
      if (!rows.children.length) addRow("", "", "");

      var addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn btn-ghost link-add";
      addBtn.innerHTML = "<span aria-hidden=\"true\">＋</span> Добавить плейлист";
      addBtn.setAttribute("data-busy-disable", "");
      addBtn.addEventListener("click", function () {
        var input = addRow("", "", "");
        if (input) input.focus();
      });
      body.appendChild(addBtn);

      var sendBtn = document.createElement("button");
      sendBtn.type = "button";
      sendBtn.className = "btn btn-accent btn-large link-send";
      sendBtn.setAttribute("data-busy-disable", "");
      sendBtn.textContent = "Сохранить и отправить на ТВ";
      sendBtn.addEventListener("click", send);
      body.appendChild(sendBtn);

      var status = document.createElement("p");
      status.className = "link-status";
      status.setAttribute("role", "status");
      body.appendChild(status);
      els.status = status;

      var sync = document.createElement("p");
      sync.className = "link-card__foot link-sync";
      body.appendChild(sync);
      els.sync = sync;

      var hint = document.createElement("p");
      hint.className = "link-card__hint";
      hint.innerHTML = "Ссылка должна начинаться с <b>http://</b> или <b>https://</b>. Изменения приходят на телевизор за несколько секунд. Локальные файлы с телевизора здесь не редактируются.";
      body.appendChild(hint);

      if (!state.legacy) {
        var unlinkBtn = document.createElement("button");
        unlinkBtn.type = "button";
        unlinkBtn.className = "link-unlink";
        unlinkBtn.textContent = "Отвязать это устройство";
        unlinkBtn.addEventListener("click", function () { unlink(state.device); });
        body.appendChild(unlinkBtn);
      }

      root.appendChild(body);
      if (state.busy) setBusy(true);
    }

    /* ------------------------------ Строки ------------------------------ */

    function addRow(name, url, epg) {
      if (!els.rows || els.rows.children.length >= MAX) return null;

      var row = document.createElement("div");
      row.className = "link-row";

      var nameInput = document.createElement("input");
      nameInput.className = "link-field link-field--name";
      nameInput.type = "text";
      nameInput.placeholder = "Название (необязательно)";
      nameInput.value = name || "";
      nameInput.autocomplete = "off";

      var urlInput = document.createElement("input");
      urlInput.className = "link-field link-field--url";
      urlInput.type = "url";
      urlInput.placeholder = "https://example.com/playlist.m3u";
      urlInput.value = url || "";
      urlInput.autocomplete = "off";
      urlInput.spellcheck = false;
      urlInput.setAttribute("aria-label", "Ссылка на плейлист");

      var epgInput = document.createElement("input");
      epgInput.className = "link-field link-field--epg";
      epgInput.type = "url";
      epgInput.placeholder = "EPG (необязательно)";
      epgInput.value = epg || "";
      epgInput.autocomplete = "off";
      epgInput.spellcheck = false;
      epgInput.setAttribute("aria-label", "Ссылка на программу передач");

      var del = document.createElement("button");
      del.className = "link-row__del";
      del.type = "button";
      del.setAttribute("aria-label", "Удалить плейлист");
      del.innerHTML = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>";
      del.addEventListener("click", function () {
        row.remove();
        if (!els.rows.children.length) addRow("", "", "");
      });

      row.appendChild(nameInput);
      row.appendChild(urlInput);
      row.appendChild(epgInput);
      row.appendChild(del);
      els.rows.appendChild(row);
      return urlInput;
    }

    function collect() {
      if (!els.rows) return [];
      var items = [];
      var rows = els.rows.querySelectorAll(".link-row");

      for (var i = 0; i < rows.length; i++) {
        var name = rows[i].querySelector(".link-field--name").value.trim();
        var url = rows[i].querySelector(".link-field--url").value.trim();
        var epg = rows[i].querySelector(".link-field--epg").value.trim();
        if (!url) continue;
        if (!validUrl(url)) return null;
        if (epg && !validUrl(epg)) return null;
        items.push({
          name: name.replace(/[\t\r\n]+/g, " ").trim(),
          url: url,
          epg: epg
        });
      }
      return items;
    }

    /* ---------------------------- Привязка ------------------------------ */

    function check(raw) {
      if (state.busy) return;
      var code = normalizeCode(raw);
      if (!code) {
        setStatus("Код — 6 символов: буквы и цифры (без 0, O, 1, I, L).", "err");
        return;
      }

      setStatus("Проверяю код…", "");
      setBusy(true);

      fetch(pairUrl(code), { cache: "no-store" })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (data) {
          if (!data) {
            // Телевизор со старой версией приложения — одноразовый код.
            checkLegacy(code);
            return;
          }

          if (data.ts && Date.now() - Number(data.ts) > TTL) {
            setBusy(false);
            setStatus("Код истёк. Откройте новый код на телевизоре.", "err");
            return;
          }

          // Код уже принял браузер (например, старая версия сайта) — открываем устройство.
          if (validId(data.device)) {
            setBusy(false);
            var devices = loadDevices();
            if (!devices[data.device]) {
              devices[data.device] = { name: data.name || "Телевизор" };
              saveDevices(devices);
              state.devices = devices;
            }
            state.name = devices[data.device].name || data.name || "Телевизор";
            openDevice(data.device);
            return;
          }

          // Новый телевизор сообщает свой постоянный ID — сначала показываем, что на нём установлено.
          if (validId(data.tv)) {
            previewDevice(code, data.tv);
            return;
          }

          bindDevice(code);
        })
        .catch(function () {
          setBusy(false);
          setStatus("Нет связи с сервером. Проверьте интернет и попробуйте снова.", "err");
        });
    }

    function bindDevice(code) {
      var id = "";
      for (var i = 0; i < 16; i++) {
        id += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
      }

      fetch(pairUrl(code) + "?print=silent", {
        method: "PUT",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        cache: "no-store",
        body: JSON.stringify({ ts: { ".sv": "timestamp" }, device: id })
      })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return fetch(deviceUrl(id), { cache: "no-store" });
        })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (data) {
          var devices = loadDevices();
          devices[id] = { name: (data && data.name) || "Телевизор" };
          saveDevices(devices);
          state.devices = devices;
          state.name = devices[id].name;
          setBusy(false);
          openDevice(id);
        })
        .catch(function () {
          setBusy(false);
          setStatus("Не удалось привязать телевизор. Проверьте интернет и попробуйте снова.", "err");
        });
    }

    function checkLegacy(code) {
      fetch(transferUrl(code), { cache: "no-store" })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (data) {
          setBusy(false);

          if (!data) {
            setStatus("Код не найден или уже истёк. Откройте новый код на телевизоре.", "err");
            return;
          }
          if (data.data) {
            setStatus("Этот код уже использован. Откройте новый на телевизоре.", "err");
            return;
          }
          if (data.ts && Date.now() - Number(data.ts) > TTL) {
            setStatus("Код истёк. Откройте новый на телевизоре.", "err");
            return;
          }

          state.device = "";
          state.legacy = true;
          state.legacyCode = code;
          state.name = "Телевизор";
          state.items = [];
          state.rev = 0;
          renderEditor("Связь с телевизором", "Одноразовый код принят. Отправьте ссылки — они появятся на телевизоре.");
          setStatus("Код принят. Можно отправлять плейлисты.", "ok");
        })
        .catch(function () {
          setBusy(false);
          setStatus("Нет связи с сервером. Проверьте интернет и попробуйте снова.", "err");
        });
    }

    /* --------------------------- Экран: превью --------------------------- */

    /** Новый телевизор: читаем его имя и уже установленные плейлисты и показываем до привязки. */
    function previewDevice(code, tv) {
      fetch(deviceUrl(tv), { cache: "no-store" })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (data) {
          var dev = parseDevice(data) || { rev: 0, name: "", updated: 0, items: [] };
          state.pendingCode = code;
          state.pendingId = tv;
          state.name = dev.name || "Телевизор";
          setBusy(false);
          renderPreview(dev);
        })
        .catch(function () {
          setBusy(false);
          setStatus("Нет связи с сервером. Проверьте интернет и попробуйте снова.", "err");
        });
    }

    function renderPreview(dev) {
      root.innerHTML = "";

      root.appendChild(renderHead(
        state.name || "Найден телевизор",
        "Проверьте, что это ваш телевизор, и привяжите его к этому браузеру.",
        false
      ));

      var body = document.createElement("div");
      body.className = "link-card__body";

      var bar = document.createElement("div");
      bar.className = "link-device";

      var avatar = document.createElement("span");
      avatar.className = "link-device__icon";
      avatar.innerHTML = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"13\" rx=\"3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"/><path d=\"M9 21h6M12 17v4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\"/></svg>";

      var meta = document.createElement("div");
      meta.className = "link-device__meta";
      var name = document.createElement("strong");
      name.textContent = state.name || "Телевизор";
      var id = document.createElement("span");
      id.className = "link-device__id";
      id.textContent = "Ключ " + groupKey(state.pendingId);
      meta.appendChild(name);
      meta.appendChild(id);
      bar.appendChild(avatar);
      bar.appendChild(meta);
      body.appendChild(bar);

      var count = document.createElement("p");
      count.className = "link-preview__count";
      count.textContent = dev.items.length
        ? "На телевизоре уже установлено плейлистов: " + dev.items.length + "."
        : "На телевизоре пока нет плейлистов — добавите их после привязки.";
      body.appendChild(count);

      if (dev.items.length) {
        var list = document.createElement("div");
        list.className = "link-preview__list";
        dev.items.forEach(function (item) {
          var row = document.createElement("div");
          row.className = "link-preview__row";
          var title = document.createElement("span");
          title.className = "link-preview__name";
          title.textContent = item.name || hostOf(item.url);
          var host = document.createElement("span");
          host.className = "link-preview__host";
          host.textContent = hostOf(item.url);
          row.appendChild(title);
          row.appendChild(host);
          list.appendChild(row);
        });
        body.appendChild(list);
      }

      var ok = document.createElement("button");
      ok.type = "button";
      ok.className = "btn btn-accent btn-large link-send";
      ok.textContent = "Привязать этот телевизор";
      ok.setAttribute("data-busy-disable", "");
      ok.addEventListener("click", confirmPair);
      body.appendChild(ok);

      var other = document.createElement("button");
      other.type = "button";
      other.className = "btn btn-ghost link-add";
      other.textContent = "Ввести другой код";
      other.addEventListener("click", function () {
        state.pendingCode = "";
        state.pendingId = "";
        renderConnect("", "");
      });
      body.appendChild(other);

      var status = document.createElement("p");
      status.className = "link-status";
      status.setAttribute("role", "status");
      body.appendChild(status);
      els.status = status;

      var hint = document.createElement("p");
      hint.className = "link-card__foot";
      hint.textContent = "После привязки список плейлистов будет синхронизироваться в обе стороны.";
      body.appendChild(hint);

      root.appendChild(body);
    }

    function confirmPair() {
      if (state.busy) return;
      var code = state.pendingCode;
      var tv = state.pendingId;
      if (!code || !validId(tv)) {
        renderConnect("Введите код ещё раз.", "");
        return;
      }

      setBusy(true);
      setStatus("Привязываю…", "");

      // PATCH не стирает поля tv/name в коде, а только сообщает телевизору, что браузер готов.
      fetch(pairUrl(code) + "?print=silent", {
        method: "PATCH",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        cache: "no-store",
        body: JSON.stringify({ ts: { ".sv": "timestamp" }, device: tv })
      })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return fetch(deviceUrl(tv), { cache: "no-store" });
        })
        .then(function (response) {
          return response.ok ? response.json() : null;
        })
        .then(function (data) {
          var dev = parseDevice(data) || { rev: 0, name: state.name, items: [] };
          var devices = loadDevices();
          devices[tv] = { name: dev.name || state.name || "Телевизор", rev: dev.rev };
          saveDevices(devices);
          state.devices = devices;
          state.rev = dev.rev;
          state.items = dev.items;
          state.name = devices[tv].name;
          state.pendingCode = "";
          state.pendingId = "";
          setBusy(false);
          openDevice(tv);
        })
        .catch(function () {
          setBusy(false);
          setStatus("Не удалось привязать телевизор. Проверьте интернет и попробуйте снова.", "err");
        });
    }

    /* ---------------------------- Вход по ключу -------------------------- */

    function enterKey(raw) {
      if (state.busy) return;
      var key = cleanKey(raw);
      if (!validId(key)) {
        setStatus("Ключ — 16 символов: буквы и цифры (можно с дефисами).", "err");
        return;
      }

      setBusy(true);
      setStatus("Проверяю ключ…", "");

      fetch(deviceUrl(key), { cache: "no-store" })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (data) {
          setBusy(false);
          if (!data) {
            setStatus("Ключ не найден. Проверьте его на телевизоре или привяжите по коду.", "err");
            return;
          }
          var dev = parseDevice(data);
          if (!dev) {
            setStatus("Не удалось прочитать плейлисты с телевизора.", "err");
            return;
          }
          var devices = loadDevices();
          devices[key] = { name: dev.name || "Телевизор", rev: dev.rev };
          saveDevices(devices);
          state.devices = devices;
          state.name = devices[key].name;
          openDevice(key);
        })
        .catch(function () {
          setBusy(false);
          setStatus("Нет связи с сервером. Проверьте интернет и попробуйте снова.", "err");
        });
    }


    function openDevice(id) {
      if (!validId(id)) return;

      var info = state.devices[id] || {};
      state.device = id;
      state.legacy = false;
      state.legacyCode = "";
      state.name = info.name || "Телевизор";
      state.rev = Number(info.rev) || 0;
      state.items = [];
      rememberDevice(id);

      renderEditor(deviceTitle(), "Плейлисты хранятся на телевизоре. Правьте список — изменения придут сами.");
      setStatus("Загружаю плейлисты…", "");
      loadDevice(id);
    }

    function loadDevice(id) {
      fetch(deviceUrl(id), { cache: "no-store" })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (data) {
          var dev = parseDevice(data);
          if (!dev) {
            setStatus("Не удалось прочитать список плейлистов.", "err");
            return;
          }

          state.rev = Math.max(state.rev, dev.rev);
          state.name = dev.name || state.name;
          state.items = dev.items;

          var devices = loadDevices();
          devices[id] = { name: state.name, rev: state.rev };
          saveDevices(devices);
          state.devices = devices;

          if (state.device === id) {
            renderEditor(deviceTitle(), "Плейлисты хранятся на телевизоре. Правьте список — изменения придут сами.");
            setStatus(dev.items.length ? "Готово. Можно менять список." : "На телевизоре пока нет плейлистов — добавьте первый.", dev.items.length ? "" : "ok");
            if (els.sync) {
              els.sync.textContent = dev.updated ? "Телевизор обновлялся: " + formatDate(dev.updated) : "";
            }
          }
        })
        .catch(function () {
          if (state.device === id) setStatus("Нет связи с сервером. Проверьте интернет.", "err");
        });
    }

    function parseDevice(data) {
      if (!data) {
        return { rev: 0, name: "", updated: 0, items: [] };
      }
      var items = [];
      if (data.data) {
        try {
          items = decodePayload(utf8b64(data.data));
        } catch (e) {
          return null;
        }
      }
      return {
        rev: Number(data.rev) || 0,
        name: data.name || "",
        updated: Number(data.updated) || 0,
        items: items
      };
    }

    /* ---------------------------- Отправка ------------------------------ */

    function send() {
      if (state.busy) return;

      var items = collect();
      if (items === null) {
        setStatus("Ссылка должна начинаться с http:// или https:// и быть без пробелов.", "err");
        return;
      }
      if (!items.length) {
        setStatus("Вставьте хотя бы одну ссылку на плейлист.", "err");
        return;
      }

      setBusy(true);
      setStatus("Отправляю…", "");

      if (state.legacy) {
        sendLegacy(items);
        return;
      }

      // Свежий rev с сервера — чтобы телевизор точно принял изменения.
      fetch(deviceUrl(state.device), { cache: "no-store" })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (current) {
          var serverRev = (current && Number(current.rev)) || 0;
          var rev = Math.max(serverRev, state.rev) + 1;
          var payload = {
            rev: rev,
            updated: { ".sv": "timestamp" },
            name: state.name || "Телевизор",
            data: b64utf8(encodePayload(items))
          };

          return fetch(deviceUrl(state.device) + "?print=silent", {
            method: "PUT",
            headers: { "Content-Type": "application/json; charset=utf-8" },
            cache: "no-store",
            body: JSON.stringify(payload)
          }).then(function (response) {
            if (!response.ok) throw new Error("HTTP " + response.status);
            state.rev = rev;
            state.items = items;

            var devices = loadDevices();
            devices[state.device] = { name: state.name || "Телевизор", rev: rev };
            saveDevices(devices);
            state.devices = devices;
          });
        })
        .then(function () {
          setBusy(false);
          setStatus("Отправлено! Плейлисты появятся на телевизоре через несколько секунд.", "ok");
          if (els.sync) els.sync.textContent = "Последняя отправка: " + formatDate(Date.now());
        })
        .catch(function () {
          setBusy(false);
          setStatus("Не удалось отправить. Проверьте интернет и попробуйте снова.", "err");
        });
    }

    function sendLegacy(items) {
      var text = items.map(function (item) {
        return item.name + "\t" + item.url + "\t" + item.epg;
      }).join("\n");

      fetch(transferUrl(state.legacyCode) + "?print=silent", {
        method: "PUT",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        cache: "no-store",
        body: JSON.stringify({ data: b64utf8(text) })
      })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          setBusy(false);
          setStatus("Отправлено! Вернитесь к телевизору — плейлист появится и загрузится сам.", "ok");
        })
        .catch(function () {
          setBusy(false);
          setStatus("Не удалось отправить. Проверьте интернет и попробуйте снова.", "err");
        });
    }

    /* ----------------------------- Отвязка ------------------------------ */

    function unlink(id) {
      if (!id) return;
      if (!window.confirm("Отвязать этот телевизор? Плейлисты останутся на телевизоре, но сайт перестанет им управлять.")) {
        return;
      }

      var devices = loadDevices();
      delete devices[id];
      saveDevices(devices);
      state.devices = devices;

      if (state.device === id) {
        state.device = "";
        state.items = [];
        state.rev = 0;
      }
      if (lastDevice() === id) rememberDevice("");

      renderConnect("Телевизор отвязан. Чтобы вернуть управление, введите новый код с его экрана.", "ok");
    }

    /* ------------------------------ Старт ------------------------------- */

    var saved = Object.keys(state.devices);
    var last = lastDevice();
    var preferred = last && state.devices[last] ? last : (saved.length === 1 ? saved[0] : "");

    if (urlCode) {
      // QR-код важнее сохранённого устройства.
      renderConnect("", "");
    } else if (preferred) {
      state.name = state.devices[preferred].name || "Телевизор";
      openDevice(preferred);
    } else {
      renderConnect("", "");
    }
  }

  function init() {
    var nodes = document.querySelectorAll("[data-noxis-link]");
    for (var i = 0; i < nodes.length; i++) mount(nodes[i]);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.NoxisLink = { mount: mount };
})();
