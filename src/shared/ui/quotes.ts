// Treat apostrophes within Latin words as part of the word, including inside a thought.
export function* quotedText(text: string) {
  const pattern =
    /"[^"\n]+"|“[^“”\n]+”|(?<![\p{Script=Latin}\d])'(?:(?<=[\p{Script=Latin}\d])'(?=[\p{Script=Latin}\d])|[^'\n])+'(?![\p{Script=Latin}\d])|‘(?:’(?=[\p{Script=Latin}\d])|[^‘’\n])+’/gu;
  for (const match of text.matchAll(pattern)) {
    const [value] = match;
    const kind =
      value.startsWith("'") || value.startsWith("‘") ? "thought" : "dialogue";
    yield { start: match.index, end: match.index + value.length, kind };
  }
}

// Walk text after sanitization so quotes can span inline formatting without
// changing attributes, code samples or unrelated blocks.
export function highlightDialogue(fragment: DocumentFragment) {
  const walker = document.createTreeWalker(
    fragment,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  );
  const groups: Text[][] = [];
  let block: Element | null | undefined;
  const blocks =
    "div,p,li,blockquote,td,th,h1,h2,h3,h4,h5,h6,details,summary,section,article,header,footer,aside,main,nav,figure,figcaption,dt,dd,caption";
  while (walker.nextNode()) {
    if (walker.currentNode.nodeType === Node.ELEMENT_NODE) {
      if (
        (walker.currentNode as Element).matches(
          "br,hr,pre,code,kbd,samp," + blocks,
        )
      )
        block = undefined;
      continue;
    }
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest("pre,code,kbd,samp,style")) continue;
    const current = node.parentElement?.closest(blocks) ?? null;
    if (current !== block) groups.push([]);
    block = current;
    groups[groups.length - 1].push(node);
  }
  for (const group of groups) {
    const text = group.map((node) => node.data).join("");
    const quotes = quotedText(text);
    let quote = quotes.next().value;
    let offset = 0;
    for (const node of group) {
      if (!quote) break;
      const end = offset + node.length;
      let cursor = offset;
      const pieces: (string | HTMLSpanElement)[] = [];
      while (quote && quote.start < end) {
        const start = Math.max(offset, quote.start);
        const span = document.createElement("span");
        span.className = "echo-rich-" + quote.kind;
        span.textContent = text.slice(start, Math.min(quote.end, end));
        pieces.push(text.slice(cursor, start), span);
        cursor = Math.min(quote.end, end);
        if (quote.end > end) break;
        quote = quotes.next().value;
      }
      if (pieces.length) node.replaceWith(...pieces, text.slice(cursor, end));
      offset = end;
    }
  }
}
