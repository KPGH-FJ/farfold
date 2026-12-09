import { installPdfInputDiagnostics } from "./pdf_input_diagnostics";

// Only the parser's own URL selects diagnostics. The PDF data cannot select
// a mode; absent, ambiguous or invalid setup must fail before parsing.
const query = new URL(globalThis.location.href).searchParams;
const owner = query.get("pdfInputOwner");
if (owner !== null && !query.has("pdfPreview")) {
  installPdfInputDiagnostics(globalThis, owner);
} else if (owner === null && query.get("pdfPreview") === "1") {
  const incomplete = () =>
    globalThis.postMessage({ farfoldPdfIncomplete: true });
  console.warn = incomplete;
  console.error = incomplete;
} else {
  throw new Error("unsupported");
}
