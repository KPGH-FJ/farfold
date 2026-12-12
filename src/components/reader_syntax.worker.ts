import "./reader_prism_environment";
import "prismjs/components/prism-core.js";
import "prismjs/components/prism-clike.js";
import "prismjs/components/prism-javascript.js";
import "prismjs/components/prism-typescript.js";
import "prismjs/components/prism-css.js";
import "prismjs/components/prism-json.js";
import {
  readerSpans,
  readerLanguage,
  READER_SYNTAX_LIMIT,
  type PrismToken,
} from "./reader_syntax";

declare const Prism: {
  languages: Record<string, object>;
  tokenize(text: string, grammar: object): PrismToken;
};
self.onmessage = ({ data }) => {
  const language =
      typeof data?.language === "string" && readerLanguage(data.language),
    text = data?.text;
  if (
    !language ||
    typeof text !== "string" ||
    text.length > READER_SYNTAX_LIMIT
  ) {
    self.postMessage([]);
    return;
  }
  try {
    self.postMessage(
      readerSpans(text, Prism.tokenize(text, Prism.languages[language])),
    );
  } catch {
    self.postMessage([]);
  }
};
