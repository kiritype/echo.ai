import assert from "node:assert/strict";
import test from "node:test";
import { quotedText } from "../src/shared/ui/quotes.ts";

function marked(text: string) {
  return [...quotedText(text)].map(({ start, end, kind }) => [
    kind,
    text.slice(start, end),
  ]);
}

test("dialogue and thoughts include their straight or curved quotation marks", () => {
  assert.deepEqual(
    marked("🌧 그는\"안녕\"이라며 ‘비가 오네.’라고 생각했다. '갈까?' “응!”"),
    [
      ["dialogue", '"안녕"'],
      ["thought", "‘비가 오네.’"],
      ["thought", "'갈까?'"],
      ["dialogue", "“응!”"],
    ],
  );
});

test("apostrophes, incomplete thoughts and separate lines do not start a false highlight", () => {
  assert.deepEqual(
    marked("I'm sure she won't. Mina's friends' bags. 'I can't.' ‘It’s fine.’"),
    [
      ["thought", "'I can't.'"],
      ["thought", "‘It’s fine.’"],
    ],
  );
  assert.deepEqual(marked("'시작\n끝' “아직\n열림” '미완성"), []);
});
