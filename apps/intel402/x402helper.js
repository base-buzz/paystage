/*
 * intel402 x402helper.xyz route catalogue — client-side search, sort and pagination.
 *
 * Loaded by apps/intel402/x402helper.xyz.html. Fetches /data/x402helper-routes.json
 * (36,105 routes from the 2026-11-29 tools atlas) and renders a paginated table with
 * a live path/method filter and price / method / path sort.
 */
(function () {
  "use strict";

  var PAGE_SIZE = 50;
  var NO_DATA_MSG = "Loading route catalogue…";

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function formatNum(n) {
    return n.toLocaleString("en-US");
  }

  function priceCell(price) {
    if (price === null || price === undefined) return '<td data-label="Price" class="num">—</td>';
    return '<td data-label="Price" class="num">$' + price.toFixed(4) + "</td>";
  }

  function routeRow(index, route) {
    var tr = el("tr", null, null);
    tr.innerHTML =
      '<td data-label="#">' + (index + 1) + "</td>" +
      '<td data-label="Method"><code>' + (route.method || "") + "</code></td>" +
      '<td data-label="Path"><code>' + (route.path || "") + "</code></td>" +
      priceCell(route.price) +
      '<td data-label="Source">' + (route.source || "—") + "</td>" +
      '<td data-label="Atlas date">' + (route.date || "—") + "</td>";
    return tr;
  }

  function renderPage(rows, page) {
    var body = document.getElementById("xh-body");
    if (!body) return;
    body.replaceChildren();
    var start = (page - 1) * PAGE_SIZE;
    var pageRows = rows.slice(start, start + PAGE_SIZE);
    for (var i = 0; i < pageRows.length; i++) {
      body.appendChild(routeRow(start + i, pageRows[i]));
    }
    var totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    var info = document.getElementById("xh-page-info");
    if (info) info.textContent = "Page " + page + " of " + totalPages + " (" + formatNum(rows.length) + " routes)";
    var prev = document.getElementById("xh-prev");
    var next = document.getElementById("xh-next");
    if (prev) prev.disabled = page <= 1;
    if (next) next.disabled = page >= totalPages;
    var count = document.getElementById("xh-match-count");
    if (count) count.textContent = formatNum(rows.length) + " route" + (rows.length !== 1 ? "s" : "");
  }

  function getVisible(all, q) {
    if (!q) return all;
    q = q.trim().toLowerCase();
    if (!q) return all;
    return all.filter(function (r) {
      return (r.path && r.path.indexOf(q) !== -1) || (r.method && r.method.indexOf(q) !== -1);
    });
  }

  function sortRoutes(rows, mode) {
    var copy = rows.slice();
    if (mode === "price-asc") {
      copy.sort(function (a, b) {
        var aNull = a.price === null || a.price === undefined;
        var bNull = b.price === null || b.price === undefined;
        if (aNull !== bNull) return aNull ? 1 : -1;
        return (a.price || 0) - (b.price || 0);
      });
    } else if (mode === "price-desc") {
      copy.sort(function (a, b) {
        var aNull = a.price === null || a.price === undefined;
        var bNull = b.price === null || b.price === undefined;
        if (aNull !== bNull) return aNull ? -1 : 1;
        return (b.price || 0) - (a.price || 0);
      });
    } else if (mode === "method") {
      copy.sort(function (a, b) {
        var c = (a.method || "").localeCompare(b.method || "");
        return c !== 0 ? c : (a.path || "").localeCompare(b.path || "");
      });
    } else {
      copy.sort(function (a, b) {
        var c = (a.path || "").localeCompare(b.path || "");
        return c !== 0 ? c : (a.method || "").localeCompare(b.method || "");
      });
    }
    return copy;
  }

  function update() {
    var all = window.__xhRoutes || [];
    var q = "";
    var se = document.getElementById("xh-search-input");
    if (se) q = se.value;
    var sorted = document.getElementById("xh-sort-select");
    var mode = (sorted && sorted.value) || "price-asc";
    var filtered = sortRoutes(getVisible(all, q), mode);
    window.__xhFiltered = filtered;
    renderPage(filtered, 1);
  }

  function bindControls() {
    var se = document.getElementById("xh-search-input");
    var so = document.getElementById("xh-sort-select");
    var prev = document.getElementById("xh-prev");
    var next = document.getElementById("xh-next");
    if (se) se.addEventListener("input", update);
    if (so) so.addEventListener("change", update);
    if (prev) prev.addEventListener("click", function () {
      var filtered = window.__xhFiltered || [];
      var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
      var current = window.__xhPage || 1;
      if (current > 1) { window.__xhPage = current - 1; renderPage(filtered, current - 1); }
    });
    if (next) next.addEventListener("click", function () {
      var filtered = window.__xhFiltered || [];
      var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
      var current = window.__xhPage || 1;
      if (current < totalPages) { window.__xhPage = current + 1; renderPage(filtered, current + 1); }
    });
  }

  function setStats(routes, asOf) {
    var countEl = document.getElementById("xh-route-count");
    var dateEl = document.getElementById("xh-date");
    if (countEl) countEl.textContent = formatNum(routes.length);
    if (dateEl) dateEl.textContent = asOf || "—";
  }

  function renderSources(sources) {
    var el2 = document.getElementById("xh-sources");
    if (!el2) return;
    el2.replaceChildren();
    Object.keys(sources).forEach(function (src) {
      var li = document.createElement("li");
      var count = sources[src] || 0;
      li.innerHTML = "<code>" + src + "</code>: " + formatNum(count) + " route" + (count !== 1 ? "s" : "");
      el2.appendChild(li);
    });
  }

  function init() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
      return;
    }
    bindControls();
    var msg = document.getElementById("xh-loading-msg");
    if (msg) msg.textContent = NO_DATA_MSG;

    var url = "/data/x402helper-routes.json";
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var routes = data.routes || [];
        var asOf = data.as_of || "";
        var sources = data.sources || {};
        window.__xhRoutes = routes;
        window.__xhFiltered = routes;
        window.__xhPage = 1;
        setStats(routes, asOf);
        renderSources(sources);
        if (msg) msg.textContent = "";
        update();
      })
      .catch(function () {
        if (msg) msg.textContent = "Could not load the x402helper.xyz route catalogue.";
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
