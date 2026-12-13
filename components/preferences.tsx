"use client";

import { useEffect, useState } from "react";

export type Language = "ru" | "en";
type Theme = "light" | "dark" | "glass" | "auto";
type Preferences = {
  language: Language;
  theme: Theme;
  compact?: boolean;
  seen: boolean;
};

function store(value: Preferences) {
  try {
    localStorage.setItem("doonext.ui", JSON.stringify(value));
  } catch {
    /* Session only */
  }
}

export function usePreferences() {
  const [prefs, setPrefs] = useState<Preferences>({
    language: "ru",
    theme: "auto",
    seen: true,
  });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    const locale =
      tg?.initDataUnsafe?.user?.language_code || navigator.language;
    let saved: Partial<Preferences> = {};
    try {
      saved = JSON.parse(localStorage.getItem("doonext.ui") || "{}") || {};
    } catch {
      /* Defaults */
    }
    const language =
      saved.language === "en" || saved.language === "ru"
        ? saved.language
        : locale.startsWith("ru")
          ? "ru"
          : "en";
    const theme =
      saved.theme === "light" ||
      saved.theme === "dark" ||
      saved.theme === "glass"
        ? saved.theme
        : "auto";
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPrefs({
      language,
      theme,
      compact: saved.compact === true,
      seen: saved.seen === true,
    });
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    document.documentElement.lang = prefs.language;
    const tg = window.Telegram?.WebApp;
    const media = matchMedia("(prefers-color-scheme: dark)");
    function apply() {
      const auto =
        (tg?.initData || (tg?.platform && tg.platform !== "unknown")) &&
        tg.colorScheme
          ? tg.colorScheme
          : media.matches
            ? "dark"
            : "light";
      document.documentElement.dataset.theme =
        prefs.theme === "auto" ? auto : prefs.theme;
    }
    apply();
    media.addEventListener("change", apply);
    tg?.onEvent?.("themeChanged", apply);
    return () => {
      media.removeEventListener("change", apply);
      tg?.offEvent?.("themeChanged", apply);
    };
  }, [prefs, ready]);
  function update(change: Partial<Preferences>) {
    const next = { ...prefs, ...change };
    setPrefs(next);
    store(next);
  }
  return { prefs, update, ready };
}

export function PreferencesPanel({
  prefs,
  update,
}: Pick<ReturnType<typeof usePreferences>, "prefs" | "update">) {
  const en = prefs.language === "en";
  return (
    <>
      <label>
        {en ? "Language" : "Язык"}
        <select
          value={prefs.language}
          onChange={(e) => update({ language: e.target.value as Language })}
        >
          <option value="ru">Русский</option>
          <option value="en">English</option>
        </select>
      </label>
      <label>
        {en ? "Theme" : "Тема"}
        <select
          value={prefs.theme}
          onChange={(e) => update({ theme: e.target.value as Theme })}
        >
          <option value="auto">
            {en
              ? "Match Telegram or device"
              : "Как в Telegram или на устройстве"}
          </option>
          <option value="light">{en ? "Light" : "Светлая"}</option>
          <option value="glass">Glass</option>
          <option value="dark">{en ? "Dark" : "Тёмная"}</option>
        </select>
      </label>
      <button
        className="switchRow"
        role="switch"
        aria-checked={!!prefs.compact}
        onClick={() => update({ compact: !prefs.compact })}
      >
        {en ? "Compact list" : "Компактный список"}
        <i />
      </button>
    </>
  );
}
