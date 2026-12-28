// node:test reporter for CI: turns each failing test into a GitHub Actions
// error annotation, readable on the run page without downloading logs.
// Used next to the spec reporter: see .github/workflows/ci.yml.
export default async function* annotate(source) {
  for await (const event of source) {
    if (event.type !== "test:fail" || event.data.details?.type === "suite") continue;
    const err = event.data.details?.error;
    const cause = err?.cause ?? err;
    const message = String(cause?.message ?? err?.message ?? "failed").slice(0, 900);
    const clean = (s) => s.replace(/%/g, "%25").replace(/\r/g, "").replace(/\n/g, "%0A");
    yield `::error title=${clean(event.data.name).replace(/[,:]/g, " ")}::${clean(message)}\n`;
  }
}
