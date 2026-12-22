/*
 * intel402's `+ Create Key` CTA (#1632).
 *
 * The pages are static HTML with no framework; this one local script binds the header button to the
 * same key flow the console header and board chrome use: POST /api/developers/apps with no session,
 * show the returned psk_ key once with a copy button, and let the holder optionally claim it with
 * SIWE ("Sign in with Ethereum to claim"). The key stays in this script's memory only — never
 * localStorage, sessionStorage, a cookie or the URL — and is removed on pagehide / bfcache restore.
 *
 * The SIWE message format must match packages/siwe/src/client.ts (the one client-builder both the
 * console and vouchguard sign with); a word different here would fail verification.
 */
(function () {
  "use strict";

  var CREATE_LABEL = "+ Create Key";
  var CLAIM_LABEL = "Sign in with Ethereum to claim";
  var SHOWN_ONCE =
    "Copy this key now. It is shown once and is not stored in your browser; only its SHA-256 hash is kept, so it cannot be shown again.";
  var CHAIN_ID = 8453;

  var state = { key: null, id: null, prefix: null, property: null, dialog: null, copied: false };

  function errorSentence(code, status) {
    switch (code) {
      case "not_configured":
        return "Key storage is not configured on this deployment, so no key was created.";
      case "store_unavailable":
      case "unreachable":
        return "The key store could not be read just now, so no key was created. Try again shortly.";
      case "invalid_property":
        return "This property is not one of the six public properties, so no key was created.";
      default:
        return "The key request failed (HTTP " + status + "), so no key was created.";
    }
  }

  function shortAddress(address) {
    return address.length > 12 ? address.slice(0, 6) + "\u2026" + address.slice(-4) : address;
  }

  function clearState() {
    state.key = null;
    state.id = null;
    state.prefix = null;
    state.property = null;
    state.copied = false;
    if (state.dialog && state.dialog.parentNode) state.dialog.parentNode.removeChild(state.dialog);
    state.dialog = null;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function closeDialog() {
    clearState();
  }

  function createDialog() {
    var overlay = el("div", "create-key-overlay");
    overlay.setAttribute("role", "presentation");
    var dialog = el("div", "create-key-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "key-cta-title");
    dialog.setAttribute("data-create-key-dialog", "");
    dialog.setAttribute("data-property", state.property || "intel402.xyz");
    overlay.appendChild(dialog);

    overlay.addEventListener("mousedown", function (event) {
      if (event.target === overlay) closeDialog();
    });

    state.dialog = overlay;
    document.body.appendChild(overlay);
    return dialog;
  }

  function addClose(dialog) {
    var close = el("button", "create-key-close", "\u00d7");
    close.type = "button";
    close.setAttribute("aria-label", "Close");
    close.addEventListener("click", closeDialog);
    dialog.appendChild(close);
  }

  function renderCreated(dialog, created) {
    addClose(dialog);
    dialog.appendChild(el("p", "create-key-eyebrow", "API key \u00b7 " + created.property));
    dialog.appendChild(el("h2", "create-key-title", "Your key is ready")).id = "key-cta-title";
    dialog.appendChild(el("p", "create-key-lede", "No sign-in was needed. " + SHOWN_ONCE));

    var row = el("div", "create-key-keyrow");
    var code = el("code", "create-key-value", created.key);
    code.setAttribute("data-create-key-value", "");
    row.appendChild(code);
    var copy = el("button", "create-key-copy", "Copy");
    copy.type = "button";
    copy.addEventListener("click", function () {
      if (!state.key) return;
      var finish = function (ok) {
        if (ok) {
          state.copied = true;
          copy.textContent = "Copied";
          setTimeout(function () {
            if (state.dialog) copy.textContent = "Copy";
          }, 2500);
        } else {
          try {
            var range = document.createRange();
            range.selectNodeContents(code);
            var selection = window.getSelection();
            if (selection) {
              selection.removeAllRanges();
              selection.addRange(range);
            }
          } catch (e) {
            /* selection is best effort */
          }
          var note = dialog.querySelector("[data-key-cta-status]");
          if (note) {
            note.className = "create-key-error";
            note.textContent = "The clipboard was blocked; the key is selected \u2014 copy it with Ctrl/Cmd+C.";
          }
        }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(state.key).then(function () { finish(true); }, function () { finish(false); });
      } else {
        finish(false);
      }
    });
    row.appendChild(copy);
    dialog.appendChild(row);

    var hint = el("p", "create-key-hint");
    hint.appendChild(document.createTextNode("Send it as "));
    hint.appendChild(el("code", "", "Authorization: Bearer <this key>"));
    hint.appendChild(document.createTextNode(" on "));
    hint.appendChild(el("code", "", "api.paystage.xyz"));
    hint.appendChild(document.createTextNode(". The key is identity and allowance, not a payment bypass."));
    dialog.appendChild(hint);

    var actions = el("div", "create-key-actions");
    var claim = el("button", "create-key-claim", CLAIM_LABEL);
    claim.type = "button";
    claim.setAttribute("data-create-key-claim", "");
    var done = el("button", "create-key-done", "Done");
    done.type = "button";
    done.addEventListener("click", closeDialog);
    actions.appendChild(claim);
    actions.appendChild(done);
    dialog.appendChild(actions);

    var status = el("p", "create-key-ok");
    status.setAttribute("data-key-cta-status", "");
    status.style.display = "none";
    dialog.appendChild(status);

    claim.addEventListener("click", function () {
      if (!state.key || !state.id) return;
      claim.disabled = true;
      claim.textContent = "Waiting for your wallet\u2026";
      status.style.display = "";
      status.className = "create-key-ok";
      status.textContent = "Waiting for your wallet signature\u2026";
      signInAndClaim().then(
        function (address) {
          status.className = "create-key-ok";
          status.textContent = "Claimed by " + shortAddress(address) + ". SIWE bound this wallet to the key account.";
          claim.textContent = "Claimed";
        },
        function (error) {
          status.className = "create-key-error";
          status.textContent = error && error.message ? error.message : String(error);
          claim.disabled = false;
          claim.textContent = CLAIM_LABEL;
        }
      );
    });
  }

  function renderError(dialog, message) {
    addClose(dialog);
    dialog.appendChild(el("p", "create-key-eyebrow", "API key \u00b7 " + (state.property || "intel402.xyz")));
    dialog.appendChild(el("h2", "create-key-title", "No key was created")).id = "key-cta-title";
    var alert = el("p", "create-key-error", message);
    alert.setAttribute("role", "alert");
    dialog.appendChild(alert);
    var actions = el("div", "create-key-actions");
    var close = el("button", "create-key-done", "Close");
    close.type = "button";
    close.addEventListener("click", closeDialog);
    actions.appendChild(close);
    dialog.appendChild(actions);
  }

  function ethereum() {
    var eth = window.ethereum;
    if (!eth || typeof eth.request !== "function") {
      throw new Error("No wallet was detected in this browser. Install or unlock one to sign in with Ethereum.");
    }
    return eth;
  }

  function buildSiweMessage(params) {
    return [
      params.domain + " wants you to sign in with your Ethereum account:",
      params.address,
      "",
      params.statement,
      "",
      "URI: " + params.uri,
      "Version: 1",
      "Chain ID: " + CHAIN_ID,
      "Nonce: " + params.nonce,
      "Issued At: " + params.issuedAt
    ].join("\n");
  }

  function readJson(response) {
    return response.json().catch(function () { return {}; });
  }

  function signInAndClaim() {
    var key = state.key;
    var id = state.id;
    return Promise.resolve()
      .then(function () {
        var eth = ethereum();
        return eth.request({ method: "eth_requestAccounts" }).then(function (accounts) {
          var address = accounts && accounts[0];
          if (!address) throw new Error("The wallet returned no account. Nothing was signed in.");
          return eth
            .request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] })
            .catch(function () { return null; })
            .then(function () { return { eth: eth, address: address }; });
        });
      })
      .then(function (ctx) {
        return fetch("/api/siwe/nonce", { method: "GET", credentials: "include", cache: "no-store" })
          .then(function (response) {
            return readJson(response).then(function (data) {
              if (!response.ok) {
                throw new Error(typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : "SIWE nonce HTTP " + response.status);
              }
              return data;
            });
          })
          .then(function (nonceData) {
            var message = buildSiweMessage({
              domain: nonceData.domain || window.location.host,
              address: ctx.address,
              uri: window.location.origin,
              nonce: nonceData.nonce,
              issuedAt: new Date().toISOString(),
              statement: "Claim this PayStage API key for the wallet that signs."
            });
            return ctx.eth.request({ method: "personal_sign", params: [message, ctx.address] }).then(function (signature) {
              return { message: message, signature: signature, address: ctx.address };
            });
          });
      })
      .then(function (signed) {
        return fetch("/api/siwe/verify", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ message: signed.message, signature: signed.signature })
        }).then(function (response) {
          return readJson(response).then(function (data) {
            if (!response.ok) {
              throw new Error(typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : "SIWE verify HTTP " + response.status);
            }
            return (data && data.address) || signed.address;
          });
        });
      })
      .then(function (address) {
        return fetch("/api/developers/apps/" + encodeURIComponent(id) + "/claim", {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: { authorization: "Bearer " + key }
        }).then(function (response) {
          return readJson(response).then(function (data) {
            if (!response.ok) {
              var code = typeof data.error === "string" ? data.error : "";
              if (code === "conflict") throw new Error("That key is already claimed by another wallet; nothing was changed.");
              if (code === "not_found") throw new Error("That key account no longer exists, so it was not claimed.");
              throw new Error("The claim failed (HTTP " + response.status + "); nothing was changed.");
            }
            return (data && data.app && data.app.owner_address) || address;
          });
        });
      });
  }

  function createKey(button) {
    if (button.disabled) return;
    var property = button.getAttribute("data-property") || "intel402.xyz";
    button.disabled = true;
    button.textContent = "Creating\u2026";
    clearState();
    state.property = property;

    fetch("/api/developers/apps", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ property: property })
    })
      .then(function (response) {
        return readJson(response).then(function (data) {
          if (!response.ok) {
            throw new Error(errorSentence(typeof data.error === "string" ? data.error : "", response.status));
          }
          var app = data.app || data.account || {};
          if (typeof data.key !== "string" || !data.key || typeof app.id !== "string" || !app.id) {
            throw new Error("The key response was incomplete, so no key is being shown. Nothing was stored in the browser.");
          }
          return {
            id: app.id,
            key: data.key,
            property: app.property || property,
            key_prefix: app.key_prefix || data.key.slice(0, 12)
          };
        });
      })
      .then(
        function (created) {
          state.key = created.key;
          state.id = created.id;
          state.prefix = created.key_prefix;
          state.property = created.property;
          var dialog = createDialog();
          renderCreated(dialog, created);
        },
        function (error) {
          var dialog = createDialog();
          renderError(dialog, error && error.message ? error.message : String(error));
        }
      )
      .then(function () {
        button.disabled = false;
        button.textContent = CREATE_LABEL;
      });
  }

  function bind() {
    var buttons = document.querySelectorAll("[data-create-key]");
    for (var i = 0; i < buttons.length; i += 1) {
      (function (button) {
        button.addEventListener("click", function () {
          createKey(button);
        });
      })(buttons[i]);
    }
  }

  window.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeDialog();
  });
  window.addEventListener("pagehide", closeDialog);
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) closeDialog();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
