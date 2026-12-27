import { rm } from "node:fs/promises";
for (const p of ["core", "overlay", "voice", "browser-playwright", "cli"]) {
  await rm(`packages/${p}/dist`, { recursive: true, force: true });
  await rm(`packages/${p}/tsconfig.tsbuildinfo`, { recursive: true, force: true });
}
