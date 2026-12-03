(function () {
  "use strict";

  var header = document.querySelector(".site-header");
  var toggle = document.querySelector(".nav-toggle");
  var nav = document.getElementById("site-nav");
  var year = document.getElementById("year");

  // Текущий год в подвале
  if (year) {
    year.textContent = String(new Date().getFullYear());
  }

  // Мобильное меню
  function closeMenu() {
    if (!nav || !toggle) return;
    nav.classList.remove("open");
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Открыть меню");
  }

  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      var isOpen = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
      toggle.setAttribute("aria-label", isOpen ? "Закрыть меню" : "Открыть меню");
    });

    nav.addEventListener("click", function (event) {
      if (event.target.closest("a")) closeMenu();
    });

    document.addEventListener("click", function (event) {
      if (!nav.classList.contains("open")) return;
      if (nav.contains(event.target) || toggle.contains(event.target)) return;
      closeMenu();
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeMenu();
    });
  }

  // Тень у шапки при прокрутке
  function onScroll() {
    if (!header) return;
    header.classList.toggle("scrolled", window.scrollY > 8);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // Яндекс Метрика — загружается только после согласия посетителя
  var CONSENT_KEY = "noxis-cookie-consent";
  var COUNTER_ID = 114863114;
  var metrikaLoaded = false;

  function loadMetrika() {
    if (metrikaLoaded || !COUNTER_ID) return;
    metrikaLoaded = true;

    (function (m, e, t, r, i) {
      m[i] = m[i] || function () { (m[i].a = m[i].a || []).push(arguments); };
      m[i].l = 1 * new Date();
      for (var j = 0; j < e.scripts.length; j++) {
        if (e.scripts[j].src === r) return;
      }
      var k = e.createElement(t);
      var a = e.getElementsByTagName(t)[0];
      k.async = 1;
      k.src = r;
      a.parentNode.insertBefore(k, a);
    })(window, document, "script", "https://mc.yandex.ru/metrika/tag.js?id=" + COUNTER_ID, "ym");

    window.ym(COUNTER_ID, "init", {
      clickmap: true,
      trackLinks: true,
      accurateTrackBounce: true
    });
  }

  var cookieBar = document.getElementById("cookie-bar");
  var consent = null;
  try { consent = localStorage.getItem(CONSENT_KEY); } catch (e) { /* приватный режим */ }

  if (consent === "accepted") {
    loadMetrika();
  } else if (consent !== "declined" && cookieBar) {
    cookieBar.hidden = false;
  }

  if (cookieBar) {
    cookieBar.addEventListener("click", function (event) {
      var button = event.target.closest("[data-cookie]");
      if (!button) return;
      var choice = button.getAttribute("data-cookie");
      try { localStorage.setItem(CONSENT_KEY, choice); } catch (e) { /* приватный режим */ }
      if (choice === "accepted") loadMetrika();
      cookieBar.hidden = true;
    });
  }

  // Лайтбокс для скриншотов
  var shotLinks = Array.prototype.slice.call(document.querySelectorAll(".shot-link"));
  var lightbox = document.getElementById("lightbox");

  if (lightbox && shotLinks.length && typeof lightbox.showModal === "function") {
    var lbImg = document.getElementById("lightbox-img");
    var lbTitle = document.getElementById("lightbox-title");
    var lbCount = document.getElementById("lightbox-count");
    var lbDesc = document.getElementById("lightbox-desc");
    var lbPrev = lightbox.querySelector(".lightbox-nav.prev");
    var lbNext = lightbox.querySelector(".lightbox-nav.next");
    var lbClose = lightbox.querySelector(".lightbox-close");
    var current = 0;

    function showShot(index) {
      current = (index + shotLinks.length) % shotLinks.length;
      var link = shotLinks[current];
      var source = link.querySelector("img");
      lbImg.src = link.getAttribute("href");
      lbImg.alt = source ? source.alt : "";
      lbTitle.textContent = link.getAttribute("data-title") || "";
      lbDesc.textContent = link.getAttribute("data-caption") || "";
      lbCount.textContent = (current + 1) + " из " + shotLinks.length;
    }

    shotLinks.forEach(function (link, index) {
      link.addEventListener("click", function (event) {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        showShot(index);
        lightbox.showModal();
        document.body.classList.add("lb-open");
      });
    });

    lbClose.addEventListener("click", function () { lightbox.close(); });
    lbPrev.addEventListener("click", function () { showShot(current - 1); });
    lbNext.addEventListener("click", function () { showShot(current + 1); });

    lightbox.addEventListener("close", function () {
      document.body.classList.remove("lb-open");
    });

    lightbox.addEventListener("click", function (event) {
      if (event.target === lightbox) lightbox.close();
    });

    lightbox.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft") { event.preventDefault(); showShot(current - 1); }
      if (event.key === "ArrowRight") { event.preventDefault(); showShot(current + 1); }
    });
  }

  // Закрывать только один пункт FAQ за раз (по желанию — раскомментируйте)
  // var details = document.querySelectorAll(".faq details");
  // details.forEach(function (item) {
  //   item.addEventListener("toggle", function () {
  //     if (!item.open) return;
  //     details.forEach(function (other) {
  //       if (other !== item) other.open = false;
  //     });
  //   });
  // });
})();
