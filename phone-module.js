(function () {
  const DEFAULTS = {
    uiSelector: "#phone_ui",
    canonicalSelector: "#phone",
    errorSelector: '[data-for="phone"]',
    countryIso2Selector: "#phone_country_iso2",
    dialCodeSelector: "#phone_dial_code",
    e164Selector: "#phone_e164",

    // UX/behavior
    initialCountry: "auto",
    separateDialCode: true,
    nationalMode: true,
    preferredCountries: ["us", "ca"],
    placeholderNumberType: "MOBILE",

    // Geo lookup
    geoIpUrl: "https://ipapi.co/json",
  };

  function $(sel) {
    return document.querySelector(sel);
  }

  function onlyDigits(str) {
    return (str || "").replace(/\D/g, "");
  }

  function safeSet(el, value) {
    if (el) el.value = value == null ? "" : String(value);
  }

  function setVisible(el, isVisible) {
    if (!el) return;
    el.style.display = isVisible ? "" : "none";
  }

  function isLibphonenumberReady() {
    return (
      typeof window.libphonenumber !== "undefined" &&
      window.libphonenumber &&
      typeof window.libphonenumber.parsePhoneNumberFromString === "function"
    );
  }

  function isItiReady() {
    return typeof window.intlTelInput === "function";
  }

  function waitForDeps(cb, tries = 0) {
    if (isItiReady() && isLibphonenumberReady()) return cb();
    if (tries > 200) {
      console.warn(
        "[PhoneModule] Dependencies not ready (intlTelInput/libphonenumber-js).",
      );
      return;
    }
    setTimeout(() => waitForDeps(cb, tries + 1), 50);
  }

  function buildModule(userConfig) {
    const cfg = Object.assign({}, DEFAULTS, userConfig || {});
    const uiInput = $(cfg.uiSelector);
    const canonicalInput = $(cfg.canonicalSelector);

    if (!uiInput) {
      console.warn("[PhoneModule] UI input not found:", cfg.uiSelector);
      return null;
    }
    if (!canonicalInput) {
      console.warn(
        "[PhoneModule] Canonical hidden input not found:",
        cfg.canonicalSelector,
      );
    }

    // Optional fields
    const iso2El = $(cfg.countryIso2Selector);
    const dialEl = $(cfg.dialCodeSelector);
    const e164El = $(cfg.e164Selector);

    // Ensure type tel for mobile keyboard
    uiInput.setAttribute("type", "tel");
    uiInput.setAttribute("inputmode", "tel");
    uiInput.setAttribute(
      "autocomplete",
      uiInput.getAttribute("autocomplete") || "tel",
    );

    // init intl-tel-input
    const iti = window.intlTelInput(uiInput, {
      initialCountry: cfg.initialCountry,
      separateDialCode: cfg.separateDialCode,
      nationalMode: cfg.nationalMode,
      preferredCountries: cfg.preferredCountries,
      placeholderNumberType: cfg.placeholderNumberType,
      geoIpLookup: function (callback) {
        fetch(cfg.geoIpUrl)
          .then((r) => r.json())
          .then((data) =>
            callback(
              (data && data.country_code
                ? String(data.country_code)
                : "US"
              ).toLowerCase(),
            ),
          )
          .catch(() => callback("us"));
      },
      utilsScript:
        "https://cdn.jsdelivr.net/npm/intl-tel-input@24.0.0/build/js/utils.js",
    });

    function currentIso2() {
      try {
        const c = iti.getSelectedCountryData();
        return c && c.iso2 ? String(c.iso2).toUpperCase() : "";
      } catch {
        return "";
      }
    }

    function currentDialCode() {
      try {
        const c = iti.getSelectedCountryData();
        return c && c.dialCode ? String(c.dialCode) : "";
      } catch {
        return "";
      }
    }

    function setError(message) {
      const errEl = $(cfg.errorSelector);
      if (!errEl) return;
      errEl.textContent = message || "";
      setVisible(errEl, !!message);
    }

    function normalizeToE164() {
      const raw = (uiInput.value || "").trim();
      const iso2 = (currentIso2() || "").toUpperCase();

      if (!raw)
        return {
          ok: false,
          reason: "empty",
          e164: "",
          iso2,
          dialCode: currentDialCode(),
        };

      // Use libphonenumber-js for strict parsing/validation
      let phoneNumber = null;
      try {
        phoneNumber = window.libphonenumber.parsePhoneNumberFromString(
          raw,
          iso2 || undefined,
        );
      } catch (e) {
        phoneNumber = null;
      }

      if (phoneNumber && phoneNumber.isValid()) {
        return {
          ok: true,
          reason: "",
          e164: phoneNumber.number,
          iso2,
          dialCode: currentDialCode(),
        };
      }

      return {
        ok: false,
        reason: "invalid",
        e164: "",
        iso2,
        dialCode: currentDialCode(),
      };
    }

    function syncHiddenFields(res) {
      safeSet(canonicalInput, res.ok ? res.e164 : "");
      safeSet(e164El, res.ok ? res.e164 : "");
      safeSet(iso2El, res.iso2 || "");
      safeSet(dialEl, res.dialCode || "");
    }

    function validate({ showError = true } = {}) {
      const res = normalizeToE164();
      syncHiddenFields(res);

      if (res.ok) {
        if (showError) setError("");
        uiInput.setAttribute("aria-invalid", "false");
        return {
          ok: true,
          e164: res.e164,
          iso2: res.iso2,
          dialCode: res.dialCode,
        };
      }

      uiInput.setAttribute("aria-invalid", "true");
      if (showError) {
        const msg =
          res.reason === "empty"
            ? "Please enter a phone number."
            : "Please enter a valid phone number.";
        setError(msg);
      }
      return { ok: false, e164: "", iso2: res.iso2, dialCode: res.dialCode };
    }

    // Event wiring
    uiInput.addEventListener("blur", () => validate({ showError: true }));
    uiInput.addEventListener("input", () => {
      validate({ showError: false });
      setError("");
      uiInput.setAttribute("aria-invalid", "false");
    });
    uiInput.addEventListener("countrychange", () =>
      validate({ showError: false }),
    );

    // Initial sync
    validate({ showError: false });

    return {
      iti,
      validate,
      getE164: () => {
        const res = validate({ showError: true });
        return res.ok ? res.e164 : "";
      },
      setNumber: (value) => {
        uiInput.value = value || "";
        validate({ showError: false });
      },
    };
  }

  // Expose globally
  window.PhoneModule = {
    instances: {},

    init: function (config) {
      const cfg = Object.assign({}, DEFAULTS, config || {});
      const key = cfg.uiSelector;

      if (this.instances[key]) {
        console.warn("[PhoneModule] Already initialized:", key);
        return this.instances[key];
      }

      waitForDeps(() => {
        const instance = buildModule(config);
        if (instance) {
          this.instances[key] = instance;
        }
      });

      return () => this.instances[key];
    },

    get: function (selector) {
      return this.instances[selector];
    },

    // Backwards compatibility
    get instance() {
      const keys = Object.keys(this.instances);
      return keys.length === 1 ? this.instances[keys[0]] : null;
    },
  };
})();
