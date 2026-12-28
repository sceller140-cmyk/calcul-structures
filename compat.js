/* Compatibilité avec les anciens iPhone (à partir d'iOS 13.4 environ).
   Chargé en premier, écrit sans syntaxe récente. */
"use strict";
(function () {
  // Si l'application ne démarre pas, on l'explique au lieu d'une page vide
  window.addEventListener("error", function (e) {
    var p = document.getElementById("erreur");
    if (!p || !e.message) return;
    var ios = /OS (\d+[_.]\d+)/.exec(navigator.userAgent);
    p.hidden = false;
    p.textContent = "L'application a rencontré une erreur : " + e.message
      + (ios ? " (iOS " + ios[1].replace("_", ".") + ")" : "")
      + ". Mettez l'appareil à jour si possible, ou envoyez une capture de ce message.";
  });

  if (!Object.hasOwn) Object.hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  if (!Array.prototype.at) Object.defineProperty(Array.prototype, "at", {
    value: function (i) { return this[i < 0 ? this.length + i : i]; }, configurable: true, writable: true,
  });

  // Fenêtres <dialog>, absentes avant iOS 15.4
  if (!("showModal" in document.createElement("dialog"))) {
    document.documentElement.classList.add("sans-dialog");
    Array.prototype.forEach.call(document.querySelectorAll("dialog"), function (d) {
      d.setAttribute("role", "dialog");
      d.showModal = function () { d.setAttribute("open", ""); d.scrollTop = 0; };
      d.close = function () { d.removeAttribute("open"); };
    });
  }
})();
