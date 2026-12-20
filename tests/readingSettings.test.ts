import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { readingColor, readingStyle } from "../shared/chat/reading.ts";

test("reading defaults follow the theme and preserve unhighlighted rooms", () => {
  const defaults = { dialogue: true };
  const style = readingStyle(defaults);
  assert.equal(style["--reading-text"], "var(--text)");
  assert.match(style["--reading-font"], /Pretendard/);
  assert.equal(style["--reading-paragraph"], "1.2em");
  assert.equal(readingColor(defaults, "dialogue", true), "#DFB18D");
  assert.equal(readingColor(defaults, "thought", true), "#83D1F2");
  for (const key of ["dialogue", "thought"] as const) {
    assert.notEqual(
      readingColor(defaults, key, true),
      readingColor(defaults, key, false),
    );
    assert.equal(readingColor({ dialogue: false }, key), "var(--text)");
    assert.equal(
      readingColor({ dialogue: false, textColors: { text: "#123456" } }, key),
      "#123456",
    );
  }
});

test("the general tab exposes independent color pickers and previews the room draft", async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const { GeneralSettings } = await vite.ssrLoadModule(
    "/src/chat/session/GeneralSettings.tsx",
  );
  const render = (custom: boolean) => {
    const prefs = custom
      ? {
          dialogue: true,
          fontSize: 24,
          lineHeight: 1.4,
          fontFamily: "serif",
          paragraphSpacing: 2,
          textColors: {
            text: "#123456",
            dialogue: "#FEDCBA",
            thought: "#0099AA",
          },
        }
      : { dialogue: false, fontSize: 15, lineHeight: 1.95 };
    return renderToStaticMarkup(
      createElement(GeneralSettings, {
        prefs,
        room: { messages: [] },
        title: "여행",
        link: () => null,
      }),
    );
  };
  const old = render(false);
  assert.equal(old.match(/type="color"/g)?.length, 3);
  assert.doesNotMatch(old, /role="switch" aria-label="대사 강조"/);
  assert.match(old, /aria-label="색상 초기화"/);
  assert.match(old, /aria-label="미리보기"/);
  assert.match(old, /--reading-dialogue:var\(--text\)/);
  assert.match(old, /--reading-thought:var\(--text\)/);
  const current = render(true);
  for (const field of ["기본 텍스트", "대사 강조", "속마음"]) {
    assert.ok(current.includes('aria-label="' + field + ' 색상"'));
    assert.ok(current.includes('aria-label="' + field + ' 색상 초기화"'));
  }
  assert.match(
    current,
    /--reading-text:#123456;--reading-dialogue:#FEDCBA;--reading-thought:#0099AA/,
  );
  assert.match(current, /--reading-font:[^"]*serif;--reading-paragraph:2em/);
  assert.match(current, /font-size:24px;line-height:1.4/);
  assert.match(current, /aria-label="글자 크기 늘리기" disabled/);
  assert.match(current, /aria-label="줄 간격 줄이기" disabled/);
  assert.match(current, /aria-label="문단 간격 늘리기" disabled/);
});
