import type { Prefs } from "../types.ts";

type ReadingPrefs = Pick<
  Prefs,
  "textColors" | "dialogue" | "fontFamily" | "paragraphSpacing"
>;
export type ReadingColor = keyof NonNullable<Prefs["textColors"]>;

const fonts = {
  pretendard: "'Pretendard Variable', Pretendard, sans-serif",
  system: "system-ui, sans-serif",
  serif: "'Noto Serif KR', 'AppleMyungjo', 'Batang', '바탕', serif",
};

export const defaultParagraphSpacing = 1.2;

// The native color picker needs a concrete value. CSS can follow the theme live.
const palette = {
  text: ["#282525", "#F3F1EF"],
  dialogue: ["#91491F", "#DFB18D"],
  thought: ["#14617F", "#83D1F2"],
};

export function readingColor(
  prefs: ReadingPrefs,
  field: ReadingColor,
  dark?: boolean,
) {
  const key = prefs.dialogue ? field : "text";
  const selected = prefs.textColors?.[key];
  if (selected) return selected;
  const [day, night] = palette[key];
  if (dark !== undefined) return dark ? night : day;
  return key === "text" ? "var(--text)" : `light-dark(${day}, ${night})`;
}

export function readingStyle(prefs: ReadingPrefs) {
  return {
    "--reading-text": readingColor(prefs, "text"),
    "--reading-dialogue": readingColor(prefs, "dialogue"),
    "--reading-thought": readingColor(prefs, "thought"),
    "--reading-font": fonts[prefs.fontFamily ?? "pretendard"],
    "--reading-paragraph":
      (prefs.paragraphSpacing ?? defaultParagraphSpacing) + "em",
  };
}
