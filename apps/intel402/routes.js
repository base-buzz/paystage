/*
 * intel402 routes directory — client-side search and sort.
 *
 * Loaded by apps/intel402/routes.html. Fetches /data/routes-directory.json
 * (1,237 hosts, 399,638 routes, tools atlas 2026-11-29) and renders the
 * host table with a live hostname filter and route-count / hostname sort.
 */
(function () {
  "use strict";

  var PAGE_SIZE = 50;
  var NO_DATA_MSG = "Loading route directory…";

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function formatNum(n) {
    return n.toLocaleString("en-US");
  }

  function hostRow(host) {
    var sources = host.sources || {};
    var sourceLabel = Object.keys(sources).join(" + ") || "—";
    var tr = el("tr", null, null);
    var cells = [
      '<th scope="row" data-label="Host"><a href="/x402helper.xyz">' + host.host + "</a></th>",
      '<td data-label="Routes" class="num">' + formatNum(host.route_count) + "</td>",
      '<td data-label="Priced" class="num">' + formatNum(host.priced_routes || 0) + "</td>",
      '<td data-label="Sources">' + sourceLabel + "</td>",
      '<td data-label="Atlas date">' + (host.as_of || "—") + "</td>"
    ];
    tr.innerHTML = cells.join("");
    if (host.host === "x402helper.xyz") {
      tr.querySelector("a").href = "/x402helper.xyz";
    }
    return tr;
  }

  function renderBody(rows) {
    var body = document.getElementById("dir-body");
    if (!body) return;
    body.replaceChildren();
    for (var i = 0; i < rows.length; i++) {
      body.appendChild(hostRow(rows[i]));
    }
    var count = document.getElementById("dir-match-count");
    if (count) count.textContent = formatNum(rows.length) + " host" + (rows.length !== 1 ? "s" : "");
  }

  function getVisible(hosts, q) {
    if (!q) return hosts;
    q = q.trim().toLowerCase();
    if (!q) return hosts;
    return hosts.filter(function (h) { return h.host.indexOf(q) !== -1; });
  }

  function sortHosts(hosts, mode) {
    var copy = hosts.slice();
    if (mode === "routes-desc") copy.sort(function (a, b) { return b.route_count - a.route_count; });
    else if (mode === "routes-asc") copy.sort(function (a, b) { return a.route_count - b.route_count; });
    else copy.sort(function (a, b) { return a.host.localeCompare(b.host); });
    return copy;
  }

  function update() {
    var hosts = window.__dirHosts || [];
    var q = "";
    var se = document.getElementById("dir-search-input");
    if (se) q = se.value;
    var sorted = document.getElementById("dir-sort-select");
    var mode = (sorted && sorted.value) || "routes-desc";
    renderBody(sortHosts(getVisible(hosts, q), mode));
  }

  function bindControls() {
    var se = document.getElementById("dir-search-input");
    var so = document.getElementById("dir-sort-select");
    if (se) se.addEventListener("input", update);
    if (so) so.addEventListener("change", update);
  }

  function setStats(dir) {
    var hostsEl = document.getElementById("dir-total-hosts");
    var routesEl = document.getElementById("dir-total-routes");
    var dateEl = document.getElementById("dir-date");
    if (hostsEl) hostsEl.textContent = formatNum(dir.hosts ? dir.hosts.length : 0);
    if (routesEl) routesEl.textContent = formatNum(dir.total_routes || 0);
    if (dateEl) dateEl.textContent = dir.atlas_date || "—";
  }

  function init() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
      return;
    }
    bindControls();
    var msg = document.getElementById("dir-loading-msg");
    if (msg) msg.textContent = NO_DATA_MSG;

    var url = "/data/routes-directory.json";
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (dir) {
        window.__dirHosts = dir.hosts || [];
        setStats(dir);
        if (msg) msg.textContent = "";
        update();
      })
      .catch(function () {
        if (msg) msg.textContent = "Could not load the route directory.";
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
